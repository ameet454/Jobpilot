// Finds poses where body parts pass through each other, through equipment or
// through the floor, using the skinned body mesh (same maths as the app's
// SkinnedMesh). Used by tests/body-clash.test.js and clash-report.mjs.
import { readFileSync } from 'node:fs';
import { EXERCISE_BY_ID } from '../../src/data/exercises.js';
import { DUMBBELL, DUMBBELL_HALF, dumbbellAt, FLOOR_Y, rig, v } from '../../src/lib/rig3d.js';
import { boneFrames, unpackBody } from '../../src/components/bodyModel.js';
import { machineParts } from '../../src/lib/equipment.js';

const meta = JSON.parse(readFileSync(new URL('../../public/body/body.json', import.meta.url)));
const raw = readFileSync(new URL('../../public/body/body.bin', import.meta.url));
const D = unpackBody(meta, raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));
const n = meta.vertexCount;
const P = D.position;

const regionOfBone = (b) => (/^(pelvis|chest|girdle)/.test(b) ? 'trunk' : b === 'head' ? 'head' : /^(ua|fa|hand)/.test(b) ? `arm${b.endsWith('-1') ? '-1' : '1'}` : `leg${b.endsWith('-1') ? '-1' : '1'}`);
const region = new Array(n);
const isEye = new Uint8Array(n);
for (let i = 0; i < n; i += 1) {
  let best = 0; for (let k = 1; k < 4; k += 1) if (D.skinWeight[i * 4 + k] > D.skinWeight[i * 4 + best]) best = k;
  region[i] = regionOfBone(meta.bones[D.skinIndex[i * 4 + best]]);
  isEye[i] = D.attr[i * 2];
}
const rest = meta.bones.map((b) => meta.rest[b]);
const local = (fr, p) => { const d = v.sub(p, fr.a); return [v.dot(d, fr.l), v.dot(d, fr.u), v.dot(d, fr.f)]; };
const world = (fr, q, k) => v.add(fr.a, v.add(v.add(v.mul(fr.l, q[0]), v.mul(fr.u, q[1] * k)), v.mul(fr.f, q[2])));

/** Posed vertex positions for rig R (`flat`: palms-flat hand morph). */
export function skin(R, flat = false) {
  const F = boneFrames(meta, R);
  const out = new Float32Array(n * 3);
  for (let i = 0; i < n; i += 1) {
    const p = [P[i * 3] + (flat ? D.flat[i * 3] : 0), P[i * 3 + 1] + (flat ? D.flat[i * 3 + 1] : 0), P[i * 3 + 2] + (flat ? D.flat[i * 3 + 2] : 0)];
    let x = 0; let y = 0; let z = 0;
    for (let k = 0; k < 4; k += 1) {
      const w = D.skinWeight[i * 4 + k] / 255; if (!w) continue;
      const bi = D.skinIndex[i * 4 + k];
      const q = world(F[bi].fr, local(rest[bi], p), F[bi].stretch);
      x += q[0] * w; y += q[1] * w; z += q[2] * w;
    }
    out[i * 3] = x; out[i * 3 + 1] = y; out[i * 3 + 2] = z;
  }
  return out;
}

const VOX = 2.5;
const key = (x, y, z) => `${Math.floor(x / VOX)},${Math.floor(y / VOX)},${Math.floor(z / VOX)}`;
/** Voxels shared by regions that should not overlap, ignoring the joints where they attach. */
export function clashes(R, S) {
  const occ = {};
  for (let i = 0; i < n; i += 1) {
    if (isEye[i]) continue;
    const p = [S[i * 3], S[i * 3 + 1], S[i * 3 + 2]];
    const r = region[i];
    if (r.startsWith('arm') && v.len(v.sub(p, R.J[`shoulder${r.slice(3)}`])) < 15) continue;
    if (r.startsWith('leg') && v.len(v.sub(p, R.J[`hip${r.slice(3)}`])) < 17) continue;
    if (r === 'trunk' && (v.len(v.sub(p, R.J.shoulder1)) < 11 || v.len(v.sub(p, R.J['shoulder-1'])) < 11)) continue;
    (occ[key(...p)] ||= new Set()).add(r);
  }
  const pairs = {};
  for (const set of Object.values(occ)) {
    if (set.size < 2) continue;
    const rs = [...set].sort();
    for (let a = 0; a < rs.length; a += 1) for (let b = a + 1; b < rs.length; b += 1) {
      const pk = `${rs[a]}×${rs[b]}`;
      if (pk === 'head×trunk' || pk === 'leg-1×leg1') continue;
      pairs[pk] = (pairs[pk] || 0) + 1;
    }
  }
  return pairs;
}

/** How far the lowest vertex sinks below the floor. */
export function floorDepth(S) {
  let y = Infinity;
  for (let i = 1; i < S.length; i += 3) y = Math.min(y, S[i]);
  return Math.max(0, -y);
}

function propBoxes(ex, ox) {
  const boxes = [];
  ex.props.forEach((pr, pi) => {
    if (pr.t !== 'line' || pr.kind === 'bar' || pr.kind === 'dipbars') return; // bars are held in the fists
    const pts = pr.pts.map(([x, y]) => [x - ox, FLOOR_Y - y, 0]);
    for (let i = 0; i < pts.length - 1; i += 1) {
      const zs = pr.kind === 'dipbars' ? [-26, 26] : [pr.z || 0];
      const depth = pr.d || (pr.kind === 'dipbars' || pr.w <= 6 ? 5 : 30);
      for (const z of zs) boxes.push({ pi, seg: i, a: pts[i], b: pts[i + 1], z, half: [v.len(v.sub(pts[i + 1], pts[i])) / 2, pr.w / 2, depth / 2] });
    }
  });
  return boxes;
}
/** Equipment boxes the body cuts into: [{ prop, seg, depth, push }] (push = 2-D move, y down, that clears it). */
export function propClashes(ex, S, ox) {
  const out = [];
  for (const bx of propBoxes(ex, ox)) {
    const c = v.lerp(bx.a, bx.b, 0.5); c[2] = bx.z;
    const ux = v.norm(v.sub(bx.b, bx.a)); const uy = [-ux[1], ux[0], 0];
    let deepPos = 0; let deepNeg = 0; let count = 0;
    for (let i = 0; i < n; i += 1) {
      const d = [S[i * 3] - c[0], S[i * 3 + 1] - c[1], S[i * 3 + 2] - c[2]];
      if (Math.abs(v.dot(d, ux)) > bx.half[0] || Math.abs(d[2]) > bx.half[2]) continue;
      const y = v.dot(d, uy);
      if (Math.abs(y) >= bx.half[1]) continue;
      count += 1;
      if (y >= 0) deepPos = Math.max(deepPos, y + bx.half[1]); else deepNeg = Math.max(deepNeg, bx.half[1] - y);
    }
    if (count < 15) continue;
    const moveAlong = deepPos >= deepNeg ? -deepPos : deepNeg;
    const push = [uy[0] * moveAlong, -uy[1] * moveAlong];
    out.push({ prop: bx.pi, seg: bx.seg, count, depth: +Math.max(deepPos, deepNeg).toFixed(1), push: push.map((q) => +q.toFixed(1)) });
  }
  return out;
}

/** Hands holding a dumbbell, as scene3d.js draws them (1 right, -1 left; goblet `mid` excluded). */
export function dumbbellHands(ex) {
  const out = [];
  for (const p of ex.props || []) {
    if (p.t !== 'dumbbell' || p.mid) continue;
    out.push(...(ex.view === 'front' ? [p.at === 'handL' ? -1 : 1] : p.one ? [1] : [1, -1]));
  }
  return out;
}
const boneOf = Array.from({ length: n }, (_, i) => {
  let best = 0; for (let k = 1; k < 4; k += 1) if (D.skinWeight[i * 4 + k] > D.skinWeight[i * 4 + best]) best = k;
  return meta.bones[D.skinIndex[i * 4 + best]];
});
/** Skin vertices inside each dumbbell's plates, per body bone: { bone: count }. */
export function dumbbellClashes(ex, R, S) {
  const out = {};
  for (const s of dumbbellHands(ex)) {
    const { c, ax } = dumbbellAt(R, s);
    for (let i = 0; i < n; i += 1) {
      const d = [S[i * 3] - c[0], S[i * 3 + 1] - c[1], S[i * 3 + 2] - c[2]];
      const along = v.dot(d, ax);
      if (Math.abs(along) < DUMBBELL.inner || Math.abs(along) > DUMBBELL_HALF) continue;
      if (v.len(v.sub(d, v.mul(ax, along))) < DUMBBELL.plateR) out[boneOf[i]] = (out[boneOf[i]] || 0) + 1;
    }
  }
  return out;
}

/*
 * Machine parts that move with the body (lib/equipment.js): pads and rollers may touch
 * the skin but not sink into it; cables, ropes, bars and levers must not cross the skin
 * anywhere except inside the fists that hold them.
 */
const tri = D.index;
const nearGrip = 13; // a fist is about 12 long: a cable or bar leaving it is not inside the arm
/** Does segment a→b cross triangle (p, q, r)? Möller–Trumbore, limited to the segment. */
function segHitsTri(a, d, p, q, r) {
  const e1 = v.sub(q, p); const e2 = v.sub(r, p); const h = v.cross(d, e2); const det = v.dot(e1, h);
  if (Math.abs(det) < 1e-9) return false;
  const f = 1 / det; const s = v.sub(a, p); const u = f * v.dot(s, h);
  if (u < 0 || u > 1) return false;
  const qq = v.cross(s, e1); const w = f * v.dot(d, qq);
  if (w < 0 || u + w > 1) return false;
  const t = f * v.dot(e2, qq);
  return t >= 0 && t <= 1;
}
const P3 = (S, i) => [S[i * 3], S[i * 3 + 1], S[i * 3 + 2]];
/** Skin triangles a rod passes through, away from the fists. */
function rodHits(R, S, rod) {
  const lo = [0, 1, 2].map((k) => Math.min(rod.a[k], rod.b[k]) - 1); const hi = [0, 1, 2].map((k) => Math.max(rod.a[k], rod.b[k]) + 1);
  const d = v.sub(rod.b, rod.a); const g1 = R.J.grip1; const g2 = R.J['grip-1'];
  let hits = 0;
  for (let t = 0; t < tri.length; t += 3) {
    const ia = tri[t]; const ib = tri[t + 1]; const ic = tri[t + 2];
    if (isEye[ia] || isEye[ib] || isEye[ic]) continue;
    const p = P3(S, ia); const q = P3(S, ib); const r = P3(S, ic);
    let out = false;
    for (let k = 0; k < 3 && !out; k += 1) out = Math.max(p[k], q[k], r[k]) < lo[k] || Math.min(p[k], q[k], r[k]) > hi[k];
    if (out || !segHitsTri(rod.a, d, p, q, r)) continue;
    if (v.len(v.sub(p, g1)) < nearGrip || v.len(v.sub(p, g2)) < nearGrip) continue;
    hits += 1;
  }
  return hits;
}
/** Skin points inside a pad (box or capsule) and how deep the deepest one is. */
function padDepth(S, pad) {
  let count = 0; let depth = 0;
  if (pad.box) {
    const { c, ax, ay, size } = pad.box;
    const x = v.norm(ax); const z = v.norm(v.cross(x, ay)); const y = v.cross(z, x);
    const h = size.map((q) => q / 2);
    for (let i = 0; i < n; i += 1) {
      const d = v.sub(P3(S, i), c);
      const l = [Math.abs(v.dot(d, x)), Math.abs(v.dot(d, y)), Math.abs(v.dot(d, z))];
      if (l[0] >= h[0] || l[1] >= h[1] || l[2] >= h[2]) continue;
      count += 1; depth = Math.max(depth, Math.min(h[0] - l[0], h[1] - l[1], h[2] - l[2]));
    }
  } else {
    const { a, b, r } = pad.capsule; const ab = v.sub(b, a); const L2 = v.dot(ab, ab);
    for (let i = 0; i < n; i += 1) {
      const p = P3(S, i); const t = Math.max(0, Math.min(1, v.dot(v.sub(p, a), ab) / L2));
      const dist = v.len(v.sub(p, v.add(a, v.mul(ab, t))));
      if (dist < r) { count += 1; depth = Math.max(depth, r - dist); }
    }
  }
  return { count, depth: +depth.toFixed(1) };
}
/** { pads: { key: { count, depth } }, rods: { key: hits } } for pose R. */
export function machineClashes(ex, R, S, ox) {
  const { pads, rods } = machineParts(ex, R, ox);
  const out = { pads: {}, rods: {} };
  for (const p of pads) out.pads[p.key] = padDepth(S, p);
  for (const r of rods) out.rods[r.key] = rodHits(R, S, r);
  return out;
}

/*
 * Bars in the fists. The fist closes around its knuckle line (the hand bone's f axis), so a
 * bar is held when it runs along that line through the grip point; anything else goes
 * through the palm or the back of the hand. The palm and back of the hand are the part of
 * the hand that moves rigidly in the palms-flat morph (only the wrist bends); the fingers
 * and thumb uncurl and are allowed to wrap the bar.
 */
const handPalm = new Uint8Array(n);
{
  const wOn = (i, name) => { let w = 0; for (let k = 0; k < 4; k += 1) if (meta.bones[D.skinIndex[i * 4 + k]] === name) w += D.skinWeight[i * 4 + k] / 255; return w; };
  const polar = (M0) => {
    let M = M0;
    const inv = (A) => {
      const [[p, q, w], [d, e, f], [g, h, k]] = A; const det = p * (e * k - f * h) - q * (d * k - f * g) + w * (d * h - e * g);
      return [[(e * k - f * h) / det, (w * h - q * k) / det, (q * f - w * e) / det], [(f * g - d * k) / det, (p * k - w * g) / det, (w * d - p * f) / det], [(d * h - e * g) / det, (q * g - p * h) / det, (p * e - q * d) / det]];
    };
    for (let it = 0; it < 40; it += 1) { const T = inv(M); M = M.map((row, r) => row.map((x, c) => (x + T[c][r]) / 2)); }
    return M;
  };
  for (const s of [1, -1]) {
    const fr = rest[meta.bones.indexOf(`hand${s}`)];
    const loc = (p) => { const q = v.sub(p, fr.a); return [v.dot(q, fr.u), v.dot(q, fr.f), v.dot(q, fr.l) * s]; };
    const ids = []; const A = []; const B = [];
    for (let i = 0; i < n; i += 1) {
      if (wOn(i, `hand${s}`) < 0.5) continue;
      ids.push(i); A.push(loc(P3(D.position, i))); B.push(loc(v.add(P3(D.position, i), P3(D.flat, i))));
    }
    // Fit the wrist's turn on the back of the hand near the wrist, then keep what follows it.
    const ref = A.map((_, k) => k).filter((k) => A[k][0] < 7 && A[k][2] > -4.5 && Math.abs(A[k][1]) < 5);
    const mean = (X) => [0, 1, 2].map((j) => ref.reduce((a, k) => a + X[k][j], 0) / ref.length);
    const ca = mean(A); const cb = mean(B);
    const M = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
    for (const k of ref) { const a = v.sub(A[k], ca); const b = v.sub(B[k], cb); for (let r = 0; r < 3; r += 1) for (let c = 0; c < 3; c += 1) M[r][c] += b[r] * a[c]; }
    const Rm = polar(M);
    ids.forEach((i, k) => {
      const a = v.sub(A[k], ca); const moved = v.add(cb, Rm.map((row) => row[0] * a[0] + row[1] * a[1] + row[2] * a[2]));
      if (v.len(v.sub(B[k], moved)) < 1) handPalm[i] = s > 0 ? 1 : 2;
    });
  }
}
/** The bars a pose holds, as { s (hand), a, b (ends of the bar line), r }. */
function heldBars(ex, R) {
  const out = [];
  const line = (s, c, ax, r) => out.push({ s, a: v.sub(c, v.mul(ax, 14)), b: v.add(c, v.mul(ax, 14)), r });
  for (const p of ex.props || []) {
    if (p.t === 'barbell' && (p.at === 'hand' || !p.at)) {
      const c = v.lerp(R.J.grip1, R.J['grip-1'], 0.5);
      for (const s of [1, -1]) line(s, [c[0], c[1], R.J[`grip${s}`][2]], [0, 0, 1], 1.25);
    } else if (p.t === 'grip' && !p.kind) {
      const c = v.lerp(R.J.grip1, R.J['grip-1'], 0.5);
      for (const s of [1, -1]) line(s, [c[0], c[1], R.J[`grip${s}`][2]], [0, 0, 1], 1.4);
    } else if (p.t === 'dumbbell' && !p.mid) {
      for (const s of dumbbellHands(ex).filter((x, i, a) => a.indexOf(x) === i)) { const { c, ax } = dumbbellAt(R, s); line(s, c, ax, 1.25); }
    }
  }
  return out;
}
/** Per hand holding a bar: angle (°) between the bar and the knuckle line, the grip point's distance from the bar, and palm points inside it. */
export function gripChecks(ex, R, S) {
  const out = {};
  for (const bar of heldBars(ex, R)) {
    const h = R.bones.find((b) => b.key === 'hand' && b.side === bar.s);
    const ax = v.norm(v.sub(bar.b, bar.a));
    const angle = (Math.acos(Math.min(1, Math.abs(v.dot(ax, h.f)))) * 180) / Math.PI;
    const g = R.J[`grip${bar.s}`]; const dg = v.sub(g, bar.a);
    const off = v.len(v.sub(dg, v.mul(ax, v.dot(dg, ax))));
    let palm = 0;
    for (let i = 0; i < n; i += 1) {
      if (handPalm[i] !== (bar.s > 0 ? 1 : 2)) continue;
      const d = v.sub(P3(S, i), bar.a); const t = v.dot(d, ax);
      if (t < 0 || t > 28) continue;
      if (v.len(v.sub(d, v.mul(ax, t))) < bar.r + 0.2) palm += 1;
    }
    const k = `hand${bar.s}`;
    if (!out[k] || out[k].palm < palm || out[k].angle < angle) out[k] = { angle: +angle.toFixed(1), off: +off.toFixed(1), palm };
  }
  return out;
}

export function centreX(ex) {
  if (ex.view === 'front') return 150;
  const xs = []; for (const t of [0, 0.5, 1]) xs.push(...Object.values(rig(ex, t, 0).J).map((p) => p[0]));
  return (Math.min(...xs) + Math.max(...xs)) / 2;
}

// Arms resting against the ribs while standing is normal skin contact: measure above that.
const STANDING = (() => { const ex = EXERCISE_BY_ID['barbell-curl']; const R = rig(ex, 0, centreX(ex)); return clashes(R, skin(R)); })();
export const BASE = STANDING;

/** Worst body overlap above baseline, deepest equipment cut and floor sink over one rep. */
export function analyse(ex, steps = 10) {
  const ox = centreX(ex);
  const worst = {}; const props = {}; const dumbbells = {}; const pads = {}; const rods = {}; const grips = {}; let floor = { depth: 0, t: 0 };
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps; const R = rig(ex, t, ox); const S = skin(R, ex.hands === 'flat');
    for (const [k, c] of Object.entries(clashes(R, S))) { const x = c - (BASE[k] || 0); if (!worst[k] || worst[k].c < x) worst[k] = { c: x, t }; }
    for (const [k, c] of Object.entries(dumbbellClashes(ex, R, S))) if (!dumbbells[k] || dumbbells[k].c < c) dumbbells[k] = { c, t };
    for (const pc of propClashes(ex, S, ox)) { const k = `${pc.prop}.${pc.seg}`; if (!props[k] || props[k].depth < pc.depth) props[k] = { ...pc, t }; }
    for (const [k, g] of Object.entries(gripChecks(ex, R, S))) {
      const w = grips[k];
      if (!w || g.palm > w.palm || g.angle > w.angle || g.off > w.off) grips[k] = { angle: Math.max(g.angle, w?.angle ?? 0), off: Math.max(g.off, w?.off ?? 0), palm: Math.max(g.palm, w?.palm ?? 0), t };
    }
    const mc = machineClashes(ex, R, S, ox);
    for (const [k, p] of Object.entries(mc.pads)) if (p.count >= 15 && (!pads[k] || pads[k].depth < p.depth)) pads[k] = { ...p, t };
    for (const [k, h] of Object.entries(mc.rods)) if (h && (!rods[k] || rods[k].hits < h)) rods[k] = { hits: h, t };
    if (!ex.noFloor) { const d = floorDepth(S); if (d > floor.depth) floor = { depth: +d.toFixed(1), t }; }
  }
  return { body: worst, props, dumbbells, pads, rods, grips, floor };
}
export { meta };
