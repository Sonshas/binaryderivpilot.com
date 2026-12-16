import "jsr:@supabase/functions-js/edge-runtime.d.ts";

/** MegaPay removed — acknowledge callbacks without touching the database. */
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", {
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Headers":
          "authorization, x-client-info, apikey, content-type",
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      },
    });
  }
  if (req.method === "GET" || req.method === "HEAD") {
    return Response.json({ status: "gone", service: "megapay-webhook" });
  }
  if (req.method === "POST") {
    try {
      await req.arrayBuffer();
    } catch {
      /* ignore body errors */
    }
    return new Response(null, { status: 204 });
  }
  return new Response("Method not allowed", { status: 405 });
});
