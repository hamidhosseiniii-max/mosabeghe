// Quiz + raffle logic. Every request reads what it needs from the store, so any number of
// serverless instances can serve the event at once.
"use strict";
const crypto = require("crypto");
const { pipe, hashOf } = require("./store");
const QB = require("../questions.json");

const QUESTIONS = QB.questions;
const DURATION = QB.duration || 20;
const POINTS = 10;
const LANGS = ["fa", "ar", "ro"];
const ADMIN_USER = process.env.ADMIN_USER || "admin";
const ADMIN_PASS = process.env.ADMIN_PASS || "1405";
const P = process.env.KEY_PREFIX || "mq:";
const K = { game: P + "game", players: P + "players", tokens: P + "tokens", names: P + "names", ans: P + "ans", board: P + "board" };

const FRESH = () => ({ status: "lobby", q: -1, openedAt: 0, raffle: null, winners: [], resume: null, epoch: Date.now() });
const dur = i => QUESTIONS[i].duration || DURATION;
const parse = (s, d = null) => { try { return s == null ? d : JSON.parse(s); } catch { return d; } };

/* ---------- names: ignore Arabic/Persian letter variants, diacritics, hamza, tatweel, zero-width, spaces, punctuation, case ---------- */
const MAP = { "ي": "ی", "ى": "ی", "ئ": "ی", "ك": "ک", "ة": "ه", "ۀ": "ه", "ؤ": "و", "أ": "ا", "إ": "ا", "آ": "ا", "ٱ": "ا", "ء": "", "ـ": "" };
const DIG = "۰۱۲۳۴۵۶۷۸۹", ADIG = "٠١٢٣٤٥٦٧٨٩";
function nameKey(s) {
  s = [...String(s || "")].map(c => MAP[c] ?? c).join("").normalize("NFKD");
  let out = "";
  for (let c of s) {
    c = MAP[c] ?? c;
    if (/\p{L}/u.test(c)) out += c.toLowerCase();
    else if (/\p{Nd}/u.test(c)) { const i = DIG.indexOf(c), j = ADIG.indexOf(c); out += i >= 0 ? i : j >= 0 ? j : c; }
  }
  return out;
}
const clean = s => String(s || "").split(/\s+/).filter(Boolean).join(" ").slice(0, 40);

/* ---------- admin auth: a signed token, so it works on every instance ---------- */
const adminToken = () => crypto.createHmac("sha256", "quiz-admin:" + ADMIN_PASS).update(ADMIN_USER).digest("hex");
const isAdmin = t => typeof t === "string" && t.length === 64 && crypto.timingSafeEqual(Buffer.from(t), Buffer.from(adminToken()));

/* ---------- ranking ---------- */
function ranking(players, ans, upto, hide) {
  const n = upto == null ? QUESTIONS.length : upto, rows = [];
  for (const [id, p] of Object.entries(players)) {
    const cells = []; let score = 0, ms = 0;
    for (let i = 0; i < QUESTIONS.length; i++) {
      const a = ans[i + ":" + id];
      if (!a) { cells.push(null); continue; }
      if (i === hide) { cells.push({ hidden: true }); continue; }
      const pts = a.ok ? POINTS : 0;
      if (i < n) { score += pts; ms += a.ms; }
      cells.push({ choice: a.c, pts, sec: Math.round(a.ms / 100) / 10 });
    }
    rows.push({ id, name: p.name, lang: p.lang, score, time: Math.round(ms / 100) / 10, cells, _ms: ms });
  }
  rows.sort((a, b) => b.score - a.score || a._ms - b._ms || a.name.localeCompare(b.name));
  rows.forEach((r, i) => { r.rank = i + 1; delete r._ms; });
  return rows;
}
function countedUpto(g) {
  if (g.status === "open") return g.q;
  if (g.status === "reveal" || g.status === "board") return g.q + 1;
  if (g.status === "end") return QUESTIONS.length;
  return 0;
}
// current ranking with the rank/score each person had one question earlier (for the animations)
function withPrev(players, ans, g) {
  const up = countedUpto(g), prev = {};
  ranking(players, ans, Math.max(0, up - 1)).forEach(r => prev[r.id] = r);
  return ranking(players, ans, up).map(r => ({ ...r, prevRank: prev[r.id] ? prev[r.id].rank : r.rank, prevScore: prev[r.id] ? prev[r.id].score : 0 }));
}

async function loadAll() {
  const [g, pl, an] = await pipe([["GET", K.game], ["HGETALL", K.players], ["HGETALL", K.ans]]);
  const players = {}, ans = {};
  for (const [id, v] of Object.entries(hashOf(pl))) { const p = parse(v); if (p) players[id] = p; }
  for (const [k, v] of Object.entries(hashOf(an))) { const a = parse(v); if (a) ans[k] = a; }
  return { g: parse(g) || FRESH(), players, ans };
}
const eligible = (players, g) => {
  const won = new Set((g.winners || []).map(w => w.id));
  return Object.entries(players).filter(([id]) => !won.has(id))
    .map(([id, p]) => ({ id, name: p.name, joined: p.joined || 0 }))
    .sort((a, b) => a.joined - b.joined || a.id.localeCompare(b.id));
};

/* ---------- public state (same for every phone, cached by Vercel's CDN for 1 s) ---------- */
async function publicState() {
  const [g0, board, count] = await pipe([["GET", K.game], ["GET", K.board], ["HLEN", K.players]]);
  const g = parse(g0) || FRESH(), now = Date.now();
  const st = { status: g.status, q: g.q, total: QUESTIONS.length, players: count || 0, epoch: g.epoch, now, raffle: g.status === "raffle" ? g.raffle : null };
  if (g.q >= 0 && QUESTIONS[g.q] && ["open", "reveal", "board"].includes(g.status)) {
    const q = QUESTIONS[g.q];
    st.question = { index: g.q, text: q.text, options: q.options, stage: q.stage || {}, duration: dur(g.q), openedAt: g.openedAt,
      remaining: g.status === "open" ? Math.max(0, dur(g.q) - (now - g.openedAt) / 1000) : 0 };
    if (g.status !== "open") st.question.answer = q.answer;
  }
  if (["reveal", "board", "end"].includes(g.status)) {
    const b = parse(board);
    if (b && b.key === g.status + ":" + g.q + ":" + g.epoch) st.board = b.rows;   // [id, rank, score, prevRank, prevScore]
  }
  return st;
}

/* ---------- admin state ---------- */
async function adminState() {
  const { g, players, ans } = await loadAll();
  const now = Date.now();
  const st = { status: g.status, q: g.q, total: QUESTIONS.length, players: Object.keys(players).length, now,
    raffle: g.raffle || null, winners: g.winners || [], resume: g.resume || null, eligible: eligible(players, g).length,
    ranking: ["board", "end"].includes(g.status) ? withPrev(players, ans, g) : ranking(players, ans, countedUpto(g), g.status === "open" ? g.q : null),
    questionsShort: QUESTIONS.map(q => q.text.fa),
    recent: Object.values(players).sort((a, b) => b.joined - a.joined).slice(0, 40).map(p => p.name) };
  if (g.status === "raffle" && g.raffle) {
    // the names on the reel for this draw: everyone who could win it, in a fixed order
    const won = new Set((g.winners || []).filter(w => w.id !== g.raffle.winnerId).map(w => w.id));
    st.reel = Object.entries(players).filter(([id]) => !won.has(id))
      .sort((a, b) => (a[1].joined || 0) - (b[1].joined || 0) || a[0].localeCompare(b[0])).map(([id, p]) => ({ id, name: p.name }));
    if (!st.reel.some(x => x.id === g.raffle.winnerId)) st.reel.push({ id: g.raffle.winnerId, name: g.raffle.winnerName });
  } else if (g.status === "raffle") st.reel = eligible(players, g).map(({ id, name }) => ({ id, name }));
  if (g.q >= 0 && QUESTIONS[g.q] && ["open", "reveal", "board"].includes(g.status)) {
    const i = g.q, q = QUESTIONS[i], counts = q.options.map(() => 0);
    for (const [k, a] of Object.entries(ans)) if (k.startsWith(i + ":") && counts[a.c] != null) counts[a.c]++;
    st.question = { index: i, text: q.text, options: q.options, stage: q.stage || {}, duration: dur(i), answer: q.answer,
      remaining: g.status === "open" ? Math.max(0, dur(i) - (now - g.openedAt) / 1000) : 0, counts, answered: counts.reduce((a, b) => a + b, 0) };
  }
  return st;
}

/* ---------- player actions ---------- */
async function register(b) {
  const first = clean(b.first), last = clean(b.last), father = clean(b.father);
  const lang = LANGS.includes(b.lang) ? b.lang : "fa";
  if (!nameKey(first) || !nameKey(last)) return [400, { error: "empty" }];
  const key = nameKey(first) + "|" + nameKey(last) + "|" + nameKey(father);
  const id = crypto.randomBytes(5).toString("hex"), token = crypto.randomBytes(18).toString("base64url");
  const [ok] = await pipe([["HSETNX", K.names, key, id]]);
  if (!ok) return [409, { error: "duplicate" }];
  const name = `${first} ${last}` + (nameKey(father) ? ` (${father})` : "");
  const [, , g0] = await pipe([
    ["HSET", K.players, id, JSON.stringify({ name, first, last, father, lang, key, joined: Date.now() })],
    ["HSET", K.tokens, token, id],
    ["GET", K.game]]);
  return [200, { token, id, name, epoch: (parse(g0) || {}).epoch || 0 }];
}
async function who(token) {
  if (!token) return null;
  const [id] = await pipe([["HGET", K.tokens, token]]);
  return id || null;
}
async function setLang(token, b) {
  const id = await who(token);
  if (!id) return [401, { error: "auth" }];
  if (!LANGS.includes(b.lang)) return [400, { error: "bad" }];
  const [p] = await pipe([["HGET", K.players, id]]);
  const pl = parse(p);
  if (pl) { pl.lang = b.lang; await pipe([["HSET", K.players, id, JSON.stringify(pl)]]); }
  return [200, { ok: true }];
}
async function answer(token, b) {
  const [id, g0] = await pipe([["HGET", K.tokens, token || "-"], ["GET", K.game]]);
  if (!id) return [401, { error: "auth" }];
  const g = parse(g0) || FRESH(), i = g.q, choice = b.choice;
  if (g.status !== "open" || b.q !== i) return [409, { error: "closed" }];
  const t = (Date.now() - g.openedAt) / 1000;
  if (t > dur(i) + 1.5) return [409, { error: "late" }];
  if (!Number.isInteger(choice) || choice < 0 || choice >= QUESTIONS[i].options.length) return [400, { error: "bad" }];
  const a = { c: choice, ms: Math.round(Math.min(t, dur(i)) * 1000), ok: choice === QUESTIONS[i].answer };
  const [set] = await pipe([["HSETNX", K.ans, i + ":" + id, JSON.stringify(a)]]);
  return set ? [200, { ok: true }] : [409, { error: "already" }];
}

/* ---------- host actions ---------- */
async function action(b) {
  const { g: g0, players, ans } = await loadAll();
  const g = { ...FRESH(), ...g0, winners: [...(g0.winners || [])] };
  const s = g.status, n = QUESTIONS.length, act = b.action;
  const inQuiz = ["open", "reveal", "board", "end"].includes(s);
  const leaveQuiz = () => { if (inQuiz) g.resume = { status: s, q: g.q }; };
  const extra = [];

  if (act === "tab") {
    if (b.tab === "reg" && s !== "lobby") { leaveQuiz(); g.status = "lobby"; }
    else if (b.tab === "raffle" && s !== "raffle") { leaveQuiz(); g.status = "raffle"; g.raffle = null; }
    else if (b.tab === "quiz" && !inQuiz) {
      if (g.resume) { Object.assign(g, { status: g.resume.status, q: g.resume.q }); if (g.status === "open") g.openedAt = Date.now(); g.resume = null; }
      else if (n) Object.assign(g, { status: "open", q: 0, openedAt: Date.now() });
    } else return [200, { ok: true }];
  } else if (act === "next" && s === "lobby") {
    Object.assign(g, { status: "raffle", raffle: null });
  } else if (act === "next" && s === "raffle") {
    if (g.raffle && Date.now() < g.raffle.at + 7500) return [409, { error: "spinning" }];
    const pool = eligible(players, g);
    if (!pool.length) return [409, { error: "empty" }];
    const pick = pool[crypto.randomInt(pool.length)];
    g.raffle = { at: Date.now(), winnerId: pick.id, winnerName: pick.name, pool: pool.length };
    g.winners.push({ id: pick.id, name: pick.name, at: g.raffle.at });
  } else if (act === "back" && s === "raffle") {
    g.status = "lobby";
  } else if (act === "next") {
    if (s === "open") g.status = "reveal";
    else if (s === "reveal") g.status = "board";
    else if (s === "board") {
      if (g.q + 1 < n) Object.assign(g, { q: g.q + 1, status: "open", openedAt: Date.now() });
      else g.status = "end";
    }
  } else if (act === "back") {
    if (s === "end") Object.assign(g, { status: "board", q: n - 1 });
    else if (s === "board") g.status = "reveal";
    else if (s === "reveal") Object.assign(g, { status: "open", openedAt: Date.now() });
    else if (s === "open") {
      if (g.q <= 0) Object.assign(g, { status: "lobby", q: -1 });
      else Object.assign(g, { status: "board", q: g.q - 1 });
    }
  } else if (act === "reset_game") {
    Object.assign(g, { status: "lobby", q: -1, openedAt: 0, raffle: null, resume: null });
    extra.push(["DEL", K.ans, K.board]);
  } else if (act === "reset_all") {
    Object.assign(g, FRESH());
    extra.push(["DEL", K.ans, K.board, K.players, K.tokens, K.names]);
  } else if (act === "remove") {
    const id = String(b.id || ""), p = players[id];
    if (!p) return [404, { error: "not found" }];
    const [tok] = await pipe([["HGETALL", K.tokens]]);
    const toks = Object.entries(hashOf(tok)).filter(([, v]) => v === id).map(([k]) => k);
    const cmds = [["HDEL", K.players, id]];
    if (p.key) cmds.push(["HDEL", K.names, p.key]);
    if (toks.length) cmds.push(["HDEL", K.tokens, ...toks]);
    const keys = QUESTIONS.map((_, i) => i + ":" + id).filter(k => ans[k]);
    if (keys.length) cmds.push(["HDEL", K.ans, ...keys]);
    await pipe(cmds);
    return [200, { ok: true }];
  } else return [400, { error: "unknown action" }];

  // the phones' scores and ranks for this step
  if (["reveal", "board", "end"].includes(g.status) && act !== "reset_game" && act !== "reset_all") {
    const rows = withPrev(players, ans, g).map(r => [r.id, r.rank, r.score, r.prevRank, r.prevScore]);
    extra.push(["SET", K.board, JSON.stringify({ key: g.status + ":" + g.q + ":" + g.epoch, rows })]);
  }
  await pipe([...extra, ["SET", K.game, JSON.stringify(g)]]);
  return [200, { ok: true }];
}

/* ---------- HTTP ---------- */
async function handle(method, route, body, token) {
  if (method === "GET" && route === "public") return [200, await publicState(), "public"];
  if (method === "POST" && route === "register") return register(body);
  if (method === "POST" && route === "lang") return setLang(token, body);
  if (method === "POST" && route === "answer") return answer(token, body);
  if (method === "POST" && route === "admin/login") {
    return body.user === ADMIN_USER && body.pass === ADMIN_PASS ? [200, { token: adminToken() }] : [401, { error: "auth" }];
  }
  if (route.startsWith("admin/")) {
    if (!isAdmin(token)) return [401, { error: "auth" }];
    if (method === "GET" && route === "admin/state") return [200, await adminState()];
    if (method === "POST" && route === "admin/action") return action(body);
  }
  return [404, { error: "not found" }];
}

module.exports = { handle, nameKey };
