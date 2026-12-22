// Draws a bowl holding an exact number of pomegranate seeds:  node tools/render-bowl.js <count> <seed> <out.bmp> [width]
// The seeds are dropped into the bowl with a small physics simulation, then ray traced, so the number is the true one.
"use strict";
const { Worker, isMainThread, workerData } = require("worker_threads");
const N = +process.argv[2], SEED = +process.argv[3], OUT = process.argv[4], W = +(process.argv[5] || 1400), H = Math.round(W * .75);
let rs = (SEED + (isMainThread ? 0 : workerData.y0 * 7919)) >>> 0;
const rnd = () => { rs = (rs + 0x6D2B79F5) >>> 0; let t = rs; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

/* ---- physics: each seed is a big and a small ball joined by a rod ---- */
const a = Math.cbrt(N * 6.9 / 1.12), h = a * .6, R = (a * a + h * h) / (2 * h), CY = R - h;   // bowl: a cap of a sphere; rim at y=0, center at y=CY
let seeds = [], X = [];   // X: particles {x,y,z,px,py,pz,r}
if (isMainThread) {
for (let i = 0; i < N; i++) {
  const s = .92 + rnd() * .2, r1 = s * .9, r2 = s * (.4 + rnd() * .12), L = s * (1.25 + rnd() * .35);
  const an = rnd() * 6.283, rr = Math.sqrt(rnd()) * a * .55, y = 2 + i * .045 + rnd();
  const d = [rnd() - .5, rnd() - .5, rnd() - .5], l = Math.hypot(...d) || 1;
  const p = { x: Math.cos(an) * rr, y, z: Math.sin(an) * rr, r: r1 }, q = { x: p.x + d[0] / l * L, y: p.y + d[1] / l * L, z: p.z + d[2] / l * L, r: r2 };
  p.id = q.id = i; X.push(p, q); seeds.push({ p, q, L, s });
}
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
      if (p.y < 0) { if (D > lim) { const k = lim / D; p.x *= k; p.z *= k; p.y = CY + dy * k; } }
      else { const hr = Math.hypot(p.x, p.z), lm = Math.max(1, a - p.r - .05 - p.y * 1.1); if (hr > lm) { p.x *= lm / hr; p.z *= lm / hr; } }   // heaped inside the rim, nothing falls out
    }
  }
}
let top = -99, out = 0;
for (const s of seeds) { top = Math.max(top, s.p.y); if (Math.hypot(s.p.x, s.p.z) > a || Math.hypot(s.p.x, s.p.y - CY, s.p.z) > R && s.p.y < 0) out++; }
console.log(`seeds ${seeds.length}, outside the bowl ${out}, bowl radius ${a.toFixed(1)}, heap top ${top.toFixed(1)}`);
} else seeds = workerData.seeds;

/* ---- shapes: round cones for the seeds and the rim; spheres for the bowl ---- */
const prims = seeds.map((s, i) => ({ a: [s.p.x, s.p.y, s.p.z], b: [s.q.x, s.q.y, s.q.z], ra: s.p.r, rb: s.q.r, m: 0, t: (i * .618034) % 1, u: (i * .754878) % 1, id: i }));
const RT = a * .028, M = 96, RIM = a + RT * .6;
for (let i = 0; i < M; i++) { const u = i / M * 6.28319, v = (i + 1) / M * 6.28319; prims.push({ a: [Math.cos(u) * RIM, 0, Math.sin(u) * RIM], b: [Math.cos(v) * RIM, 0, Math.sin(v) * RIM], ra: RT, rb: RT, m: 1 }); }
for (const p of prims) { p.lo = [0, 1, 2].map(k => Math.min(p.a[k] - p.ra, p.b[k] - p.rb)); p.hi = [0, 1, 2].map(k => Math.max(p.a[k] + p.ra, p.b[k] + p.rb)); }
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
function trace(o, d, max, any) {
  let best = max, res = null; const inv = [1 / d[0], 1 / d[1], 1 / d[2]], st = [root];
  while (st.length) {
    const n = st.pop(); if (!boxHit(n, o, inv, best)) continue;
    if (n.ps) { for (const p of n.ps) { const t = hitCone(o, d, p); if (t > 1e-3 && t < best) { best = t; res = { p, n: hN, m: p.m }; if (any) return res; } } }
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
  { const j = .13, l = norm([0, 1, 2].map(k => SUN[k] + T1[k] * (rnd() - .5) * j * 2 + T2[k] * (rnd() - .5) * j * 2)); lit = trace(S, l, 1e9, true) ? 0 : 1; }
  for (let i = 0; i < 2; i++) amb += trace(S, hemi(n), a * .45, true) ? 0 : .5;
  const nl = Math.max(0, dot(n, SUN)), nv = Math.max(0, -dot(n, d));
  if (x.m === 0) {
    const p = x.p, ax = sub(p.b, p.a), tt = dot(sub(P, p.a), ax) / dot(ax, ax);
    // soft facets, as real seeds have from being pressed together
    const e = norm(cross(ax, [.3, .5, .8])), f = cross(norm(ax), e), g = Math.atan2(dot(n, f), dot(n, e)) + p.u * 6, al = dot(n, norm(ax)), fk = Math.sin(g * 5) * .34 * sm(.35, .9, Math.sqrt(Math.max(0, 1 - al * al)));
    n = norm([0, 1, 2].map(k => n[k] + (e[k] * -Math.sin(g) + f[k] * Math.cos(g)) * fk));
    const base = mix([.36, .004, .016], [.62, .014, .034], p.t), wrap = Math.max(0, (dot(n, SUN) + .45) / 1.45);
    let c = base.map(v => v * (.34 * amb + .08 + 1.05 * wrap * (.3 + .7 * lit)));
    // light glowing through the juicy flesh, and the paler kernel inside
    const glow = Math.pow(1 - nv, 2) * (.34 + .75 * lit) * (.35 + .65 * amb); c = [c[0] + glow * .85, c[1] + glow * .07, c[2] + glow * .11];
    const core = sm(.55, .97, nv) * sm(-.7, .5, tt) * .2 * (.35 + .65 * lit); c = mix(c, [.9, .3, .27], core);
    const r = [0, 1, 2].map(k => d[k] - 2 * dot(d, n) * n[k]), F = .045 + .7 * Math.pow(1 - nv, 5), s = sky(r), vis = .25 + .75 * (lit * .6 + amb * .4);
    return c.map((v, k) => v * (1 - F) + s[k] * (F + .05) * vis * 1.7);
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
const EYE = [0, a * 2.35, a * 3.0], LOOK = [0, -a * .2, 0], fw = norm(sub(LOOK, EYE)), rt = norm(cross(fw, [0, 1, 0])), up = cross(rt, fw), FOV = .245;
const SPP = 9, aces = v => { v *= .62; v = v * (2.51 * v + .03) / (v * (2.43 * v + .59) + .14); return Math.pow(Math.min(1, Math.max(0, v)), 1 / 2.2); };
if (isMainThread) {
  const sab = new SharedArrayBuffer(W * H * 3), n = Math.max(1, Math.min(12, require("os").cpus().length - 2)); let left = n;
  for (let y0 = 0; y0 < n; y0++) new Worker(__filename, { argv: process.argv.slice(2), workerData: { sab, seeds, y0, step: n } }).on("exit", () => { if (!--left) save(Buffer.from(sab)); });
} else {
  const PX = new Uint8Array(workerData.sab);
for (let y = workerData.y0; y < H; y += workerData.step) for (let x = 0; x < W; x++) {
  let c = [0, 0, 0];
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
