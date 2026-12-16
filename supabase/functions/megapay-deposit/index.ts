import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { DARAJA_PROVIDER } from "../_shared/daraja.ts";
import {
  darajaConfigured,
  resolveDarajaConfig,
} from "../_shared/daraja-server.ts";
import {
  UNAVAILABLE_MESSAGE,
  adminClient,
  corsHeaders,
  json,
  realPaymentsEnabled,
} from "../_shared/server.ts";

/**
 * Config probe. Deposits are charged on mpesa-deposit (Daraja).
 * GET stays on direct SQL so a hung PostgREST cannot stall the deposit form.
 * POST does not start an STK push.
 */
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  if (req.method === "GET") {
    const admin = adminClient();
    const cfg = await resolveDarajaConfig(admin);
    const enabled = await realPaymentsEnabled(admin);
    const configured = darajaConfigured(cfg);
    return json({
      provider: cfg.provider || DARAJA_PROVIDER,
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

  return json(
    {
      error: "Start the deposit from the M-Pesa form.",
      provider: DARAJA_PROVIDER,
    },
    405,
  );
});
