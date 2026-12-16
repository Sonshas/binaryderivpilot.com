import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { realAccountShort } from "../_shared/branding.ts";
import {
  claimPromptSend,
  PROMPT_LIMIT_MESSAGE,
} from "../_shared/direct-money.ts";
import {
  classifyStkQuery,
  DARAJA_PROVIDER,
} from "../_shared/daraja.ts";
import {
  generateDepositReference,
  maskPhone,
  normalizeKenyanPhone,
} from "../_shared/megapay.ts";
import {
  adminClient,
  corsHeaders,
  json,
  logEdgeError,
  userFromRequest,
} from "../_shared/server.ts";
import {
  DARAJA_DEPOSIT_COLUMNS,
  darajaConfig,
  darajaConfigured,
  findByCheckoutRequestId,
  reconcileDarajaDeposit,
  resolveDarajaConfig,
  stkPush,
  stkQuery,
  DarajaAuthError,
  type DarajaDepositRow,
} from "../_shared/daraja-server.ts";
import { stkInitiationMessage } from "../_shared/stk-user-message.ts";
import { parseRequestId, REQUEST_ID_MESSAGE } from "../_shared/request-id.ts";
import {
  feeKesPerUsd,
  serviceKind,
  servicePaymentLabel,
  serviceStkCopy,
  serviceUsd,
} from "../_shared/service-charges.ts";

const MAX_STK_KES = 250_000;

const FEE_KEYS: Record<string, string> = {
  scanner: "SCANNER_FEE_KES",
  verification: "VERIFICATION_FEE_KES",
  tax: "TAX_FEE_KES",
};

async function storedAmount(kind: string): Promise<number | null> {
  const key = FEE_KEYS[kind] ?? FEE_KEYS.scanner;
  try {
    const admin = adminClient();
    const { data, error } = await admin
      .from("payment_settings")
      .select("value")
      .eq("key", key)
      .maybeSingle();
    if (error || !data) return null;
    const amount = Math.round(Number((data as { value?: unknown }).value));
    if (Number.isInteger(amount) && amount >= 1 && amount <= MAX_STK_KES)
      return amount;
    return null;
  } catch {
    return null;
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS")
    return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const admin = adminClient();
  const user = await userFromRequest(admin, req);
  if (!user) return json({ error: "Sign in to pay with M-Pesa." }, 401);

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return json({ error: "Invalid request." }, 400);
  }

  if (body.action === "status") {
    const checkout = String(body.checkout_request_id ?? "").trim();
    if (!checkout) return json({ error: "Missing M-Pesa reference." }, 400);
    const deposit = await findByCheckoutRequestId(admin, checkout);
    if (deposit) {
      const settled = await reconcileDarajaDeposit(
        admin,
        darajaConfig(),
        deposit as DarajaDepositRow,
      );
      if (settled.status === "COMPLETED")
        return json({ status: "COMPLETED", failure_reason: null });
      if (settled.status === "CANCELLED") {
        return json({
          status: "CANCELLED",
          failure_reason:
            (settled.details?.failure_reason as string) ??
            settled.result_desc ??
            "Cancelled",
        });
      }
      if (settled.status === "FAILED") {
        return json({
          status: "FAILED",
          failure_reason:
            (settled.details?.failure_reason as string) ??
            settled.result_desc ??
            "Failed",
        });
      }
      return json({ status: "PENDING", failure_reason: null });
    }

    const darajaCfg = await resolveDarajaConfig(admin);
    if (darajaConfigured(darajaCfg)) {
      const res = await stkQuery(darajaCfg, checkout);
      const query = classifyStkQuery(res.body, checkout);
      if (query.outcome === "completed")
        return json({ status: "COMPLETED", failure_reason: null });
      if (query.outcome === "cancelled")
        return json({ status: "CANCELLED", failure_reason: query.description });
      if (query.outcome === "failed")
        return json({ status: "FAILED", failure_reason: query.description });
    }
    return json({ status: "PENDING", failure_reason: null });
  }

  if (body.action !== "start") {
    return json({ error: "Request a prompt before one is sent." }, 400);
  }

  // A prompt goes out only for a deliberate press of the pay button (one fresh id per press).
  const requestId = parseRequestId(body.request_id);
  if (!requestId) return json({ error: REQUEST_ID_MESSAGE }, 400);
  const { data: previous } = await admin
    .from("deposits")
    .select("id, status, provider_reference, checkout_request_id, details")
    .eq("user_id", user.id)
    .eq("details->>request_id", requestId)
    .maybeSingle();
  if (previous) {
    const prior = String(previous.status ?? "PENDING").toUpperCase();
    const checkoutPrior =
      previous.checkout_request_id ?? previous.provider_reference ?? null;
    if (prior === "FAILED" || prior === "CANCELLED" || !checkoutPrior) {
      return json(
        {
          error: stkInitiationMessage(
            String(
              (previous.details as Record<string, unknown> | null)
                ?.failure_reason ?? "",
            ),
          ),
        },
        422,
      );
    }
    return json({
      status: prior,
      checkout_request_id: checkoutPrior,
      deposit_id: previous.id,
      amount_kes: (previous.details as Record<string, unknown> | null)
        ?.amount_kes,
      provider: DARAJA_PROVIDER,
      message: "STK already sent for this request",
    });
  }

  const allowed = await claimPromptSend(user.id);
  if (!allowed) return json({ error: PROMPT_LIMIT_MESSAGE }, 429);

  const kind = serviceKind(body.kind ?? "scanner");
  if (!kind)
    return json({ error: "That payment is not a service charge." }, 400);
  const stored = await storedAmount(kind);
  const requested = Math.round(Number(body.amount_kes));
  const amountKes = stored ?? requested;
  if (
    !Number.isInteger(amountKes) ||
    amountKes < 1 ||
    amountKes > MAX_STK_KES
  ) {
    return json({ error: "That amount cannot be sent by M-Pesa." }, 400);
  }
  const msisdn = normalizeKenyanPhone(String(body.phone ?? ""));
  if (!msisdn)
    return json(
      { error: "Enter a valid Safaricom M-Pesa number, e.g. 0712345678." },
      400,
    );

  const { data: wallet, error: walletError } = await admin
    .from("wallets")
    .select("id, account_id, currency")
    .eq("user_id", user.id)
    .eq("account_mode", "real")
    .eq("is_simulated", false)
    .maybeSingle();
  if (walletError || !wallet) {
    return json(
      {
        error: `Your ${realAccountShort()} wallet is still being set up. Refresh the page and try again.`,
      },
      409,
    );
  }

  const rate = await feeKesPerUsd(admin);
  const amountUsd = serviceUsd(amountKes, rate);
  if (amountUsd <= 0) return json({ error: "Amount is too small." }, 400);

  const copy = serviceStkCopy(kind);
  const payment = servicePaymentLabel(kind);

  const cfg = await resolveDarajaConfig(admin);
  if (!darajaConfigured(cfg)) {
    return json({ error: "M-Pesa is not connected on this site yet." }, 503);
  }

  let deposit: DarajaDepositRow | null = null;
  let reference = "";
  for (let attempt = 0; attempt < 3 && !deposit; attempt++) {
    reference = generateDepositReference();
    const { data, error } = await admin
      .from("deposits")
      .insert({
        user_id: user.id,
        account_id: wallet.account_id,
        account_mode: "real",
        wallet_id: wallet.id,
        amount: amountUsd,
        currency: wallet.currency || "USD",
        method: "mpesa",
        status: "PENDING",
        provider: DARAJA_PROVIDER,
        is_simulated: false,
        details: {
          type: "service_charge",
          kind,
          payment,
          reference,
          amount_kes: amountKes,
          amount_usd: amountUsd,
          rate,
          phone_masked: maskPhone(msisdn),
          paybill: cfg.shortcode,
          account_reference: reference,
          request_id: requestId,
          initiated_at: new Date().toISOString(),
        },
      })
      .select(DARAJA_DEPOSIT_COLUMNS)
      .single();
    if (data) deposit = data as DarajaDepositRow;
    else if (
      error?.code === "23505" &&
      /deposits_request_id_uidx/.test(error.message ?? "")
    ) {
      // The same press arrived twice at once: send nothing for the second copy.
      return json({ error: PROMPT_LIMIT_MESSAGE }, 429);
    } else if (error?.code !== "23505") {
      await logEdgeError(admin, "deposits", "scanner-stk.insert", error, {
        code: error?.code,
        userId: user.id,
      });
      return json(
        { error: "We could not start that payment. Please try again." },
        500,
      );
    }
  }
  if (!deposit || !reference) {
    return json(
      { error: "We could not start that payment. Please try again." },
      500,
    );
  }

  const callbackBase = cfg.callbackUrl.replace(/\?.*$/, "");
  const callbackUrl = `${callbackBase}?reference=${encodeURIComponent(reference)}`;
  let res: { httpStatus: number; body: Record<string, unknown> };
  try {
    res = await stkPush({ ...cfg, callbackUrl }, amountKes, msisdn, {
      description: copy.description,
      accountReference: reference,
    });
  } catch (err) {
    const reason =
      err instanceof DarajaAuthError
        ? "M-Pesa authorization failed"
        : "M-Pesa request timed out";
    await logEdgeError(admin, "deposits", "scanner-stk.stk_push", reason, {
      userId: user.id,
    });
    await admin.rpc("fail_megapay_deposit", {
      p_deposit_id: deposit.id,
      p_status: "FAILED",
      p_kind: "initiation_failed",
      p_reason: reason,
      p_raw: { error: String(err).slice(0, 200) },
    });
    return json({ error: stkInitiationMessage(reason) }, 422);
  }
  const checkout = res.body.CheckoutRequestID;
  if (
    !(
      res.httpStatus >= 200 &&
      res.httpStatus < 300 &&
      String(res.body.ResponseCode ?? "") === "0" &&
      typeof checkout === "string" &&
      checkout.trim()
    )
  ) {
    const reason = String(
      res.body.errorMessage ??
        res.body.ResponseDescription ??
        "STK push rejected",
    ).slice(0, 200);
    await logEdgeError(admin, "deposits", "scanner-stk.stk_push", reason, {
      code: String(res.body.ResponseCode ?? res.httpStatus),
      userId: user.id,
    });
    await admin.rpc("fail_megapay_deposit", {
      p_deposit_id: deposit.id,
      p_status: "FAILED",
      p_kind: "initiation_failed",
      p_reason: reason,
      p_raw: {
        http_status: res.httpStatus,
        errorCode: res.body.errorCode ?? null,
        ResponseCode: res.body.ResponseCode ?? null,
      },
    });
    return json({ error: stkInitiationMessage(reason) }, 422);
  }

  const checkoutId = checkout.trim();
  const merchant =
    typeof res.body.MerchantRequestID === "string"
      ? res.body.MerchantRequestID
      : null;
  const { error: updateError } = await admin
    .from("deposits")
    .update({
      provider_reference: checkoutId,
      checkout_request_id: checkoutId,
      merchant_request_id: merchant,
    })
    .eq("id", deposit.id);
  if (updateError) {
    await logEdgeError(
      admin,
      "deposits",
      "scanner-stk.store_checkout",
      updateError,
      {
        code: updateError.code,
        userId: user.id,
      },
    );
  }

  console.log(
    "service charge daraja stk sent",
    kind,
    deposit.id,
    maskPhone(msisdn),
    amountKes,
  );
  return json({
    status: "PENDING",
    checkout_request_id: checkoutId,
    deposit_id: deposit.id,
    amount_kes: amountKes,
    provider: DARAJA_PROVIDER,
    message: "STK sent successfully",
  });
});
