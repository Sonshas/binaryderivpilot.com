import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { corsHeaders, json } from "../_shared/server.ts";

/** MegaPay removed — use mpesa-status (Daraja). */
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  return json(
    {
      error: "MegaPay deposits are disabled. Use M-Pesa (Daraja).",
      provider: "daraja",
    },
    410,
  );
});
