// Draws a bowl holding an exact number of pomegranate seeds:  node tools/render-bowl.js <count> <seed> <out.bmp> [width]
// Each seed is a clear, many-sided drop with a pale kernel inside. They are dropped into the bowl with a small physics simulation, then ray traced, so the number is the true one.
"use strict";
const { Worker, isMainThread, workerData } = require("worker_threads");
const N = +process.argv[2], SEED = +process.argv[3], OUT = process.argv[4], W = +(process.argv[5] || 1400), H = Math.round(W * .75);
let rs = (SEED + (isMainThread ? 0 : workerData.y0 * 7919)) >>> 0;
const rnd = () => { rs = (rs + 0x6D2B79F5) >>> 0; let t = rs; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

/* ---- physics: each seed is a big and a small ball joined by a rod ---- */
// a wide, shallow plate of one size for every count: nearly all seeds can be seen, and more seeds look like more
const a = 15.5, h = a * .17, R = (a * a + h * h) / (2 * h), CY = R - h;   // bowl: a cap of a sphere; rim at y=0, center at y=CY
let seeds = [], X = [];   // X: particles {x,y,z,px,py,pz,r}
if (isMainThread) {
for (let i = 0; i < N; i++) {
  const s = .92 + rnd() * .2, r1 = s * .88, r2 = s * (.42 + rnd() * .14), L = s * (1.05 + rnd() * .4);
  const an = rnd() * 6.283, rr = Math.sqrt(rnd()) * a * Math.min(.9, .068 * Math.sqrt(N)), y = 1 + i * .02 + rnd();
  const d = [rnd() - .5, rnd() - .5, rnd() - .5], l = Math.hypot(...d) || 1;
  const p = { x: Math.cos(an) * rr, y, z: Math.sin(an) * rr, r: r1 }, q = { x: p.x + d[0] / l * L, y: p.y + d[1] / l * L, z: p.z + d[2] / l * L, r: r2 };
  p.id = q.id = i; X.push(p, q); seeds.push({ p, q, L, s });
}
const CACHE = process.env.SEEDS_CACHE, fs = require("fs");
if (CACHE && fs.existsSync(CACHE)) seeds = JSON.parse(fs.readFileSync(CACHE));
else {
for (const p of X) { p.px = p.x; p.py = p.y; p.pz = p.z; }
const cell = 2.3, key = (i, j, k) => (i + 512) * 1048576 + (j + 512) * 1024 + (k + 512);
for (let step = 0; step < 620; step++) {
  for (const p of X) {
    const f = .96; let vx = (p.x - p.px) * f, vy = (p.y - p.py) * f - .012, vz = (p.z - p.pz) * f;
    const v = Math.hypot(vx, vy, vz); if (v > .35) { vx *= .35 / v; vy *= .35 / v; vz *= .35 / v; }
    if (step > 300 && v < .02) { vx *= .5; vz *= .5; }
    p.px = p.x; p.py = p.y; p.pz = p.z; p.x += vx; p.y += vy; p.z += vz;
  }
  for (let it = 0; it < 4; it++) {
    const g = new Map();
    X.forEach((p, i) => { const k = key(Math.floor(p.x / cell), Math.floor(p.y / cell), Math.floor(p.z / cell)); g.has(k) ? g.get(k).push(i) : g.set(k, [i]); });
    X.forEach((p, i) => {
      const ci = Math.floor(p.x / cell), cj = Math.floor(p.y / cell), ck = Math.floor(p.z / cell);
      for (let u = -1; u < 2; u++) for (let v = -1; v < 2; v++) for (let w = -1; w < 2; w++) for (const j of g.get(key(ci + u, cj + v, ck + w)) || []) {
        if (j <= i) continue; const q = X[j]; if (q.id === p.id) continue;
        const dx = q.x - p.x, dy = q.y - p.y, dz = q.z - p.z, D = Math.hypot(dx, dy, dz) || 1e-6, o = (p.r + q.r) * .97 - D;
        if (o > 0) { const m = o * .5 / D; p.x -= dx * m; p.y -= dy * m; p.z -= dz * m; q.x += dx * m; q.y += dy * m; q.z += dz * m; }
      }
    });
    for (const s of seeds) { const { p, q, L } = s, dx = q.x - p.x, dy = q.y - p.y, dz = q.z - p.z, D = Math.hypot(dx, dy, dz) || 1e-6, m = (D - L) / D * .5; p.x += dx * m; p.y += dy * m; p.z += dz * m; q.x -= dx * m; q.y -= dy * m; q.z -= dz * m; }
    for (const p of X) {
      const dy = p.y - CY, D = Math.hypot(p.x, dy, p.z), lim = R - p.r - .05;
      if (p.y < 0) { if (D > lim) { const k = lim / D; p.x *= k; p.z *= k; p.y = CY + dy * k; p.px += (p.x - p.px) * .3; p.pz += (p.z - p.pz) * .3; } }
      else { const hr = Math.hypot(p.x, p.z), lm = Math.max(1, a - p.r - .05 - p.y * 1.1); if (hr > lm) { p.x *= lm / hr; p.z *= lm / hr; } }   // heaped inside the rim, nothing falls out
    }
  }
}
if (CACHE) fs.writeFileSync(CACHE, JSON.stringify(seeds));
}
let top = -99, out = 0;
for (const s of seeds) { top = Math.max(top, s.p.y); if (Math.hypot(s.p.x, s.p.z) > a || Math.hypot(s.p.x, s.p.y - CY, s.p.z) > R && s.p.y < 0) out++; }
console.log(`seeds ${seeds.length}, outside the bowl ${out}, bowl radius ${a.toFixed(1)}, heap top ${top.toFixed(1)}`);
} else seeds = workerData.seeds;

/* ---- shapes: round cones for the seeds and the rim; spheres for the bowl ---- */
const prims = seeds.map((s, i) => ({ a: [s.p.x, s.p.y, s.p.z], b: [s.q.x, s.q.y, s.q.z], ra: s.p.r, rb: s.q.r, m: 0, t: (i * .618034) % 1, u: (i * .754878) % 1, id: i }));
/* a seed: flat sides pressed around a round cone, with soft edges: f(x) = log(sum(exp(K*(n.x - d))))/K, which is convex */
const MP = 13, PN = new Float64Array(prims.length * MP * 3), PD = new Float64Array(prims.length * MP), PK = new Float64Array(prims.length);
{
  let q = 0; const rr = () => { q = (q * 16807 + 12345) % 2147483647; return q / 2147483647; };
  prims.forEach((p, i) => {
    q = SEED * 1000 + i * 77 + 1; rr(); rr(); rr();
    const ba = [0, 1, 2].map(k => p.b[k] - p.a[k]), L = Math.hypot(...ba), z = ba.map(v => v / L), h0 = Math.abs(z[1]) > .9 ? [1, 0, 0] : [0, 1, 0];
    let x = [z[1] * h0[2] - z[2] * h0[1], z[2] * h0[0] - z[0] * h0[2], z[0] * h0[1] - z[1] * h0[0]]; const l = Math.hypot(...x); x = x.map(v => v / l);
    const y = [z[1] * x[2] - z[2] * x[1], z[2] * x[0] - z[0] * x[2], z[0] * x[1] - z[1] * x[0]];
    p.z = z; p.L = L; p.x = x; p.y = y; PK[i] = 9.5 / p.ra;
    const add = (j, c, sn, zz, r, o) => { const w = Math.sqrt(1 - zz * zz); let d = 0; for (let k = 0; k < 3; k++) { const n = w * (c * x[k] + sn * y[k]) + zz * z[k]; PN[(i * MP + j) * 3 + k] = n; d += n * o[k]; } PD[i * MP + j] = d + r; };
    const m = 5 + (rr() < .5 ? 1 : 0), ph = rr() * 6.283, tilt = (p.ra - p.rb) / L;
    let j = 0;
    for (let k = 0; k < m; k++) { const g = ph + (k + (rr() - .5) * .55) / m * 6.283; add(j++, Math.cos(g), Math.sin(g), Math.min(.8, Math.max(.05, tilt + (rr() - .5) * .22)), p.ra * (.94 + rr() * .14), p.a); }
    for (let k = 0; k < 4; k++) { const g = ph + (k + rr() * .6) / 4 * 6.283; add(j++, Math.cos(g), Math.sin(g), -.62 - rr() * .3, p.ra * (.95 + rr() * .15), p.a); }
    for (let k = 0; k < 2; k++) { const g = rr() * 6.283; add(j++, Math.cos(g), Math.sin(g), .8 + rr() * .18, p.rb * (.95 + rr() * .3), p.b); }
    for (; j < MP; j++) PD[i * MP + j] = 1e6;
    p.hue = rr(); p.dens = .8 + rr() * .55;
    p.pi = i;
  });
}
let gx = 0, gy = 0, gz = 0;
function fSeed(i, x, y, z) {   // value; leaves the gradient in gx, gy, gz
  const K = PK[i]; let mx = -1e9, b = i * MP;
  for (let j = 0; j < MP; j++) { const v = PN[(b + j) * 3] * x + PN[(b + j) * 3 + 1] * y + PN[(b + j) * 3 + 2] * z - PD[b + j]; TV[j] = v; if (v > mx) mx = v; }
  let sum = 0; gx = gy = gz = 0;
  for (let j = 0; j < MP; j++) { const e = (TV[j] - mx) * K; if (e < -9) continue; const w = Math.exp(e); sum += w; gx += w * PN[(b + j) * 3]; gy += w * PN[(b + j) * 3 + 1]; gz += w * PN[(b + j) * 3 + 2]; }
  gx /= sum; gy /= sum; gz /= sum; return mx + Math.log(sum) / K;
}
const TV = new Float64Array(MP);
function hitSeed(o, d, p) {   // Newton steps along the ray: the shape is convex, so they never pass the surface
  const c = p.c, ox = c[0] - o[0], oy = c[1] - o[1], oz = c[2] - o[2], b = ox * d[0] + oy * d[1] + oz * d[2], q = p.rad * p.rad - (ox * ox + oy * oy + oz * oz - b * b);
  if (q < 0 || b + p.rad < 0) return -1;
  let t = Math.max(0, b - Math.sqrt(q));
  for (let i = 0; i < 12; i++) {
    const f = fSeed(p.pi, o[0] + d[0] * t, o[1] + d[1] * t, o[2] + d[2] * t), s = gx * d[0] + gy * d[1] + gz * d[2];
    if (f < 1.5e-3) return s < 0 && t > 0 ? t : -1;
    if (s > -1e-4) return -1;
    t -= f / s; if (t > b + p.rad) return -1;
  }
  return t;
}
const RT = a * .028, M = 96, RIM = a + RT * .6;
for (let i = 0; i < M; i++) { const u = i / M * 6.28319, v = (i + 1) / M * 6.28319; prims.push({ a: [Math.cos(u) * RIM, 0, Math.sin(u) * RIM], b: [Math.cos(v) * RIM, 0, Math.sin(v) * RIM], ra: RT, rb: RT, m: 1 }); }
for (const p of prims) { if (p.m === 0) { p.c = [0, 1, 2].map(k => p.a[k] + p.z[k] * (p.L + p.rb - p.ra) / 2); p.rad = (p.L + p.ra + p.rb) / 2 * 1.16; p.lo = p.c.map(v => v - p.rad); p.hi = p.c.map(v => v + p.rad); continue; } p.lo = [0, 1, 2].map(k => Math.min(p.a[k] - p.ra, p.b[k] - p.rb)); p.hi = [0, 1, 2].map(k => Math.max(p.a[k] + p.ra, p.b[k] + p.rb)); }
function build(ps) {
  const lo = [0, 1, 2].map(k => Math.min(...ps.map(p => p.lo[k]))), hi = [0, 1, 2].map(k => Math.max(...ps.map(p => p.hi[k])));
  if (ps.length <= 3) return { lo, hi, ps };
  const e = hi.map((v, k) => v - lo[k]), ax = e.indexOf(Math.max(...e));
  ps.sort((p, q) => p.lo[ax] + p.hi[ax] - q.lo[ax] - q.hi[ax]);
  const m = ps.length >> 1; return { lo, hi, l: build(ps.slice(0, m)), r: build(ps.slice(m)) };
}
const root = build(prims.slice());
const dot = (p, q) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2], sub = (p, q) => [p[0] - q[0], p[1] - q[1], p[2] - q[2]];
const norm = v => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; }, cross = (p, q) => [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]];
let hN = null;
function hitCone(o, d, p) {   // ray against a round cone (Inigo Quilez's formula); sets hN
  const ba = sub(p.b, p.a), oa = sub(o, p.a), ob = sub(o, p.b), rr = p.ra - p.rb;
  const m0 = dot(ba, ba), m1 = dot(ba, oa), m2 = dot(ba, d), m3 = dot(d, oa), m5 = dot(oa, oa), m6 = dot(ob, d), m7 = dot(ob, ob);
  const d2 = m0 - rr * rr, k2 = d2 - m2 * m2, k1 = d2 * m3 - m1 * m2 + m2 * rr * p.ra, k0 = d2 * m5 - m1 * m1 + m1 * rr * p.ra * 2 - m0 * p.ra * p.ra;
  const hh = k1 * k1 - k0 * k2; if (hh < 0) return -1;
  const t = (-Math.sqrt(hh) - k1) / k2, y = m1 - p.ra * rr + t * m2;
  if (y > 0 && y < d2) { hN = norm([0, 1, 2].map(k => d2 * (oa[k] + t * d[k]) - ba[k] * y)); return t; }
  const h1 = m3 * m3 - m5 + p.ra * p.ra, h2 = m6 * m6 - m7 + p.rb * p.rb; if (Math.max(h1, h2) < 0) return -1;
  let r = 1e20;
  if (h1 > 0) { r = -m3 - Math.sqrt(h1); hN = [0, 1, 2].map(k => (oa[k] + r * d[k]) / p.ra); }
  if (h2 > 0) { const t2 = -m6 - Math.sqrt(h2); if (t2 < r) { r = t2; hN = [0, 1, 2].map(k => (ob[k] + r * d[k]) / p.rb); } }
  return r;
}
function boxHit(n, o, inv, best) {
  let t0 = 0, t1 = best;
  for (let k = 0; k < 3; k++) { let u = (n.lo[k] - o[k]) * inv[k], v = (n.hi[k] - o[k]) * inv[k]; if (u > v) { const w = u; u = v; v = w; } if (u > t0) t0 = u; if (v < t1) t1 = v; if (t0 > t1) return false; }
  return true;
}
const TH = a * .035, FY = -h - a * .06;   // bowl wall thickness; table height
function trace(o, d, max, any, skip) {
  let best = max, res = null; const inv = [1 / d[0], 1 / d[1], 1 / d[2]], st = [root];
  while (st.length) {
    const n = st.pop(); if (!boxHit(n, o, inv, best)) continue;
    if (n.ps) { for (const p of n.ps) { const t = p.m ? hitCone(o, d, p) : p === skip ? -1 : hitSeed(o, d, p); if (t > 1e-3 && t < best) { best = t; res = { p, n: p.m ? hN : norm([gx, gy, gz]), m: p.m }; if (any) return res; } } }
    else st.push(n.l, n.r);
  }
  const oc = [o[0], o[1] - CY, o[2]], b = dot(oc, d);
  for (const [rad, inner] of [[R, 1], [R + TH, 0]]) {
    const q = b * b - dot(oc, oc) + rad * rad; if (q < 0) continue; const sq = Math.sqrt(q);
    for (const t of [-b - sq, -b + sq]) if (t > 1e-3 && t < best && o[1] + t * d[1] < 0) {
      best = t; let nn = norm([oc[0] + t * d[0], oc[1] + t * d[1], oc[2] + t * d[2]]); if (inner) nn = nn.map(v => -v); if (dot(nn, d) > 0) nn = nn.map(v => -v);
      res = { n: nn, m: inner ? 3 : 2 }; if (any) return res;
    }
  }
  if (d[1] < 0) {
    const t = (FY - o[1]) / d[1]; if (t > 1e-3 && t < best) { best = t; res = { n: [0, 1, 0], m: 4 }; }
    // the foot of the bowl
  }
  if (res) res.t = best; return res;
}
/* ---- light and color ---- */
const SUN = norm([-.55, 1, .35]), T1 = norm(cross(SUN, [0, 0, 1])), T2 = cross(SUN, T1);
const mix = (p, q, k) => p.map((v, i) => v + (q[i] - v) * k), sm = (x, y, v) => { v = Math.min(1, Math.max(0, (v - x) / (y - x))); return v * v * (3 - 2 * v); };
function sky(d) {   // what a shiny surface mirrors: a warm softbox above, a cool one behind, a dark room
  const k = dot(d, SUN), x = dot(d, T1), y = dot(d, T2), up = sm(-.1, 1, d[1]);
  let c = [.05 + .16 * up, .07 + .17 * up, .06 + .15 * up];
  if (k > 0 && Math.abs(x / k) < .3 && Math.abs(y / k) < .22) c = [5.2, 4.8, 4.2];
  const q = dot(d, norm([.75, .45, -.6])); if (q > .93) c = c.map((v, i) => v + [.9, 1.05, 1.1][i] * sm(.93, .97, q));
  return c;
}
function hemi(n) { const u = rnd() * 6.283, v = rnd(), r = Math.sqrt(v), t = norm(Math.abs(n[1]) > .9 ? cross(n, [1, 0, 0]) : cross(n, [0, 1, 0])), b = cross(n, t), z = Math.sqrt(1 - v); return [0, 1, 2].map(k => t[k] * Math.cos(u) * r + b[k] * Math.sin(u) * r + n[k] * z); }
function shade(o, d) {
  const x = trace(o, d, 1e9); if (!x) return [.012, .05, .038];
  const P = [0, 1, 2].map(k => o[k] + d[k] * x.t); let n = x.n;
  const S = [0, 1, 2].map(k => P[k] + n[k] * .02);
  let lit = 0, amb = 0;
  { const j = .13, l = norm([0, 1, 2].map(k => SUN[k] + T1[k] * (rnd() - .5) * j * 2 + T2[k] * (rnd() - .5) * j * 2)); lit = trace(S, l, 1e9, true, x.p) ? 0 : 1; }
  for (let i = 0; i < 2; i++) amb += trace(S, hemi(n), a * .45, true, x.p) ? 0 : .5;
  const nl = Math.max(0, dot(n, SUN)), nv = Math.max(0, -dot(n, d));
  if (x.m === 0) {
    const p = x.p, F = .03 + .97 * Math.pow(1 - nv, 5);
    // mirrored light: the lamps, or the neighbour seeds
    const r = [0, 1, 2].map(k => d[k] + 2 * nv * n[k]), rb = trace(S, r, a * .6, true, p), mir = rb ? (rb.m === 0 ? [.16, .008, .016] : [.05, .16, .17]) : sky(r);
    // the ray bends into the juice, runs to the far side, and may pass the pale kernel
    const et = 1 / 1.35, cs = Math.sqrt(1 - et * et * (1 - nv * nv)), w = norm([0, 1, 2].map(k => et * d[k] + (et * nv - cs) * n[k]));
    const far = p.rad * 2.4, B = [0, 1, 2].map(k => P[k] + w[k] * far), bt = hitSeed(B, w.map(v => -v), p), len = bt < 0 ? .05 : Math.max(.03, far - bt);
    const E = [0, 1, 2].map(k => P[k] + w[k] * len), hit = trace(E, w, a * .5, false, p);
    const back = !hit ? [.55, .55, .5] : hit.m === 0 ? [.34, .02, .035] : hit.m === 3 ? [.1, .42, .44] : [.4, .3, .15];
    const sg = [.16, 2.5, 1.9].map(v => v * p.dens), wrap = Math.max(0, (dot(n, SUN) + .55) / 1.55), li = .16 + .84 * lit;
    const thru = Math.max(0, -dot(w, SUN) * .5 + .5) , body = mix([.5, .004, .018], [.8, .018, .042], p.hue);
    const glow = .3 * amb + .07 + li * (.5 * wrap + .42 * Math.pow(Math.max(0, dot(w, SUN) * .5 + .5), 1.5)), fill = 1 - Math.exp(-len * 1.15);
    let c = [0, 1, 2].map(k => back[k] * Math.exp(-sg[k] * len) * (.35 + .65 * amb) * .8 + body[k] * fill * glow * (1 - .22 * thru));
    // the kernel: a small ellipsoid along the seed
    const kc = [0, 1, 2].map(k => p.a[k] + p.z[k] * p.L * .42 - P[k]), ra = p.ra * .44, rl = p.L * .5 + p.ra * .22;
    const loc = v => [dot(v, p.x) / ra, dot(v, p.y) / ra, dot(v, p.z) / rl], q0 = loc(kc), q1 = loc(w), qa = dot(q1, q1), qb = dot(q0, q1), qd = qb * qb - qa * (dot(q0, q0) - 1);
    if (qd > 0) {
      const tk = (qb - Math.sqrt(qd)) / qa, soft = sm(0, .8, Math.sqrt(qd / qa) ), kn = norm([0, 1, 2].map(k => (q1[0] * tk - q0[0]) * p.x[k] / ra + (q1[1] * tk - q0[1]) * p.y[k] / ra + (q1[2] * tk - q0[2]) * p.z[k] / rl));
      const kl = .3 * amb + .1 + li * Math.max(0, (dot(kn, SUN) + .4) / 1.4) * .95;
      const kcx = [1, .74, .56].map((v, k) => v * kl * Math.exp(-sg[k] * Math.max(0, tk) * .62)); c = mix(c, kcx, soft * .44);
    }
    // the pale tip where the seed was joined to the fruit
    const tip = sm(.86, 1.12, dot(sub(P, p.a), p.z) / (p.L + p.rb * .6)); c = mix(c, [.95, .5, .42].map(v => v * (.3 * amb + .12 + .6 * wrap * li)), tip * .5);
    const vis = rb ? 1 : .3 + .7 * Math.max(lit, amb);
    return c.map((v, k) => v * (1 - F) + mir[k] * (F + .025) * vis * 1.5);
  }
  if (x.m === 4) {
    const dd = Math.hypot(P[0], P[2]) / a, cl = mix([.014, .085, .06], [.004, .022, .017], sm(.8, 3.6, dd));
    return cl.map(v => v * (.5 * amb + .25 + 1.1 * nl * lit));
  }
  let col = x.m === 1 ? [.72, .43, .1] : [.02, .36, .42];
  if (x.m === 2) {   // turquoise glaze with a gold and ivory band
    const an = Math.atan2(P[2], P[0]), yy = -P[1] / h, w = .13 + .035 * Math.cos(an * 28);
    if (yy < .055 + .0) col = [.72, .43, .1]; else if (yy < w + .06) col = [.93, .88, .74]; else if (yy < w + .085) col = [.72, .43, .1];
    else { const q = Math.cos(an * 14) * .5 + .5, z = (yy - .5) / .17; if (q * q > .25 + z * z * .75) col = q * q > .5 + z * z ? [.93, .88, .74] : [.72, .43, .1]; }
  }
  const r = [0, 1, 2].map(k => d[k] - 2 * dot(d, n) * n[k]), F = (x.m === 1 ? .35 : .05) + .6 * Math.pow(1 - nv, 5), s = sky(r);
  return col.map((v, k) => v * (.42 * amb + .1 + .95 * nl * lit) * (1 - F * .5) + s[k] * F * (x.m === 1 ? v * 1.3 : 1) * (.3 + .7 * lit));
}
const EYE = [0, a * 3.05, a * 2.3], LOOK = [0, 0, a * .06], fw = norm(sub(LOOK, EYE)), rt = norm(cross(fw, [0, 1, 0])), up = cross(rt, fw), FOV = .262;
const SPP = +(process.env.SPP || 9), aces = v => { v *= .62; v = v * (2.51 * v + .03) / (v * (2.43 * v + .59) + .14); return Math.pow(Math.min(1, Math.max(0, v)), 1 / 2.2); };
if (isMainThread) {
  const sab = new SharedArrayBuffer(W * H * 3), cnt = new SharedArrayBuffer(N * 4), n = Math.max(1, Math.min(12, require("os").cpus().length - 2)); let left = n;
  for (let y0 = 0; y0 < n; y0++) new Worker(__filename, { argv: process.argv.slice(2), workerData: { sab, cnt, seeds, y0, step: n } }).on("exit", () => { if (--left) return; save(Buffer.from(sab));
    // how many seeds show: a seed counts when about a tenth of it or more is in view
    const px = [...new Int32Array(cnt)], full = px.slice().sort((x, y) => y - x)[Math.floor(N * .1)]; console.log(`${N} seeds, ${px.filter(v => v > full * .1).length} in view`); });
} else {
  const PX = new Uint8Array(workerData.sab), CNT = new Int32Array(workerData.cnt);
for (let y = workerData.y0; y < H; y += workerData.step) for (let x = 0; x < W; x++) {
  let c = [0, 0, 0];
  { const u = ((x + .5) / W * 2 - 1) * FOV * W / H, v = (1 - (y + .5) / H * 2) * FOV, q = trace(EYE, norm([0, 1, 2].map(k => fw[k] + rt[k] * u + up[k] * v)), 1e9); if (q && q.m === 0) Atomics.add(CNT, q.p.id, 1); }
  for (let s = 0; s < SPP; s++) {
    const u = ((x + (s % 3 + rnd()) / 3) / W * 2 - 1) * FOV * W / H, v = (1 - (y + (Math.floor(s / 3) + rnd()) / 3) / H * 2) * FOV;
    const q = shade(EYE, norm([0, 1, 2].map(k => fw[k] + rt[k] * u + up[k] * v))); for (let k = 0; k < 3; k++) c[k] += Math.min(3, q[k]);
  }
  const i = ((H - 1 - y) * W + x) * 3, px = PX; px[i] = aces(c[2] / SPP) * 255; px[i + 1] = aces(c[1] / SPP) * 255; px[i + 2] = aces(c[0] / SPP) * 255;
}
}
function save(px) {
const row = W * 3, pad = (4 - row % 4) % 4, size = 54 + (row + pad) * H, b = Buffer.alloc(size);
b.write("BM"); b.writeUInt32LE(size, 2); b.writeUInt32LE(54, 10); b.writeUInt32LE(40, 14); b.writeInt32LE(W, 18); b.writeInt32LE(H, 22); b.writeUInt16LE(1, 26); b.writeUInt16LE(24, 28); b.writeUInt32LE(size - 54, 34);
for (let y = 0; y < H; y++) px.copy(b, 54 + y * (row + pad), y * row, (y + 1) * row);
require("fs").writeFileSync(OUT, b);
}
