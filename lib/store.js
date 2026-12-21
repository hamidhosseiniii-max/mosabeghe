// Storage: Upstash Redis over its REST API on Vercel, plain memory when run locally (node dev.js).
// Vercel's Upstash integration sets KV_REST_API_URL / KV_REST_API_TOKEN
// (or UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN); either pair works.
"use strict";

const URL_ = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;

// ---- memory store (local development only) ----
const mem = new Map();
function memRun([cmd, key, ...a]) {
  cmd = cmd.toUpperCase();
  const h = () => { if (!mem.has(key)) mem.set(key, new Map()); return mem.get(key); };
  switch (cmd) {
    case "GET": return mem.has(key) ? mem.get(key) : null;
    case "SET": mem.set(key, String(a[0])); return "OK";
    case "DEL": { let n = 0; for (const k of [key, ...a]) n += mem.delete(k) ? 1 : 0; return n; }
    case "INCR": { const v = (parseInt(mem.get(key) || "0", 10) || 0) + 1; mem.set(key, String(v)); return v; }
    case "HGET": return mem.has(key) ? (mem.get(key).get(a[0]) ?? null) : null;
    case "HSET": { const m = h(); let n = 0; for (let i = 0; i < a.length; i += 2) { if (!m.has(a[i])) n++; m.set(a[i], String(a[i + 1])); } return n; }
    case "HSETNX": { const m = h(); if (m.has(a[0])) return 0; m.set(a[0], String(a[1])); return 1; }
    case "HDEL": { if (!mem.has(key)) return 0; let n = 0; for (const f of a) n += mem.get(key).delete(f) ? 1 : 0; return n; }
    case "HLEN": return mem.has(key) ? mem.get(key).size : 0;
    case "HGETALL": return mem.has(key) ? [...mem.get(key)].flat() : [];
    default: throw new Error("memory store: unsupported " + cmd);
  }
}

const configured = !!(URL_ && TOKEN);

// Runs several commands in one round trip; returns their results in order.
async function pipe(cmds) {
  if (!configured) {
    if (process.env.VERCEL) throw Object.assign(new Error("Redis is not configured: add Upstash Redis to this Vercel project."), { code: "NO_STORE" });
    return cmds.map(memRun);
  }
  const r = await fetch(URL_.replace(/\/$/, "") + "/pipeline", {
    method: "POST",
    headers: { Authorization: "Bearer " + TOKEN, "Content-Type": "application/json" },
    body: JSON.stringify(cmds.map(c => c.map(String)))
  });
  if (!r.ok) throw new Error("Redis HTTP " + r.status);
  const out = await r.json();
  return out.map(x => { if (x.error) throw new Error("Redis: " + x.error); return x.result; });
}

// HGETALL comes back as [field, value, field, value, ...]
function hashOf(flat) {
  const o = {};
  if (Array.isArray(flat)) for (let i = 0; i < flat.length; i += 2) o[flat[i]] = flat[i + 1];
  else if (flat && typeof flat === "object") Object.assign(o, flat);
  return o;
}

module.exports = { pipe, hashOf, configured };
