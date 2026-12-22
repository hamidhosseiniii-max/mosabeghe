// Quiz + raffle logic. Every request reads what it needs from the store, so any number of
// serverless instances can serve the event at once.
"use strict";
const crypto = require("crypto");
const { pipe, hashOf } = require("./store");
const QB = require("../questions.json");
const HAFEZ = require("../hafez.json").ghazals;

const QUESTIONS = QB.questions;
const DURATION = QB.duration || 20;

/* ---------- game rounds besides the usual questions ----------
   memory: colors flash one by one, then guests tap them in the same order (like Simon)
   reflex: a hunt: colored pomegranates fly across the screen; tap those of the target color, which keeps changing
   timing: tap Start, and Stop when you feel the target number of seconds has passed (no clock shown)
   guess:  a bowl of pomegranate seeds is shown; type how many there are, the closest guess wins */
const COLORS = {
  red: { fa: "قرمز", ar: "أحمر", ro: "Roșu" }, blue: { fa: "آبی", ar: "أزرق", ro: "Albastru" },
  green: { fa: "سبز", ar: "أخضر", ro: "Verde" }, yellow: { fa: "زرد", ar: "أصفر", ro: "Galben" },
  purple: { fa: "بنفش", ar: "بنفسجي", ro: "Mov" }, orange: { fa: "نارنجی", ar: "برتقالي", ro: "Portocaliu" }
};
const GAME_TYPES = ["memory", "reflex", "timing", "guess"];
for (const q of QUESTIONS) {
  q.type = q.type || "choice";
  if (q.type === "memory") { q.colors = q.pads; q.options = q.pads.map(c => COLORS[c]); q.answer = q.seq.map(c => q.pads.indexOf(c)); }
  if (q.type === "reflex") { q.options = q.colors.map(c => COLORS[c]); q.answer = null; q.speed = q.speed || 1; }
  if (q.type === "timing") q.options = [];
  if (q.type === "guess") q.options = [];
}
// guess rounds: every run shows another bowl, picked at random among those not shown yet (also in earlier matches);
// BOWLS: [picture number, seeds]; g.bowls: which one each round shows; g.bowlUsed: those already shown
const BOWLS = QB.bowls || [];
const bowlOf = (i, g) => BOWLS.find(b => b[0] === (g.bowls || {})[i]) || BOWLS[0];
const answerOf = (i, g) => { const y = QUESTIONS[i].type; return y === "guess" ? bowlOf(i, g)[1] : y === "timing" ? targetOf(i, g) : QUESTIONS[i].answer; };
// time sense rounds: a random number of seconds on every run, not one of the last few
const targetOf = (i, g) => (g.targets || {})[i] || 5;
function drawTarget(g) {
  const last = (g.targetUsed || []).slice(-5), left = [];
  for (let k = 4; k <= 14; k++) if (!last.includes(k)) left.push(k);
  const k = left[crypto.randomInt(left.length)];
  g.targets = { ...(g.targets || {}), [g.q]: k };
  g.targetUsed = [...last, k];
}
function drawBowl(g) {
  const last = (g.bowlUsed || []).slice(-1)[0];
  let left = BOWLS.map(b => b[0]).filter(k => !(g.bowlUsed || []).includes(k));
  if (!left.length) { left = BOWLS.map(b => b[0]).filter(k => k !== last); g.bowlUsed = []; }
  const k = left[crypto.randomInt(left.length)];
  g.bowls = { ...(g.bowls || {}), [g.q]: k };
  g.bowlUsed = [...(g.bowlUsed || []), k];
}
const GUESS_BONUS = 10;     // for the closest guess, on top of its own points
const showMs = i => { const q = QUESTIONS[i]; return q.type === "memory" ? 1500 + q.seq.length * 1000 : q.type === "reflex" ? 4000 : q.type === "timing" ? 3000 : 0; };
// the hunt: what flies when, in which color; the same on the server, the projector and every phone (seeded by when the round opened)
function huntSched(seed, dur, nColors, speed) {
  let a = seed >>> 0;
  const rnd = () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const targets = [], len = dur / 4, items = [];
  for (let k = 0; k < 4; k++) { let c; do { c = Math.floor(rnd() * nColors); } while (c === targets[k - 1]); targets.push(c); }
  const add = (t, life, c, gold) => items.push({ t: Math.round(t), life: Math.round(life), c, gold, side: Math.floor(rnd() * 4), p0: .12 + rnd() * .76, p1: .12 + rnd() * .76, amp: .03 + rnd() * .09, f: 1 + rnd() * 1.6, r: .85 + rnd() * .3 });
  for (let t = 250; t < dur - 700; t += (520 - 220 * t / dur) / speed) {
    const life = (2700 - 900 * t / dur) / speed, tg = targets[Math.min(3, Math.floor((t + life / 2) / len))];
    let c = tg; if (rnd() > .42) do { c = Math.floor(rnd() * nColors); } while (c === tg);
    add(t, life, c, false);
  }
  for (let k = 0; k < 4; k++) add((k + .2 + rnd() * .4) * len, 1700 / speed, -1, true);
  items.sort((x, y) => x.t - y.t);
  return { targets, len, items };
}
// what a tap on an item is worth: gold 3, the target color 1 (the old target still counts for a moment after a change), any other -1
function huntWorth(h, it, t) {
  if (it.gold) return 3;
  const at = x => h.targets[Math.max(0, Math.min(3, Math.floor(x / h.len)))];
  return it.c === at(t) || it.c === at(t - 450) ? 1 : -1;
}
const reflexSeed = (openedAt, i) => (openedAt + i * 7919) % 4294967296;
const HUNT_MAX = 40;
const POINTS = 10;          // for a right answer, plus one point for every second still left on the clock
const BASE_TICKETS = 10;    // final raffle: everyone who played gets this many tickets, plus one ticket per point
const RAFFLE_MS = 7500;
const LANGS = ["fa", "ar", "ro"];
const P = process.env.KEY_PREFIX || "mq:";
const K = { game: P + "game", players: P + "players", tokens: P + "tokens", names: P + "names", ans: P + "ans", board: P + "board", arch: P + "arch", archIdx: P + "archidx", seq: P + "matchseq" };

const FRESH = () => ({ status: "lobby", q: -1, openedAt: 0, raffle: null, winners: [], resume: null, final: null, match: null, matchNo: 0, fal: null, falUsed: [], bowls: {}, targets: {}, epoch: Date.now() });
const dur = i => QUESTIONS[i].duration || DURATION;
// points for one answer: 10 when right, plus the whole seconds that were still left (as on the countdown)
// (time sense rounds carry their own points in a.p: 30 for perfect, one less for every tenth of a second off)
const ptsOf = (i, a) => !a ? 0 : a.p != null ? a.p : a.ok ? POINTS + Math.max(0, Math.ceil(dur(i) - a.ms / 1000 - 1e-6)) : 0;
// seconds left to answer; game rounds start their clock after the flashing or the announcement
const remainingOf = (i, g, now) => Math.max(0, Math.min(dur(i), dur(i) - (now - g.openedAt - showMs(i)) / 1000));
// what a phone or the projector needs to play a game round
const gameInfo = (i, g) => {
  const q = QUESTIONS[i];
  if (q.type === "choice") return {};
  const o = { type: q.type, show: showMs(i) };
  if (q.type === "memory") Object.assign(o, { colors: q.colors, seq: q.answer });
  if (q.type === "reflex") Object.assign(o, { colors: q.colors, speed: q.speed });
  if (q.type === "timing") o.target = targetOf(i, g);
  if (q.type === "guess") o.img = bowlOf(i, g)[0];
  return o;
};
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

/* ---------- ranking ---------- */
function ranking(players, ans, upto, hide) {
  const n = upto == null ? QUESTIONS.length : upto, rows = [];
  for (const [id, p] of Object.entries(players)) {
    const cells = []; let score = 0, ms = 0, played = 0;
    for (let i = 0; i < QUESTIONS.length; i++) {
      const a = ans[i + ":" + id];
      if (!a) { cells.push(null); continue; }
      if (i === hide) { cells.push({ hidden: true }); continue; }
      const pts = ptsOf(i, a);
      if (i < n) { score += pts; ms += a.ms; }
      cells.push({ choice: a.c, pts, sec: Math.round(a.ms / 100) / 10 });
      if (i < n) played++;
    }
    rows.push({ id, name: p.name, lang: p.lang, score, played, time: Math.round(ms / 100) / 10, cells, _ms: ms });
  }
  rows.sort((a, b) => b.score - a.score || a._ms - b._ms || a.name.localeCompare(b.name));
  rows.forEach((r, i) => { r.rank = i + 1; delete r._ms; });
  return rows;
}
function countedUpto(g) {
  if (g.status === "open") return g.q;
  if (g.status === "reveal" || g.status === "board") return g.q + 1;
  if (g.status === "end" || g.status === "final") return QUESTIONS.length;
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

// Final raffle: everyone who answered at least one question (everyone, if nobody has yet), minus past final winners.
// Tickets = BASE_TICKETS + total points, so more points means a bigger slice of the wheel.
function finalPool(players, ans, g) {
  const won = new Set(((g.final || {}).winners || []).map(w => w.id));
  const rows = ranking(players, ans, QUESTIONS.length);
  const anyPlayed = rows.some(r => r.played > 0);
  return rows.filter(r => !won.has(r.id) && (!anyPlayed || r.played > 0)).map(r => [r.id, r.name, BASE_TICKETS + r.score, r.score]);
}

// guesses, closest first; of two equally close ones the earlier
const byGuess = (list, n) => [...list].sort((x, y) => Math.abs(x[1].c - n) - Math.abs(y[1].c - n) || x[1].ms - y[1].ms);

// Archive: one record per match, rewritten on every host step, so it holds the match up to wherever it got.
function archiveCmds(g, players, ans) {
  if (!g.match) return [];
  const used = new Set(), A = {};
  for (const [k, a] of Object.entries(ans)) { const [i, id] = k.split(":"); A[k] = [a.c, a.ms, a.ok ? 1 : 0, a.p != null ? a.p : null]; used.add(id); }
  const P_ = {};
  for (const [id, p] of Object.entries(players)) P_[id] = [p.name, p.lang];
  const rec = { id: g.match, no: g.matchNo || 0, at: g.match, updated: Date.now(), status: g.status, q: g.q,
    questions: QUESTIONS.map((q, i) => ({ t: q.text.fa, s: (q.stage || {}).fa || "", o: q.options.map(o => o.fa), a: (q.type === "guess" && !(g.bowls || {})[i]) || (q.type === "timing" && !(g.targets || {})[i]) ? null : answerOf(i, g), d: dur(i), y: q.type, c: q.colors })),
    players: P_, ans: A, winners: (g.winners || []).map(w => w.name), finalWinners: ((g.final || {}).winners || []).map(w => w.name) };
  const idx = { id: g.match, no: g.matchNo || 0, at: g.match, updated: rec.updated, status: g.status, q: g.q, total: QUESTIONS.length,
    players: Object.keys(P_).length, answered: used.size, answers: Object.keys(A).length };
  return [["HSET", K.arch, String(g.match), JSON.stringify(rec)], ["HSET", K.archIdx, String(g.match), JSON.stringify(idx)]];
}

/* ---------- public state (same for every phone, cached by Vercel's CDN for 1 s) ---------- */
async function publicState() {
  const [g0, board, count] = await pipe([["GET", K.game], ["GET", K.board], ["HLEN", K.players]]);
  const g = parse(g0) || FRESH(), now = Date.now();
  const st = { status: g.status, q: g.q, total: QUESTIONS.length, players: count || 0, epoch: g0 ? g.epoch : 0, now, raffle: g.status === "raffle" ? g.raffle : null };
  if (g.q >= 0 && QUESTIONS[g.q] && ["open", "reveal", "board"].includes(g.status)) {
    const q = QUESTIONS[g.q];
    st.question = { index: g.q, text: q.text, options: q.options, stage: q.stage || {}, duration: dur(g.q), openedAt: g.openedAt,
      remaining: g.status === "open" ? remainingOf(g.q, g, now) : 0, ...gameInfo(g.q, g) };
    if (g.status !== "open") st.question.answer = answerOf(g.q, g);
  }
  if (g.status === "fal") st.fal = g.fal ? { ...g.fal, g: HAFEZ[g.fal.i] } : null;
  if (g.status === "final" && g.final) st.final = { pool: (g.final.pool || []).map(x => [x[0], x[2]]), total: g.final.total || 0, draw: g.final.draw || null };
  if (["reveal", "board", "end"].includes(g.status)) {
    const b = parse(board);
    if (b && b.key === g.status + ":" + g.q + ":" + g.epoch) { st.board = b.rows; if (b.win) st.win = b.win; }   // [id, rank, score, prevRank, prevScore]
  }
  return st;
}

/* ---------- admin state ---------- */
async function adminState() {
  const { g, players, ans } = await loadAll();
  const now = Date.now();
  const st = { status: g.status, q: g.q, total: QUESTIONS.length, players: Object.keys(players).length, now, matchNo: g.match ? g.matchNo || 0 : 0,
    raffle: g.raffle || null, winners: g.winners || [], resume: g.resume || null, eligible: eligible(players, g).length,
    ranking: ["board", "end"].includes(g.status) ? withPrev(players, ans, g) : ranking(players, ans, countedUpto(g), g.status === "open" ? g.q : null),
    questionsShort: QUESTIONS.map(q => q.text.fa),
    final: g.status === "final" ? { ...(g.final || {}), base: BASE_TICKETS } : null,
    types: QUESTIONS.map(q => q.type),
    fal: g.status === "fal" && g.fal ? { ...g.fal, g: HAFEZ[g.fal.i] } : null, falCount: HAFEZ.length,
    recent: Object.values(players).sort((a, b) => b.joined - a.joined).slice(0, 40).map(p => p.name) };
  if (g.status === "raffle" && g.raffle) {
    // the names on the reel for this draw: everyone who could win it, in a fixed order
    const won = new Set((g.winners || []).filter(w => w.id !== g.raffle.winnerId).map(w => w.id));
    st.reel = Object.entries(players).filter(([id]) => !won.has(id))
      .sort((a, b) => (a[1].joined || 0) - (b[1].joined || 0) || a[0].localeCompare(b[0])).map(([id, p]) => ({ id, name: p.name }));
    if (!st.reel.some(x => x.id === g.raffle.winnerId)) st.reel.push({ id: g.raffle.winnerId, name: g.raffle.winnerName });
  } else if (g.status === "raffle") st.reel = eligible(players, g).map(({ id, name }) => ({ id, name }));
  if (g.q >= 0 && QUESTIONS[g.q] && ["open", "reveal", "board"].includes(g.status)) {
    const i = g.q, q = QUESTIONS[i], mine = Object.entries(ans).filter(([k]) => k.startsWith(i + ":"));
    let counts = q.options.map(() => 0);
    if (q.type === "choice") { for (const [, a] of mine) if (counts[a.c] != null) counts[a.c]++; }
    else counts = [mine.filter(([, a]) => a.ok).length, mine.filter(([, a]) => !a.ok).length];   // right, wrong
    st.question = { index: i, text: q.text, options: q.options, stage: q.stage || {}, duration: dur(i), answer: q.type === "guess" && g.status === "open" ? null : answerOf(i, g), openedAt: g.openedAt,
      remaining: g.status === "open" ? remainingOf(i, g, now) : 0, counts, answered: mine.length, ...gameInfo(i, g) };
    if (q.type === "guess" && g.status !== "open") st.question.top = byGuess(mine, answerOf(i, g))
      .map(([k, a]) => ({ name: (players[k.slice(k.indexOf(":") + 1)] || {}).name || "?", t: a.c, diff: Math.abs(a.c - answerOf(i, g)), p: a.p })).slice(0, 5);
    if (q.type === "timing") st.question.top = mine.map(([k, a]) => ({ name: (players[k.slice(k.indexOf(":") + 1)] || {}).name || "?", t: a.c, diff: a.ms, p: a.p }))
      .sort((x, y) => x.diff - y.diff).slice(0, 8);
    if (q.type === "reflex" && g.status !== "open") st.question.top = mine.filter(([, a]) => Array.isArray(a.c)).sort((x, y) => y[1].p - x[1].p || x[1].ms - y[1].ms).slice(0, 6)
      .map(([k, a]) => ({ name: (players[k.slice(k.indexOf(":") + 1)] || {}).name || "?", n: a.c, p: a.p }));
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
  const q = QUESTIONS[i], t = (Date.now() - g.openedAt - showMs(i)) / 1000;   // seconds since answering opened
  if (t > dur(i) + (q.type === "reflex" ? 5 : 1.5)) return [409, { error: "late" }];
  if (t < -1) return [409, { error: "early" }];
  const ms = Math.round(Math.max(0, Math.min(t, dur(i))) * 1000);
  let a;
  if (q.type === "memory") {
    if (!Array.isArray(choice) || !choice.length || choice.length > q.answer.length || !choice.every(c => Number.isInteger(c) && c >= 0 && c < q.colors.length)) return [400, { error: "bad" }];
    a = { c: choice, ms, ok: choice.length === q.answer.length && choice.every((c, k) => c === q.answer[k]) };
  } else if (q.type === "reflex") {
    // choice: every tap that hit something, as [item, ms since the start]; checked against the same flight plan
    if (!Array.isArray(choice) || choice.length > 200) return [400, { error: "bad" }];
    if (t < dur(i) - 1) return [409, { error: "early" }];
    const h = huntSched(reflexSeed(g.openedAt, i), dur(i) * 1000, q.colors.length, q.speed), seen = new Set(), n = [0, 0, 0];   // right, gold, wrong
    let sum = 0, last = 0;
    for (const x of choice) {
      const [id, at] = Array.isArray(x) ? x : [], it = Number.isInteger(id) ? h.items[id] : null;
      if (!it || seen.has(id) || typeof at !== "number" || !(at >= it.t - 200 && at <= it.t + it.life + 200)) continue;
      seen.add(id);
      const w = huntWorth(h, it, at); sum += w; n[w === 3 ? 1 : w === 1 ? 0 : 2]++; last = Math.max(last, Math.round(at));
    }
    const p = Math.max(0, Math.min(HUNT_MAX, sum));
    a = { c: n, ms: last, ok: p > 0, p };
  } else if (q.type === "timing") {
    if (typeof choice !== "number" || !(choice >= 100 && choice <= 120000)) return [400, { error: "bad" }];
    const diff = Math.abs(choice - targetOf(i, g) * 1000), p = Math.max(0, Math.round(30 - diff / 100));
    a = { c: Math.round(choice), ms: Math.round(diff), ok: p > 0, p };
  } else if (q.type === "guess") {
    if (!Number.isInteger(choice) || choice < 1 || choice > 99999) return [400, { error: "bad" }];
    // 30 for the exact number, falling to 0 at half as many or half again as many
    const n = answerOf(i, g), p = Math.max(0, Math.round(30 * (1 - 2 * Math.abs(choice - n) / n)));
    a = { c: choice, ms, ok: p > 0, p, p0: p };
  } else {
    if (!Number.isInteger(choice) || choice < 0 || choice >= q.options.length) return [400, { error: "bad" }];
    a = { c: choice, ms, ok: choice === q.answer };
  }
  const [set] = await pipe([["HSETNX", K.ans, i + ":" + id, JSON.stringify(a)]]);
  return set ? [200, { ok: true }] : [409, { error: "already" }];
}

/* ---------- host actions ---------- */
async function action(b) {
  let { g: g0, players, ans } = await loadAll();
  if (b.action === "next" && g0 && g0.status === "open" && QUESTIONS[g0.q].type === "reflex") {
    // the phones send their catch when the hunt ends: give them a moment before the result is worked out
    const over = Date.now() - g0.openedAt - showMs(g0.q) - dur(g0.q) * 1000;
    if (over > -300 && over < 2500 && Object.keys(ans).filter(k => k.startsWith(g0.q + ":")).length < Object.keys(players).length) {
      await new Promise(r => setTimeout(r, 2500 - over));
      ({ g: g0, players, ans } = await loadAll());
      if (!g0 || g0.status !== "open") return [200, { ok: true }];
    }
  }
  const g = { ...FRESH(), ...g0, winners: [...(g0.winners || [])] };
  const s = g.status, n = QUESTIONS.length, act = b.action;
  const inQuiz = ["open", "reveal", "board", "end"].includes(s);
  const enterFinal = () => {
    const pool = finalPool(players, ans, g);
    g.status = "final";
    g.final = { winners: [], ...(g.final || {}), pool, total: pool.reduce((t, x) => t + x[2], 0), draw: null };
  };
  const startQuiz = () => Object.assign(g, { status: "open", q: 0, openedAt: Date.now() });
  const leaveQuiz = () => { if (inQuiz) g.resume = { status: s, q: g.q }; };
  const curType = inQuiz && s !== "end" && QUESTIONS[g.q] ? QUESTIONS[g.q].type : null;
  const resume = () => { Object.assign(g, { status: g.resume.status, q: g.resume.q }); if (g.status === "open") g.openedAt = Date.now(); g.resume = null; };
  const extra = [];

  // a match starts (and gets its number) at its first step past registration: raffle, quiz or final raffle
  const starts = (act === "tab" && b.tab !== "reg") || (act === "next" && ["lobby", "end"].includes(s)) || (act === "next" && s === "raffle");
  if (starts && !g.match) { const [no] = await pipe([["INCR", K.seq]]); g.match = Date.now(); g.matchNo = no; }
  if (act === "tab") {
    if (b.tab === "reg" && s !== "lobby") { leaveQuiz(); g.status = "lobby"; }
    else if (b.tab === "raffle" && s !== "raffle") { leaveQuiz(); g.status = "raffle"; g.raffle = null; }
    else if (b.tab === "final" && s !== "final") { leaveQuiz(); enterFinal(); }
    else if (b.tab === "fal" && s !== "fal") { leaveQuiz(); g.status = "fal"; g.fal = null; }
    else if (GAME_TYPES.includes(b.tab)) {
      // a game's tab jumps to its first round not played yet (or stays, if a round of it is already on);
      // the place in the quiz questions is kept, so the Quiz tab goes back to it
      if (curType === b.tab && s === "open") return [200, { ok: true }];
      const played = new Set(Object.keys(ans).map(k => +k.split(":")[0]));
      let to = QUESTIONS.findIndex((q, i) => q.type === b.tab && !played.has(i));
      if (to < 0) to = QUESTIONS.findIndex(q => q.type === b.tab);
      if (to < 0) return [200, { ok: true }];
      if (inQuiz && curType === "choice") leaveQuiz();
      Object.assign(g, { status: "open", q: to, openedAt: Date.now() });
    }
    else if (b.tab === "quiz" && (!inQuiz || (curType && curType !== "choice"))) {
      if (g.resume) resume();
      else {
        // first quiz question nobody has answered yet
        const played = new Set(Object.keys(ans).map(k => +k.split(":")[0]));
        const to = QUESTIONS.findIndex((q, i) => q.type === "choice" && !played.has(i));
        if (to >= 0) Object.assign(g, { status: "open", q: to, openedAt: Date.now() });
        else if (n && !inQuiz) startQuiz();
        else return [200, { ok: true }];
      }
    } else return [200, { ok: true }];
  } else if (act === "auto_reveal") {
    // the host page asks for this when everyone has answered; checked again here, so it can never skip a step
    const answered = Object.keys(ans).filter(k => k.startsWith(g.q + ":") && players[k.slice(k.indexOf(":") + 1)]).length;
    if (s !== "open" || g.q !== b.q || !Object.keys(players).length || answered < Object.keys(players).length) return [200, { ok: false }];
    g.status = "reveal";
  } else if (act === "next" && s === "lobby") {
    Object.assign(g, { status: "raffle", raffle: null });
  } else if (act === "next" && s === "raffle") {
    if (g.raffle && Date.now() < g.raffle.at + RAFFLE_MS) return [409, { error: "spinning" }];
    const pool = eligible(players, g);
    if (!pool.length) return [409, { error: "empty" }];
    const pick = pool[crypto.randomInt(pool.length)];
    g.raffle = { at: Date.now(), winnerId: pick.id, winnerName: pick.name, pool: pool.length };
    g.winners.push({ id: pick.id, name: pick.name, at: g.raffle.at });
  } else if (act === "back" && s === "raffle") {
    g.status = "lobby";
  } else if (act === "next" && s === "final") {
    const f = g.final || {};
    if (f.draw && Date.now() < f.draw.at + RAFFLE_MS) return [409, { error: "spinning" }];
    const pool = finalPool(players, ans, g), total = pool.reduce((t, x) => t + x[2], 0);
    if (!pool.length) return [409, { error: "empty" }];
    // weighted draw: ticket number r falls in the slice of the person who holds it
    let r = crypto.randomInt(total), k = 0;
    while (r >= pool[k][2]) { r -= pool[k][2]; k++; }
    const [id, name, w] = pool[k], at = Date.now();
    g.final = { ...f, pool, total, draw: { at, winnerId: id, winnerName: name, w, total, n: pool.length },
      winners: [...(f.winners || []), { id, name, at, w, total }] };
  } else if (act === "back" && s === "final") {
    if (g.resume) resume();
    else g.status = "lobby";
  } else if (act === "next" && s === "fal") {
    // Hafez fal: a random ghazal, not one already drawn in this match while others are left
    const used = new Set(g.falUsed || []);
    let left = HAFEZ.map((_, i) => i).filter(i => !used.has(i));
    if (!left.length) { left = HAFEZ.map((_, i) => i); g.falUsed = []; }
    const i = left[crypto.randomInt(left.length)];
    g.fal = { i, at: Date.now(), n: ((g.fal && g.fal.n) || 0) + 1 };
    g.falUsed = [...(g.falUsed || []), i];
  } else if (act === "back" && s === "fal") {
    if (g.fal) g.fal = null;
    else if (g.resume) resume();
    else g.status = "lobby";
  } else if (act === "next" && s === "end") {
    leaveQuiz(); enterFinal();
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
  } else if (act === "reset_game" || (act === "new_match" && !b.fresh)) {
    // new match with the same guests: the old one goes to the archive, everything of it is cleared
    extra.push(...archiveCmds(g, players, ans));
    Object.assign(g, { status: "lobby", q: -1, openedAt: 0, raffle: null, winners: [], resume: null, final: null, match: null, matchNo: 0, fal: null, falUsed: [], bowls: {}, targets: {} });
    extra.push(["DEL", K.ans, K.board]);
  } else if (act === "reset_all" || act === "new_match") {
    // new match, everyone registers again
    extra.push(...archiveCmds(g, players, ans));
    Object.assign(g, FRESH());
    extra.push(["DEL", K.ans, K.board, K.players, K.tokens, K.names]);
  } else if (act === "archive_delete") {
    await pipe([["HDEL", K.arch, String(b.id)], ["HDEL", K.archIdx, String(b.id)]]);
    return [200, { ok: true }];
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

  // a guess or time sense round was opened: a new bowl or number, unless guests have already answered this one (the host only stepped back)
  if (g.status === "open" && ["guess", "timing"].includes(QUESTIONS[g.q].type) && (s !== "open" || g.q !== g0.q) && !Object.keys(ans).some(k => k.startsWith(g.q + ":")))
    QUESTIONS[g.q].type === "guess" ? drawBowl(g) : drawTarget(g);

  // the phones' scores and ranks for this step
  const resets = ["reset_game", "reset_all", "new_match"].includes(act);
  if (["reveal", "board", "end"].includes(g.status) && !resets) {
    // a guess round: the closest guess gets the bonus (worked out again on every reveal, in case the round was reopened)
    let win;
    const gq = g.status !== "end" && QUESTIONS[g.q];
    if (gq && gq.type === "guess") {
      const mine = Object.entries(ans).filter(([k]) => k.startsWith(g.q + ":") && players[k.slice(k.indexOf(":") + 1)]);
      const best = (byGuess(mine, answerOf(g.q, g))[0] || [])[0];
      if (best) win = best.slice(best.indexOf(":") + 1);
      for (const [k, a] of mine) {
        const p = a.p0 + (k === best ? GUESS_BONUS : 0);
        if (p !== a.p) { a.p = p; a.ok = p > 0; extra.push(["HSET", K.ans, k, JSON.stringify(a)]); }
      }
    }
    const rows = withPrev(players, ans, g).map(r => [r.id, r.rank, r.score, r.prevRank, r.prevScore]);
    extra.push(["SET", K.board, JSON.stringify({ key: g.status + ":" + g.q + ":" + g.epoch, rows, win })]);
  }
  if (!resets) extra.push(...archiveCmds(g, players, ans));
  await pipe([...extra, ["SET", K.game, JSON.stringify(g)]]);
  return [200, { ok: true }];
}

/* ---------- archive ---------- */
async function archive(b) {
  if (b && b.id) {
    const [rec] = await pipe([["HGET", K.arch, String(b.id)]]);
    return rec ? [200, parse(rec)] : [404, { error: "not found" }];
  }
  const [idx] = await pipe([["HGETALL", K.archIdx]]);
  const list = Object.values(hashOf(idx)).map(v => parse(v)).filter(Boolean).sort((a, b) => b.at - a.at);
  return [200, { list }];
}

/* ---------- HTTP ---------- */
async function handle(method, route, body, token) {
  if (method === "GET" && route === "public") return [200, await publicState(), "public"];
  if (method === "POST" && route === "register") return register(body);
  if (method === "POST" && route === "lang") return setLang(token, body);
  if (method === "POST" && route === "answer") return answer(token, body);
  // the host page has no login: whoever opens /#admin runs the show
  if (method === "GET" && route === "admin/state") return [200, await adminState()];
  if (method === "POST" && route === "admin/action") return action(body);
  if (method === "POST" && route === "admin/archive") return archive(body);
  return [404, { error: "not found" }];
}

module.exports = { handle, nameKey, huntSched, huntWorth, reflexSeed };
