// The one serverless function: vercel.json sends every /api/* request here.
"use strict";
const { handle } = require("../lib/game");

async function readBody(req) {
  if (req.body && typeof req.body === "object") return req.body;
  if (typeof req.body === "string") { try { return JSON.parse(req.body); } catch { return {}; } }
  let raw = "";
  for await (const chunk of req) { raw += chunk; if (raw.length > 1e5) break; }
  try { return raw ? JSON.parse(raw) : {}; } catch { return {}; }
}

module.exports = async (req, res) => {
  const url = new URL(req.url, "http://x");
  const route = (url.searchParams.get("route") || url.pathname.replace(/^\/api\/?/, "")).replace(/^\/+|\/+$/g, "");
  let code, data, cache;
  try {
    const body = req.method === "POST" ? await readBody(req) : {};
    [code, data, cache] = await handle(req.method, route, body, req.headers["x-token"] || "");
  } catch (e) {
    console.error(e);
    [code, data] = [e.code === "NO_STORE" ? 503 : 500, { error: e.code === "NO_STORE" ? "no_store" : "server", message: e.message }];
  }
  res.statusCode = code;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  // the shared game state may be served from Vercel's CDN for 1 s; everything else is never cached
  res.setHeader("Cache-Control", cache === "public" && code === 200 ? "public, max-age=0, s-maxage=1, stale-while-revalidate=1" : "no-store");
  res.end(JSON.stringify(data));
};
