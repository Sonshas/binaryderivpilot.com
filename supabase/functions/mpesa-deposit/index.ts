import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { DARAJA_PROVIDER, parseDepositProvider } from "../_shared/daraja.ts";
import {
  generateDepositReference,
  kesToUsd,
  maskPhone,
  normalizeKenyanPhone,
  validateAmountKes,
} from "../_shared/megapay.ts";
import { realAccountShort } from "../_shared/branding.ts";
import { withFreshDb } from "../_shared/direct-db.ts";
import {
  callFailDeposit,
  claimPromptSend,
  countRecentPendingDeposits,
  findDepositByRequestId,
  insertPendingDeposit,
  mergeDepositDetails,
  PROMPT_LIMIT_MESSAGE,
  readRealWallet,
  storeDarajaCheckout,
} from "../_shared/direct-money.ts";
import {
  UNAVAILABLE_MESSAGE,
  adminClient,
  corsHeaders,
  json,
  logEdgeError,
  publicDeposit,
  realPaymentsEnabled,
  userFromRequest,
} from "../_shared/server.ts";
import { loadUserAccess } from "../_shared/user-access.ts";
import {
  DarajaAuthError,
  darajaConfigured,
  getAccessToken,
  resolveDarajaConfig,
  stkPush,
  type DarajaDepositRow,
} from "../_shared/daraja-server.ts";
import { stkInitiationMessage } from "../_shared/stk-user-message.ts";
import { parseRequestId, REQUEST_ID_MESSAGE } from "../_shared/request-id.ts";

/** Answer a repeated press of the same pay button without sending another prompt. */
function existingDepositResponse(row: Record<string, unknown>): Response {
  const status = String(row.status ?? "PENDING").toUpperCase();
  const details = (row.details ?? {}) as Record<string, unknown>;
  if (status === "FAILED" || status === "CANCELLED") {
    return json(
      {
        error: stkInitiationMessage(String(details.failure_reason ?? "")),
        deposit_id: row.id,
        status,
      },
      422,
    );
  }
  return json({
    ...publicDeposit(row as unknown as DarajaDepositRow),
    status,
    message: "STK already sent for this request",
  });
}

const RATE_LIMIT_WINDOW_MS = 60 * 1000;
const RATE_LIMIT_MAX_PENDING = 2;
/** After this long the member gets an answer while a slow push finishes in the background. */
const SLOW_PUSH_REPLY_MS = 6_000;

/** Avoid hung PostgREST when the deposit panel only needs the active provider. */
async function peekDepositProvider(): Promise<string | null> {
  try {
    return await withFreshDb(async (sql) => {
      const rows = await sql`
        select value from public.payment_settings
         where key = 'DEPOSIT_PROVIDER'
         limit 1
      `;
      const raw = rows[0]?.value;
      return typeof raw === "string" && raw.trim()
        ? parseDepositProvider(raw)
        : parseDepositProvider(Deno.env.get("DEPOSIT_PROVIDER"));
    }, 4_000);
  } catch {
    return parseDepositProvider(Deno.env.get("DEPOSIT_PROVIDER"));
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS")
    return new Response("ok", { headers: corsHeaders });

  const admin = adminClient();

  if (req.method === "GET") {
    const peeked = await peekDepositProvider();
    if (peeked && peeked !== DARAJA_PROVIDER) {
      return json({ provider: peeked });
    }
  }

  const startedAt = performance.now();
  // Independent lookups run together: each one used to add its own database round-trip before the prompt.
  const [cfg, enabled, earlyUser] = await Promise.all([
    resolveDarajaConfig(admin),
    realPaymentsEnabled(admin),
    req.method === "POST" ? userFromRequest(admin, req) : Promise.resolve(null),
  ]);
  const configured = darajaConfigured(cfg);

  if (req.method === "GET") {
    if (cfg.provider !== DARAJA_PROVIDER)
      return json({ provider: cfg.provider });
    if (enabled && configured) {
      // Warm the Safaricom OAuth token while the member fills the form, so the
      // STK request is not spent on a cold OAuth round-trip.
      try {
        EdgeRuntime.waitUntil(getAccessToken(cfg).catch(() => undefined));
      } catch {
        /* warm-up only */
      }
    }
    return json({
      provider: DARAJA_PROVIDER,
      enabled: enabled && configured,
      method: "mpesa",
      currency: "USD",
      paybill: cfg.shortcode,
      kes_per_usd: cfg.kesPerUsd,
      min_kes: cfg.minKes,
      max_kes: cfg.maxKes,
      quick_amounts: cfg.quickAmounts,
      message: enabled && configured ? null : UNAVAILABLE_MESSAGE,
    });
  }
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const user = earlyUser;
  if (!user) return json({ error: "Sign in to deposit." }, 401);

  if (cfg.provider !== DARAJA_PROVIDER)
    return json(
      { error: "Deposit method changed. Please reopen the deposit form." },
      409,
    );
  if (!configured) return json({ error: UNAVAILABLE_MESSAGE }, 503);
  if (!enabled)
    return json(
      { error: `${realAccountShort()} deposits are not enabled yet.` },
      403,
    );

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return json({ error: "Invalid request." }, 400);
  }

  // A prompt goes out only for a deliberate press of the pay button (one fresh id per press).
  const requestId = parseRequestId(body.request_id);
  if (!requestId) return json({ error: REQUEST_ID_MESSAGE }, 400);

  const since = new Date(Date.now() - RATE_LIMIT_WINDOW_MS).toISOString();
  const [access, already, wallet, pendingWallet] = await Promise.all([
    loadUserAccess(admin, user.id),
    findDepositByRequestId(user.id, requestId),
    readRealWallet(user.id),
    countRecentPendingDeposits(user.id, DARAJA_PROVIDER, since),
  ]);
  if (already) return existingDepositResponse(already);
  if (!access || access.accountStatus === "suspended") {
    return json({ error: "This account cannot deposit right now." }, 403);
  }
  if (!access.depositsEnabled) {
    return json(
      { error: "Deposits are turned off for this account right now." },
      403,
    );
  }

  const amount = validateAmountKes(body.amount_kes, cfg);
  if (!amount.ok) return json({ error: amount.error }, 400);
  const msisdn = normalizeKenyanPhone(String(body.phone ?? ""));
  if (!msisdn)
    return json(
      { error: "Enter a valid Safaricom M-Pesa number, e.g. 0712345678." },
      400,
    );

  if (!wallet?.id || !wallet.account_id) {
    return json(
      {
        error: `Your ${realAccountShort()} wallet is still being set up. Refresh the page and try the deposit again.`,
      },
      409,
    );
  }

  if (pendingWallet >= RATE_LIMIT_MAX_PENDING) {
    return json({ error: PROMPT_LIMIT_MESSAGE }, 429);
  }
  const allowed = await claimPromptSend(user.id);
  if (!allowed) return json({ error: PROMPT_LIMIT_MESSAGE }, 429);

  const amountUsd = kesToUsd(amount.amountKes, cfg.kesPerUsd);
  if (amountUsd <= 0) return json({ error: "Amount is too small." }, 400);

  let deposit: DarajaDepositRow | null = null;
  let reference = "";
  for (let attempt = 0; attempt < 3 && !deposit; attempt++) {
    // Unique per transaction — also sent as Daraja AccountReference (max 12 chars; OMT-XXXXXXXX fits).
    reference = generateDepositReference();
    try {
      const row = await insertPendingDeposit({
        userId: user.id,
        accountId: String(wallet.account_id),
        walletId: String(wallet.id),
        amountUsd,
        currency: String(wallet.currency || "USD"),
        provider: DARAJA_PROVIDER,
        details: {
          reference,
          amount_kes: amount.amountKes,
          rate: cfg.kesPerUsd,
          phone_masked: maskPhone(msisdn),
          paybill: cfg.shortcode,
          account_reference: reference,
          request_id: requestId,
          initiated_at: new Date().toISOString(),
        },
      });
      deposit = row as DarajaDepositRow;
    } catch (error) {
      const code = error instanceof Error ? error.message : "insert";
      if (/prompt_rate_limit/i.test(code)) {
        return json({ error: PROMPT_LIMIT_MESSAGE }, 429);
      }
      if (/deposits_request_id_uidx/i.test(code)) {
        // The same button press arrived twice at once: answer with the first deposit, send nothing.
        const first = await findDepositByRequestId(user.id, requestId);
        if (first) return existingDepositResponse(first);
        return json({ error: PROMPT_LIMIT_MESSAGE }, 429);
      }
      if (!/23505|duplicate/i.test(code)) {
        await logEdgeError(admin, "deposits", "mpesa-deposit.insert", error, {
          code,
          userId: user.id,
        });
        return json({ error: UNAVAILABLE_MESSAGE }, 500);
      }
    }
  }
  if (!deposit || !reference) return json({ error: UNAVAILABLE_MESSAGE }, 500);

  const deposited = deposit;
  const work = (async (): Promise<Response> => {
  const deposit = deposited;
  let ids: { merchant: string | null; checkout: string } | null = null;
  let failure: { kind: string; reason: string; raw: unknown } | null = null;
  const preMs = Math.round(performance.now() - startedAt);
  const pushStartedAt = performance.now();
  try {
    // TradeWise-style: unique AccountReference on the phone prompt + reference on callback URL.
    const callbackBase = cfg.callbackUrl.replace(/\?.*$/, "");
    const callbackUrl = `${callbackBase}?reference=${encodeURIComponent(reference)}`;
    const res = await stkPush(
      { ...cfg, callbackUrl },
      amount.amountKes,
      msisdn,
      { accountReference: reference, description: "Deposit" },
    );
    const checkout = res.body.CheckoutRequestID;
    if (
      res.httpStatus >= 200 &&
      res.httpStatus < 300 &&
      String(res.body.ResponseCode ?? "") === "0" &&
      typeof checkout === "string" &&
      checkout.trim()
    ) {
      ids = {
        merchant:
          typeof res.body.MerchantRequestID === "string"
            ? res.body.MerchantRequestID
            : null,
        checkout: checkout.trim(),
      };
    } else {
      failure = {
        kind: "initiation_failed",
        reason: String(
          res.body.errorMessage ??
            res.body.ResponseDescription ??
            "STK push rejected",
        ).slice(0, 200),
        raw: {
          http_status: res.httpStatus,
          errorCode: res.body.errorCode ?? null,
          ResponseCode: res.body.ResponseCode ?? null,
        },
      };
    }
  } catch (err) {
    failure =
      err instanceof DarajaAuthError
        ? {
            kind: "initiation_failed",
            reason: "M-Pesa authorization failed",
            raw: { oauth_status: err.httpStatus },
          }
        : {
            kind: "initiation_failed",
            // Keep the real cause in the stored raw payload; members only see the neutral copy.
            reason: "M-Pesa request timed out",
            raw: {
              error: String(err).slice(0, 200),
              name: err instanceof Error ? err.name : null,
            },
          };
  }

  // Where the wait went: our checks before the push vs. Safaricom's own reply time.
  const pushMs = Math.round(performance.now() - pushStartedAt);
  console.log("stk timing", deposit.id, { pre_ms: preMs, push_ms: pushMs });
  try {
    // After the reply goes out, so recording it never adds to the member's wait.
    EdgeRuntime.waitUntil(
      mergeDepositDetails(deposit.id, {
        timing: { pre_ms: preMs, push_ms: pushMs },
      }).catch(() => undefined),
    );
  } catch {
    /* diagnostics only */
  }

  if (!ids) {
    await logEdgeError(
      admin,
      "deposits",
      "mpesa-deposit.stk_push",
      failure?.reason ?? "STK push rejected",
      {
        userId: user.id,
        code: failure?.kind ?? null,
      },
    );
    try {
      await callFailDeposit(
        deposit.id,
        "FAILED",
        failure?.kind ?? "initiation_failed",
        failure?.reason ?? "STK push rejected",
        failure?.raw ?? {},
      );
    } catch (failError) {
      console.error(
        "mpesa-deposit.fail",
        failError instanceof Error ? failError.message : "error",
      );
    }
    return json(
      {
        error: stkInitiationMessage(failure?.reason),
        deposit_id: deposit.id,
        status: "FAILED",
      },
      422,
    );
  }

  try {
    await storeDarajaCheckout(deposit.id, ids.checkout, ids.merchant);
  } catch (updateError) {
    await logEdgeError(
      admin,
      "deposits",
      "mpesa-deposit.store_checkout",
      updateError,
      {
        userId: user.id,
      },
    );
  }
  console.log("stk push sent", deposit.id, maskPhone(msisdn), amount.amountKes);

  return json({
    ...publicDeposit(deposit),
    status: "PENDING",
    message: "STK sent successfully",
  });
  })();

  // Safaricom sometimes takes 10-30s to accept a push. Answer fast pushes (and fast rejections)
  // directly; for a slow one, reply now and let the push finish in the background. The deposit is
  // already recorded as PENDING, the page keeps polling it, and a failure is stored on the deposit.
  const early = await Promise.race([
    work,
    new Promise<null>((resolve) => setTimeout(() => resolve(null), SLOW_PUSH_REPLY_MS)),
  ]);
  if (early) return early;
  try {
    EdgeRuntime.waitUntil(work.catch(() => undefined));
  } catch {
    /* if waitUntil is unavailable the push still runs while the isolate lives */
  }
  return json({
    ...publicDeposit(deposited),
    status: "PENDING",
    message: "Sending the M-Pesa prompt to your phone",
  });
});
