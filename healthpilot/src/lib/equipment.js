/**
 * Where the moving gym-machine parts sit for a rigged pose (from rig3d.rig): shared by
 * the 3-D scene, which draws them (components/scene3d.js), and the clash check, which
 * makes sure the body never passes through them (tools/body/clash.mjs). Plain arrays in
 * the rig's world axes, no WebGL.
 *
 *   pad      → { c, ax, ay, size }     a box: centre, its x and y axes, [x, y, z] size
 *   roller   → { a, b, r }             a capsule from a to b
 *   rod      → { a, b, r }             a thin part (cable, rope, handle, lever)
 */
import { FLOOR_Y, rig, v } from './rig3d.js';

export const UP = [0, 1, 0];
const flat = (p) => v.norm([p[0], 0, p[2]]);
const grip = (R, s) => R.J[`grip${s}`];
export const midGrip = (R) => v.lerp(R.J.grip1, R.J['grip-1'], 0.5);
/** Centre of the skull: the head's ellipsoid sits 26 along the neck → head line. */
export const skull = (R) => v.add(R.J.neck, v.mul(v.norm(v.sub(R.J.head, R.J.neck)), 26));

/** Roller pad on the shins (`pad` with `lever` or `hold`): its centre and the knees' midpoint. */
export const ROLLER = { r: 4.6, half: 13 };
export function shinRoller(p, R) {
  const sgn = (p.lever || p.hold) === 'back' ? -1 : 1;
  const k = v.lerp(R.J.knee1, R.J['knee-1'], 0.5); const a = v.lerp(R.J.ankle1, R.J['ankle-1'], 0.5);
  const sh = R.bones.find((b) => b.key === 'sh' && b.side === 1);
  const c = v.add(v.lerp(k, a, p.along ?? 0.8), v.mul(sh.f, sgn * (p.off ?? 10.5)));
  return { k, c, a: v.add(c, [0, 0, -ROLLER.half]), b: v.add(c, [0, 0, ROLLER.half]), r: ROLLER.r };
}

/**
 * The lever that carries a shin roller (`pad` with `lever`: leg extension, leg curls). It
 * pivots beside the knees at the start pose, on the camera's (+Z) side just outside the legs.
 */
export function leverFrame(ex, p, ox) {
  const R0 = rig(ex, 0, ox);
  const zo = Math.max(...['knee1', 'knee-1', 'ankle1', 'ankle-1'].map((k) => R0.J[k][2])) + 13;
  return { k0: shinRoller(p, R0).k, zo };
}
/** Weight plate on a horn sticking out from the lever near its pivot (`plate: true`): the machine's load. */
export const LEVER_PLATE = { r: 8, thick: 3.4, at: 0.4, out: 7 };
export function leverPlate(p, R, fr) {
  const { c } = shinRoller(p, R);
  const a = [fr.k0[0], fr.k0[1], fr.zo]; const d = v.sub([c[0], c[1], fr.zo], a);
  const m = v.add(a, v.mul(d, LEVER_PLATE.at));
  const ax = v.norm(d);
  return {
    plate: { c: v.add(m, [0, 0, LEVER_PLATE.out]), ax, ay: [-ax[1], ax[0], 0], size: [2 * LEVER_PLATE.r, 2 * LEVER_PLATE.r, LEVER_PLATE.thick] },
    horn: { a: v.add(m, [0, 0, 1.5]), b: v.add(m, [0, 0, LEVER_PLATE.out + 4]), r: 1.5 },
  };
}
/** X of the bench leg (a thin upright `line`) nearest x, where it meets the floor; null if none. */
export function nearestLeg(ex, x, ox) {
  const legs = (ex.props || []).filter((q) => q.t === 'line' && !q.kind && q.w <= 6 && !q.z).map((q) => (q.pts[0][1] > q.pts[1][1] ? q.pts[0] : q.pts[1])[0] - ox);
  return legs.length ? legs.reduce((a, b) => (Math.abs(a - x) < Math.abs(b - x) ? a : b)) : null;
}

/** Pec deck: the swing arms turn about upright axes above the shoulders, hung from a beam at `top`. */
export function pecDeckFrame(ex, ox) {
  const R0 = rig(ex, 0, ox); const R1 = rig(ex, 1, ox);
  let top = 0; for (const R of [R0, R1]) top = Math.max(top, R.J.grip1[1] + 12, R.J.head[1] + 24);
  const piv = {}; for (const s of [1, -1]) piv[s] = [R0.J[`shoulder${s}`][0], top, R0.J[`shoulder${s}`][2]];
  return { top, piv, bx: R0.J.hip[0] - 22 };
}
/** Pec deck arm pad for side s, pressed against the forearm on the side it swings toward. */
export function pecPad(R, s, frame) {
  const e = R.J[`elbow${s}`]; const h = R.J[`hand${s}`];
  const u = v.norm(v.sub(h, e)); const m = v.lerp(e, h, 0.5);
  const radial = flat(v.sub(m, frame.piv[s])); const tan = v.mul(v.norm(v.cross(UP, radial)), s);
  const c = v.add(m, v.mul(tan, 8.4));
  const hang = v.add(v.add(c, v.mul(u, 17)), v.mul(radial, 4));
  const over = [hang[0], frame.top, hang[2]];
  return { pad: { c, ax: tan, ay: u, size: [5, 36, 11] }, arm: { a: frame.piv[s], b: over, r: 1.9 }, drop: { a: over, b: hang, r: 1.6 } };
}

/** Hack squat sled: back pad, shoulder pads and the handles in the fists. */
export function hackSled(p, R) {
  const ch = R.bones.find((b) => b.key === 'torso');
  const back = p.back ?? 16.5;
  const out = { back: { c: v.add(v.lerp(R.J.hip, R.J.neck, 0.52), v.mul(ch.f, -back)), ax: ch.f, ay: ch.u, size: [6, 64, 32] }, sides: [] };
  for (const s of [1, -1]) {
    const S = R.J[`shoulder${s}`];
    const top = v.add(v.add(S, v.mul(ch.u, p.over ?? 11)), v.mul(ch.f, -1));
    const plate = v.add(v.add(S, v.mul(ch.f, -back + 4)), [0, 0, s * 9]);
    const g = grip(R, s); const ax = v.norm(R.axes[`grip${s}`]);
    const ends = [v.sub(g, v.mul(ax, 7)), v.add(g, v.mul(ax, 7))];
    const tip = Math.abs(ends[1][2]) > Math.abs(ends[0][2]) ? ends[1] : ends[0];
    out.sides.push({
      s, pad: { c: top, ax: ch.f, ay: ch.u, size: [20, 7, 10] }, plate: { a: plate, b: top },
      handle: { a: ends[0], b: ends[1], r: 1.5 }, stem: { a: tip, b: v.add(top, [0, 0, s * 6]), r: 1.6 },
    });
  }
  return out;
}

/** Chest press: pivots above and behind the shoulders, carried by posts behind the seat back. */
export function pressFrame(ex, ox) {
  const R0 = rig(ex, 0, ox);
  const back = ex.props.find((q) => q.t === 'line' && q.pts[1][1] < q.pts[0][1] - 30);
  const bx = (back ? Math.min(back.pts[0][0], back.pts[1][0]) : R0.J.hip[0] + ox - 25) - ox - 6;
  return { bx, py: R0.J.head[1] + 30, pz: 44 };
}
/**
 * One press arm: the handle through the fist, a short arm straight out to the side, and the
 * lever up to its pivot. The side arm keeps the lever off the back of the hand when the
 * forearms angle in mid-press (elbows out) and the handle turns with the fist.
 */
export function pressArm(R, s, fr) {
  const ax = v.norm(R.axes[`grip${s}`]); const c = grip(R, s);
  const a = v.add(c, v.mul(ax, 7)); const b = v.sub(c, v.mul(ax, 7));
  const outer = Math.abs(a[2]) > Math.abs(b[2]) ? a : b; const inner = outer === a ? b : a;
  const end = v.add(outer, v.mul(v.norm(v.sub(outer, inner)), 2));
  const knee = v.add(end, [0, 0, Math.sign(end[2]) * 6]);
  return { handle: { a: inner, b: outer, r: 1.5 }, cap: { a: outer, b: end, r: 2.4 }, side: { a: end, b: knee, r: 2.2 }, lever: { a: knee, b: [fr.bx + 6, fr.py, s * fr.pz], r: 2.2 } };
}

/** Where a cable leaves its pulley (world). */
export function pulleyAt(ex, p, ox) {
  return ex.view === 'front' ? [0, FLOOR_Y - p.from[1], p.from[0] - 150] : [p.from[0] - ox, FLOOR_Y - p.from[1], p.z || 0];
}
/**
 * The cable from the pulley to what it pulls: the near fist, both fists' midpoint (a bar),
 * or, with `rope`, a knot in front of the face whose two tails run to the fists.
 */
export function cablePath(ex, p, R, from) {
  let to = ex.view === 'front' ? R.J[p.to === 'handL' ? 'grip-1' : 'grip1'] : p.one ? R.J.grip1 : midGrip(R);
  if (!p.rope) return { wire: { a: from, b: to, r: 0.55 }, tails: [] };
  const d = v.norm(v.sub(from, to)); const hc = skull(R);
  let k = typeof p.rope === 'number' ? p.rope : 9;
  while (k < 60 && v.len(v.sub(v.add(to, v.mul(d, k)), hc)) < 19) k += 1;
  to = v.add(to, v.mul(d, k));
  return { wire: { a: from, b: to, r: 0.55 }, knot: to, tails: [1, -1].map((s) => ({ a: to, b: grip(R, s), r: 1.15 })) };
}

/** A straight bar between the fists (`grip` prop): along Z through their midpoint, `extra` past each fist's grip point. */
export function gripBar(R, extra = 7) {
  const c = midGrip(R); const half = Math.abs(R.J.grip1[2] - R.J['grip-1'][2]) / 2 + extra;
  return { a: [c[0], c[1], -half], b: [c[0], c[1], half], r: 1.4 };
}

/**
 * A handle bar on a post (`grip` with `mount: 'post'`: lying leg curl). The bar in the
 * fists stands on an upright from the floor, and a floor rail ties the upright to the
 * nearest bench leg so the handles read as part of the machine.
 */
export const POST_BAR = 11; // the post-mounted bar runs on past the fists to rubber end caps
export function gripPost(ex, R, ox) {
  const c = midGrip(R);
  const leg = nearestLeg(ex, c[0], ox);
  return {
    post: { a: [c[0], 0, 0], b: [c[0], c[1], 0], r: 2.2 },
    hub: { a: [c[0], c[1], -3.2], b: [c[0], c[1], 3.2], r: 2.8 },
    rail: leg == null ? null : { a: [c[0], 1.6, 0], b: [leg, 1.6, 0], r: 1.8 },
  };
}

/**
 * Everything solid on the machines for pose R, for the clash check: `pads` the body
 * may touch but not sink into, `rods` that must not pass through the skin (except where
 * the fists hold them).
 */
export function machineParts(ex, R, ox) {
  const pads = []; const rods = [];
  for (const p of ex.props || []) {
    if (p.t === 'pad' && (p.lever || p.hold)) { const r = shinRoller(p, R); pads.push({ key: 'roller', capsule: r }); }
    if (p.t === 'pad' && p.lever && p.plate) pads.push({ key: 'leverplate', box: leverPlate(p, R, leverFrame(ex, p, ox)).plate });
    if (p.t === 'pecdeck') {
      const fr = pecDeckFrame(ex, ox);
      for (const s of [1, -1]) { const q = pecPad(R, s, fr); pads.push({ key: `pecpad${s}`, box: q.pad }); rods.push({ key: `pecarm${s}`, ...q.arm }, { key: `pecdrop${s}`, ...q.drop }); }
    }
    if (p.t === 'hacksled') {
      const h = hackSled(p, R);
      pads.push({ key: 'sledback', box: h.back });
      for (const q of h.sides) { pads.push({ key: `shoulderpad${q.s}`, box: q.pad }); rods.push({ key: `stem${q.s}`, ...q.stem }); }
    }
    if (p.t === 'grip' && p.kind === 'press') {
      const fr = pressFrame(ex, ox);
      for (const s of [1, -1]) { const q = pressArm(R, s, fr); rods.push({ key: `lever${s}`, ...q.lever }, { key: `leverside${s}`, ...q.side }); }
    }
    if (p.t === 'grip' && !p.kind) rods.push({ key: 'bar', ...gripBar(R, p.mount ? POST_BAR : undefined) });
    if (p.t === 'grip' && !p.kind && p.mount === 'post') rods.push({ key: 'post', ...gripPost(ex, R, ox).post });
    if (p.t === 'cable') {
      const c = cablePath(ex, p, R, pulleyAt(ex, p, ox));
      rods.push({ key: 'cable', ...c.wire }, ...c.tails.map((t, i) => ({ key: `rope${i ? -1 : 1}`, ...t })));
    }
  }
  return { pads, rods };
}
