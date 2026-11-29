/**
 * Lifts the 2-D exercise poses into a 3-D muscled body.
 *
 * World axes: X = the way the athlete faces, Y = up (floor at 0), Z = the
 * athlete's right. Side-view poses (most exercises) put both arms and legs in
 * the X-Y plane at ±Z; front-view poses (lateral raise, cable fly) map the 2-D
 * x axis onto Z instead. The result is plain arrays so it can be unit-tested
 * without WebGL.
 */
import { blendPose, frontJoints, LEN, motionPlan, motionPose, solvePose, WAIST } from './pose.js';

export const FLOOR_Y = 241;
/*
 * The hand. The body's fist closes around its front axis: the knuckle line runs along
 * the hand bone's f, the palm faces -l (right hand; mirrored on the left). So whatever
 * the fist holds runs along the hand's f, through the channel the curled fingers make
 * (lib/hands.js opens it to fit a bar). GRIP is the centre of that channel relative to
 * the wrist in the hand's frame: [along the hand, along the knuckle line, palm side · s].
 */
export const GRIP = [11, 1, -5.3];
/*
 * Dumbbell shape, in the units of the grip axis (the knuckle line). The fist spans about
 * -6.3..+5.7 along it from the grip point (index finger positive), so the handle is
 * centred on the grip and its plates start 8.8 out, a finger's gap beyond the fist.
 */
export const DUMBBELL = { shift: 0, inner: 8.8, plateR: 6.2, plates: [2.6, 2.6], cap: 1.6 };
/** Outer reach of the dumbbell from its centre along the handle. */
export const DUMBBELL_HALF = DUMBBELL.inner + DUMBBELL.plates[0] + DUMBBELL.plates[1] + DUMBBELL.cap;
/** Does the exercise hold a bar that keeps its line across the body (barbell, cable bar)? */
const holdsLevelBar = (ex) => (ex.props || []).some((pr) => (pr.t === 'barbell' && pr.at !== 'hip' && pr.at !== 'neck') || (pr.t === 'grip' && !pr.kind));
const holdsLevelDb = (ex) => ex.view !== 'front' && (ex.props || []).some((pr) => pr.t === 'dumbbell' && !pr.mid);
/**
 * The hand's frame for forearm frame `fa` ({u, f, l}, before any turn) on side s: turned
 * on the forearm by `palm`, then, when it holds a bar that keeps its line (a barbell or
 * cable bar, a dumbbell held level), bent at the wrist so the knuckle line lies along the
 * bar instead of across it. Only knuckle lines already within 60° of the bar are bent, so
 * a wrong palm setting still shows (and fails the clash test).
 */
function handFrame(ex, fa, s, palm) {
  const turn = (palm ?? 0) * s;
  let f = turn ? rotateAbout(fa.f, fa.u, turn) : fa.f;
  let { u } = fa;
  if ((holdsLevelBar(ex) && Math.abs(f[2]) > 0.5) || (holdsLevelDb(ex) && Math.abs(f[2]) > 0.7)) {
    f = [0, 0, Math.sign(f[2])];
    u = v.norm(v.sub(u, v.mul(f, v.dot(u, f))));
  } else {
    f = v.norm(v.sub(f, v.mul(u, v.dot(f, u))));
  }
  return { u, f, l: v.norm(v.cross(u, f)) };
}
/** The grip point (centre of the fist's channel) for a hand at wrist `w` with frame `h`. */
const gripPoint = (w, h, s) => v.add(v.add(v.add(w, v.mul(h.u, GRIP[0])), v.mul(h.f, GRIP[1])), v.mul(h.l, GRIP[2] * s));

/** Centre and handle axis of the dumbbell in hand `s` (1 = right, -1 = left). */
export function dumbbellAt(R, s) {
  // The hand already keeps a handle across the body level (handFrame), so the handle
  // runs along the knuckle line.
  const ax = v.norm(R.axes[`grip${s}`]);
  return { c: v.add(R.J[`grip${s}`], v.mul(ax, DUMBBELL.shift)), ax };
}
// Half-widths measured from the BodyParts3D skeleton (same scale as pose.js LEN).
const Z_SHOULDER = 22;
const Z_HIP = 9;
const Z_KNEE = 10;
const Z_ANKLE = 9;
const DB_OUT = 8; // extra hand half-width for a dumbbell hanging beside the thigh

/* tiny vector helpers on [x, y, z] */
export const v = {
  add: (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]],
  sub: (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
  mul: (a, s) => [a[0] * s, a[1] * s, a[2] * s],
  dot: (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
  cross: (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
  len: (a) => Math.hypot(a[0], a[1], a[2]),
  norm: (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; },
  lerp: (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t],
};

const unit2 = (a, b) => { const dx = b[0] - a[0]; const dy = b[1] - a[1]; const l = Math.hypot(dx, dy) || 1; return [dx / l, dy / l]; };
const dot2 = (a, b) => a[0] * b[0] + a[1] * b[1];

/** Where a bar resting on the upper back sits, given the chest frame. */
export function backBarPoint(J, chest) {
  return v.add(v.add(J.neck, v.mul(chest.f, -9)), v.mul(chest.u, 3));
}
/** Where a bar racked on the front of the shoulders sits (front squat): on the front delts, in front of the throat. */
export function frontBarPoint(J, chest) {
  return v.add(v.add(J.neck, v.mul(chest.f, 12)), v.mul(chest.u, -1));
}

/** Orthonormal frame for a bone: u along it, f its "front" (chest / quad side), l = u × f. */
function frame(a, b, fHint) {
  const u = v.norm(v.sub(b, a));
  let f = v.sub(fHint, v.mul(u, v.dot(fHint, u)));
  if (v.len(f) < 1e-6) f = Math.abs(u[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  f = v.norm(f);
  return { u, f, l: v.norm(v.cross(u, f)) };
}

/** 2-D front normal of a segment (same rule as the flat figure). */
function front2d(seg, a, b, prone) {
  const dx = b[0] - a[0]; const dy = b[1] - a[1]; const l = Math.hypot(dx, dy) || 1;
  const n = seg === 'torso' ? [-dy / l, dx / l] : [dy / l, -dx / l];
  const out = [n[0], -n[1], 0]; // 2-D y points down; world Y points up
  return prone ? v.mul(out, -1) : out;
}

/**
 * Joint positions and bone frames for exercise `ex` at blend `t` (0 = pose A, 1 = pose B).
 * `ox` re-centres the athlete on the X axis.
 */
// Sternoclavicular joint (the shoulder girdle's pivot) relative to the centre of
// the shoulder line: forward, up and sideways, measured from the BodyParts3D clavicles.
const SC_OFFSET = [6.7, 0.8, 1.5];
// Scapulohumeral rhythm, simplified: past 30° of arm elevation the collarbone and
// shoulder blade turn upward by ~0.18° per degree, up to 22°.
const girdleAngle = (armElevation) => Math.max(0, Math.min(22, (armElevation - 30) * 0.18));
// How far a bone of length `len` must point toward the viewer when its 2-D projection runs a → b.
const depth = (a, b, len) => Math.sqrt(Math.max(0, len * len - (a[0] - b[0]) ** 2 - (a[1] - b[1]) ** 2));


/*
 * Keeping a hand-held bar outside the body. Blending key poses can carry the bar
 * through the thighs (arms hanging for a curl or at a deadlift lockout), the belly
 * (end of a row) or the face (overhead press). Real bars slide over the body instead.
 * The body is approximated by volumes measured from the 3-D athlete: an elliptic
 * trunk, elliptic thighs and the head; when the bar's middle sits inside one, both
 * hands move out through its front by the depth (+ the bar's radius) and the elbows
 * re-bend to reach them.
 */
// Trunk along hip → neck, per eighth: [front, back, half-width] from the bone line.
const TRUNK = [[13.5, 10.1, 18.2], [14, 9.5, 18.7], [13.6, 7.2, 17.9], [13.4, 10.1, 17.2], [14.4, 12.7, 19.9], [16, 13.4, 19.9], [16.6, 14.2, 20], [15.4, 14.5, 19.8]];
// Thigh along hip → knee: [front, back, half-width] at the top and at the knee.
const THIGH = [[14.3, 7.3, 9.5], [8.8, 7.9, 7]];
const BAR_R = 1.6;
const lerpRow = (rows, u) => {
  const x = Math.max(0, Math.min(rows.length - 1, u * rows.length - 0.5));
  const i = Math.min(rows.length - 2, Math.floor(x)); const f = x - i;
  return rows[i].map((a, k) => a + (rows[i + 1][k] - a) * f);
};
/** How far point q must move along the volume's front to leave it (0 if outside). */
function exitDepth(q, a, b, f, rowAt) {
  const L = v.len(v.sub(b, a)); const u = v.norm(v.sub(b, a));
  const d = v.sub(q, a); const t = v.dot(d, u) / L;
  if (t < 0 || t > 1) return 0;
  const l = v.norm(v.cross(u, f));
  const fo = v.dot(d, f); const lo = v.dot(d, l);
  const [fr, bk, w] = rowAt(t);
  if (Math.abs(lo) >= w + BAR_R) return 0;
  const k = Math.sqrt(Math.max(0, 1 - (lo / (w + BAR_R)) ** 2));
  if (fo > (fr + BAR_R) * k || fo < -(bk + BAR_R) * k) return 0;
  return (fr + BAR_R) * k - fo;
}
/** Two-bone reach in 3-D: elbow for shoulder S and wrist W, bending toward the old elbow E. */
function elbowFor(S, W, E, l1, l2) {
  const sw = v.sub(W, S); const d = Math.min(l1 + l2 - 1e-3, Math.max(1e-3, v.len(sw))); const dn = v.norm(sw);
  const a = (l1 * l1 - l2 * l2 + d * d) / (2 * d); const h = Math.sqrt(Math.max(0, l1 * l1 - a * a));
  let pole = v.sub(v.sub(E, S), v.mul(dn, v.dot(v.sub(E, S), dn)));
  if (v.len(pole) < 1e-6) pole = [0, -1, 0];
  return v.add(v.add(S, v.mul(dn, a)), v.mul(v.norm(pole), h));
}
function clearBar(ex, J, upperF, hint, palm) {
  if (!ex.props?.some((p) => p.t === 'barbell' && p.at === 'hand') || ex.A.anchor === 'hand') return;
  const trunkF = frame(J.hip, J.neck, upperF).f;
  const vols = [(q) => [exitDepth(q, J.hip, J.neck, trunkF, (t) => lerpRow(TRUNK, t)), trunkF]];
  // A bar caught by the legs passes in front of them, the way the feet point (not up
  // the thigh, which would throw it upward at the start of a deadlift).
  const toes = v.sub(v.lerp(J.toe1, J['toe-1'], 0.5), v.lerp(J.ankle1, J['ankle-1'], 0.5));
  const ahead = v.norm([toes[0], 0, toes[2]]);
  const limb = (a, b, f, rowAt) => (q) => {
    const dep = exitDepth(q, a, b, f, rowAt);
    if (!dep) return [0, ahead];
    const k = v.dot(ahead, f);
    return k > 0.25 ? [dep / k, ahead] : [dep, f];
  };
  for (const s of [1, -1]) {
    const tf = frame(J[`hip${s}`], J[`knee${s}`], hint[`th${s}`] || trunkF).f;
    vols.push(limb(J[`hip${s}`], J[`knee${s}`], tf, (t) => THIGH[0].map((a, k) => a + (THIGH[1][k] - a) * t)));
    // Shins (knee → ankle), round, with the knee cap at the top.
    const sf = frame(J[`knee${s}`], J[`ankle${s}`], hint[`sh${s}`] || trunkF).f;
    vols.push(limb(v.add(J[`knee${s}`], v.mul(v.norm(v.sub(J[`knee${s}`], J[`ankle${s}`])), 4)), J[`ankle${s}`], sf, (t) => [7 - 2.5 * t, 6 - 2 * t, 6.5 - 2 * t]));
  }
  // Neck, and the head as a ball with the face a little further forward.
  const hu = v.norm(v.sub(J.head, J.neck));
  const hf = v.norm(v.sub(trunkF, v.mul(hu, v.dot(trunkF, hu))));
  // Out of a ball through its front (the way the face points): the bar passes in front of the face.
  const ball = (c, r) => (q) => {
    const d = v.sub(q, c); const R2 = (r + BAR_R) ** 2; const dd = v.dot(d, d);
    if (dd >= R2) return [0, hf];
    const b = v.dot(d, hf);
    return [-b + Math.sqrt(b * b - (dd - R2)) + 0.2, hf];
  };
  vols.push(ball(v.lerp(J.neck, J.head, 0.15), 7));
  // The head itself, measured from the 3-D athlete: an ellipsoid centred 27 above the
  // neck joint, 14.8 front–back, 15.2 tall, 11 wide.
  const hc = v.add(J.neck, v.mul(hu, 27)); const hl = v.norm(v.cross(hu, hf));
  vols.push((q) => {
    const d = v.sub(q, hc);
    const a = 1 - (v.dot(d, hu) / (15.2 + BAR_R)) ** 2 - (v.dot(d, hl) / (11 + BAR_R)) ** 2;
    if (a <= 0) return [0, hf];
    const need = (14.8 + BAR_R) * Math.sqrt(a) - v.dot(d, hf);
    return [Math.abs(v.dot(d, hf)) < (14.8 + BAR_R) * Math.sqrt(a) ? need + 0.2 : 0, hf];
  });
  // The bar runs between the fists' grip points.
  const grip = (k) => gripPoint(J[`hand${k}`], handFrame(ex, frame(J[`elbow${k}`], J[`hand${k}`], hint[`fa${k}`]), k, palm), k);
  for (let pass = 0; pass < 8; pass += 1) {
    const g1 = grip(1); const g2 = grip(-1);
    let worst = 0; let dirW = null;
    for (let i = 0; i <= 12; i += 1) {
      const q = v.lerp(g1, g2, 0.15 + 0.7 * (i / 12));
      for (const vol of vols) { const [dep, dir] = vol(q); if (dep > worst) { worst = dep; dirW = dir; } }
    }
    if (worst < 0.05) break;
    const push = v.mul(dirW, worst + 0.15);
    for (const s of [1, -1]) {
      const S = J[`shoulder${s}`];
      // A straight arm can't lengthen: the hand swings forward on its arc (rising a little).
      let W = v.add(J[`hand${s}`], push);
      const reachMax = LEN.upperArm + LEN.forearm - 0.05;
      if (v.len(v.sub(W, S)) > reachMax) W = v.add(S, v.mul(v.norm(v.sub(W, S)), reachMax));
      J[`elbow${s}`] = elbowFor(S, W, J[`elbow${s}`], LEN.upperArm, LEN.forearm);
      J[`hand${s}`] = v.add(J[`elbow${s}`], v.mul(v.norm(v.sub(W, J[`elbow${s}`])), LEN.forearm));
    }
  }
}


/**
 * Balance lifts aim the load along the line between where it really sits at the two key
 * poses in 3-D — after the bar has been kept outside the body — so the trunk leans to
 * carry it in front of the knees rather than through them.
 */
function balanceLine(ex) {
  const plan = motionPlan(ex);
  if (plan.mode !== 'balance' || plan.line3d) return;
  plan.line3d = true;
  const load = (R) => {
    const bar = ex.props?.find((pr) => pr.t === 'barbell');
    if (bar?.at === 'back') return backBarPoint(R.J, R.bones.find((b) => b.key === 'chest'));
    if (bar?.at === 'front') return frontBarPoint(R.J, R.bones.find((b) => b.key === 'chest'));
    return v.lerp(R.J.grip1, R.J['grip-1'], 0.5);
  };
  const to2d = (q) => [q[0], FLOOR_Y - q[1]];
  plan.a = to2d(load(rig(ex, 0, 0))); plan.b = to2d(load(rig(ex, 1, 0)));
}

const REACH = new WeakMap();
/** Hand and elbow positions at pose A and pose B (centred at ox = 0), for straight-line reaching. */
function reachEnds(ex) {
  if (!REACH.has(ex)) {
    const A = rig(ex, 0, 0).J; const B = rig(ex, 1, 0).J;
    REACH.set(ex, [A, B].map((J) => ({ hand: { 1: J.hand1, '-1': J['hand-1'] }, elbow: { 1: J.elbow1, '-1': J['elbow-1'] }, grip: { 1: J.grip1, '-1': J['grip-1'] } })));
  }
  return REACH.get(ex);
}

/** Rotate vector p about unit axis k by `deg` degrees (Rodrigues). */
function rotateAbout(p, k, deg) {
  const a = (deg * Math.PI) / 180; const c = Math.cos(a); const sn = Math.sin(a);
  return v.add(v.add(v.mul(p, c), v.mul(v.cross(k, p), sn)), v.mul(k, v.dot(k, p) * (1 - c)));
}

/**
 * Joint positions and bone frames for exercise `ex` at blend `t` (0 = pose A, 1 = pose B).
 * `ox` re-centres the athlete on the X axis.
 */
export function rig(ex, t, ox = 150) {
  if (t > 0 && t < 1) balanceLine(ex);
  const p = motionPose(ex, t);
  const W = (pt, z) => [pt[0] - ox, FLOOR_Y - pt[1], z];
  const J = {};
  const dbPair = ex.view !== 'front' && (ex.props || []).some((pr) => pr.t === 'dumbbell' && !pr.one && !pr.mid);
  const hint = {}; // front direction per limb bone, e.g. hint['ua1']
  const zs = ex.prone ? -1 : 1; // which way the athlete's right side lies along Z
  let lowerF; let upperF;

  if (ex.view === 'front') {
    const j = frontJoints(p);
    const reach = p.reach ?? 0;
    const F = (pt, x = 0) => [x, FLOOR_Y - pt[1], pt[0] - j.cx];
    J.hip = F(j.hip); J.neck = F(j.neck); J.head = F(j.head);
    J.waist = v.lerp(J.hip, J.neck, WAIST);
    const knee = p.seated ? LEN.thigh : 0;
    for (const [s, k] of [[1, 'R'], [-1, 'L']]) {
      // `arc`: whatever length the 2-D drawing loses is depth toward the viewer (pec deck, Arnold press).
      const ez = p.arc ? depth(j[`sh${k}`], j[`elbow${k}`], LEN.upperArm) : 0;
      const hz = p.arc ? ez + depth(j[`elbow${k}`], j[`hand${k}`], LEN.forearm) : 0;
      J[`shoulder${s}`] = F(j[`sh${k}`]);
      J[`elbow${s}`] = F(j[`elbow${k}`], reach * 0.6 + ez);
      J[`hand${s}`] = F(j[`hand${k}`], reach + hz);
      J[`hip${s}`] = F(j[`hip${k}`]);
      J[`knee${s}`] = F(j[`knee${k}`], knee);
      J[`ankle${s}`] = F(j[`ankle${k}`], knee);
      J[`toe${s}`] = v.add(F(j[`ankle${k}`], knee), [13, -3, 0]);
      for (const b of ['ua', 'fa', 'th', 'sh']) hint[`${b}${s}`] = [1, 0, 0];
      if (p.seated) hint[`th${s}`] = [0, 1, 0];
    }
    lowerF = [1, 0, 0]; upperF = [1, 0, 0];
  } else {
    const j = solvePose(p);
    J.hip = W(j.hip, 0); J.waist = W(j.waist, 0); J.neck = W(j.neck, 0); J.head = W(j.head, 0);
    lowerF = front2d('torso', j.hip, j.waist, ex.prone);
    upperF = front2d('torso', j.waist, j.neck, ex.prone);
    // +1 = the athlete's right side (nearest the default camera), -1 = left. Lying face
    // down the body is turned over, so its right side is at -Z: limbs go on that side,
    // or the trunk would be the mirror image of its limbs and tear at the shoulders and hips.
    const wide = p.wide ?? 1; // sumo / goblet stance: knees and feet further apart
    for (const [s0, src] of [[1, j], [-1, j.far]]) {
      const s = s0 * zs;
      // Arms hang slightly out from the ribs (the elbow's carrying angle), and the
      // knees track out over the toes as the hip bends — both keep limbs off the trunk.
      const hipFlex = (Math.acos(Math.max(-1, Math.min(1, dot2(unit2(j.hip, src.knee), unit2(j.waist, j.hip))))) * 180) / Math.PI;
      const kneesOut = Math.max(0, Math.min(1, (hipFlex - 40) / 60)) * 9;
      J[`shoulder${s0}`] = W(j.neck, s * Z_SHOULDER);
      // `grip` overrides the hand half-width (sumo deadlift: hands inside the knees).
      // `ez` sets the elbow's half-width (pose.js shortens the 2-D arm to match).
      J[`elbow${s0}`] = W(src.elbow, s * (p.ez ?? (((s0 < 0 ? p.grip2 : null) ?? p.grip) ? (Z_SHOULDER + ((s0 < 0 ? p.grip2 : null) ?? p.grip)) / 2 : Z_SHOULDER + 4)));
      J[`hand${s0}`] = W(src.hand, s * ((s0 < 0 ? p.grip2 : null) ?? p.grip ?? Z_SHOULDER + 7));
      // A dumbbell hanging beside the leg: carry it a little out so the inner plate
      // clears the thigh instead of sinking into it (fades in below hip height).
      if (dbPair && ((s0 < 0 ? p.grip2 : null) ?? p.grip) == null) {
        const low = Math.max(0, Math.min(1, (J.hip[1] + 30 - J[`hand${s0}`][1]) / 30));
        J[`hand${s0}`][2] += s * DB_OUT * low;
      }
      J[`hip${s0}`] = W(j.hip, s * Z_HIP);
      J[`knee${s0}`] = W(src.knee, s * (Z_KNEE * wide + kneesOut));
      J[`ankle${s0}`] = W(src.ankle, s * Z_ANKLE * wide * (wide > 1 ? 1.15 : 1));
      // Wider stances turn the toes out more (≈13° at 1.4, ≈17° at 1.8, ≈30° for sumo).
      J[`toe${s0}`] = W(src.toe, s * Z_ANKLE * wide * (wide > 1 ? 1.45 : 1));
      hint[`ua${s0}`] = front2d('ua', j.neck, src.elbow, ex.prone);
      hint[`fa${s0}`] = front2d('fa', src.elbow, src.hand, ex.prone);
      hint[`th${s0}`] = front2d('th', j.hip, src.knee, ex.prone);
      hint[`sh${s0}`] = front2d('sh', src.knee, src.ankle, ex.prone);
    }
  }

  // Shoulder girdle: the collarbone pivots at the sternum and lifts the shoulder as the arm rises.
  const chest = frame(J.waist, J.neck, upperF);
  // Back on a bench or a seat pad (bench, incline, machine press): the blades stay set
  // against it rather than sliding through it.
  const onPad = (ex.props || []).some((pr) => pr.t === 'line');
  const backOnPad = onPad && (chest.f[1] > 0.3 || ex.focus[0].startsWith('chest'));
  // Only arms that move freely through the rep: not hands planted on the floor or a bar,
  // not upper arms resting on a pad (preacher curl) or on the knees.
  const armsFree = !(ex.hands === 'flat' || ex.A.anchor === 'hand' || (ex.props || []).some((pr) => pr.kind === 'bar' || pr.kind === 'dipbars'))
    && Math.abs(blendPose(ex.A, ex.B, 1).ua - ex.A.ua) > 20;
  const delta = {};
  for (const s of [1, -1]) {
    const sc = v.add(v.add(v.add(J.neck, v.mul(chest.f, SC_OFFSET[0])), v.mul(chest.u, SC_OFFSET[1])), [0, 0, s * zs * SC_OFFSET[2]]);
    const sh0 = J[`shoulder${s}`];
    const arm = v.norm(v.sub(J[`elbow${s}`], sh0));
    const elevation = (Math.acos(Math.max(-1, Math.min(1, -v.dot(arm, chest.u)))) * 180) / Math.PI;
    let sh1 = v.add(sc, rotateAbout(v.sub(sh0, sc), chest.f, -s * (girdleAngle(elevation) + (p.shrug ?? 0))));
    // The shoulder blade also slides round the ribs: forward as the arm reaches forward
    // (the reach of a row or cable press), back and together as the elbow goes behind the
    // body (the end of a row).
    const reachF = v.dot(arm, chest.f);
    const prot = backOnPad || !armsFree ? 0 : reachF > 0 ? 13 * Math.min(1, reachF / 0.8) : -18 * Math.min(1, -reachF / 0.6);
    sh1 = v.add(sc, rotateAbout(v.sub(sh1, sc), chest.u, s * prot));
    J[`sc${s}`] = sc;
    delta[s] = v.sub(sh1, sh0);
  }
  // Bar across the upper back (squat, good morning): the hands reach back to it.
  const backBar = ex.props?.find((pr) => pr.t === 'barbell' && pr.at === 'back');
  if (backBar && ex.view !== 'front') {
    const c = frame(J.waist, J.neck, upperF);
    const bar = backBarPoint(J, c);
    const L1 = LEN.upperArm; const L2 = LEN.forearm + GRIP[0];
    for (const s of [1, -1]) {
      const S = J[`shoulder${s}`];
      const dx = bar[0] - S[0]; const dy = bar[1] - S[1];
      const d = Math.min(L1 + L2 - 0.01, Math.max(Math.abs(L1 - L2) + 0.01, Math.hypot(dx, dy)));
      const base = Math.atan2(dy, dx);
      const k = Math.acos((L1 * L1 + d * d - L2 * L2) / (2 * L1 * d));
      // Of the two elbow solutions take the lower one (elbows point down and back).
      const e1 = [S[0] + L1 * Math.cos(base + k), S[1] + L1 * Math.sin(base + k)];
      const e2 = [S[0] + L1 * Math.cos(base - k), S[1] + L1 * Math.sin(base - k)];
      const e = e1[1] < e2[1] ? e1 : e2;
      const fd = v.norm([bar[0] - e[0], bar[1] - e[1], 0]);
      J[`elbow${s}`] = [e[0], e[1], s * (Z_SHOULDER + 5)];
      J[`hand${s}`] = [e[0] + fd[0] * LEN.forearm, e[1] + fd[1] * LEN.forearm, s * (Z_SHOULDER + 9)];
      hint[`ua${s}`] = v.norm(v.cross([0, 0, 1], v.sub(J[`elbow${s}`], S)));
      hint[`fa${s}`] = v.norm(v.cross([0, 0, 1], v.sub(J[`hand${s}`], J[`elbow${s}`])));
    }
  }

  if (p.anchor === 'hand' && ex.view !== 'front') {
    // Hands stay on the bar: the body hangs lower instead of the hands rising.
    const m = v.mul(v.add(delta[1], delta[-1]), 0.5);
    for (const k of Object.keys(J)) if (!/^(elbow|hand)/.test(k)) J[k] = v.sub(J[k], m);
    for (const s of [1, -1]) J[`shoulder${s}`] = v.add(J[`shoulder${s}`], delta[s]);
  } else {
    for (const s of [1, -1]) for (const k of ['shoulder', 'elbow', 'hand']) J[`${k}${s}`] = v.add(J[`${k}${s}`], delta[s]);
  }

  // Presses, rows, pulldowns: the hands travel in a straight line between the key poses
  // and the elbows bend (and flare) in 3-D to follow them, bending the way the blend does.
  // `elbows: 'out'` (seated chest press): the side-view blend would swing the upper arm down
  // past the ribs mid-rep, so instead the elbows bend toward where they sit between the two
  // key poses in 3-D: they travel round at the sides, at about handle height. (Tried for the
  // bench presses too, but there it flares the elbows wider than either key pose.) The fists
  // then turn in with the forearms, so it is the handles, not the wrists, that run straight,
  // the way they do on a machine.
  if (t > 0 && t < 1 && motionPlan(ex).mode === 'reach') {
    const ends = reachEnds(ex);
    const at = (k, s) => v.add(v.lerp(ends[0][k][s], ends[1][k][s], t), [-ox, 0, 0]);
    for (const s of [1, -1]) {
      const S = J[`shoulder${s}`];
      const E = ex.elbows === 'out' ? at('elbow', s) : J[`elbow${s}`];
      const place = (H) => {
        J[`elbow${s}`] = elbowFor(S, H, E, LEN.upperArm, LEN.forearm);
        J[`hand${s}`] = v.add(J[`elbow${s}`], v.mul(v.norm(v.sub(H, J[`elbow${s}`])), LEN.forearm));
      };
      let H = at('hand', s);
      place(H);
      if (ex.elbows === 'out') {
        const G = at('grip', s);
        for (let i = 0; i < 4; i += 1) {
          const g = gripPoint(J[`hand${s}`], handFrame(ex, frame(J[`elbow${s}`], J[`hand${s}`], hint[`fa${s}`]), s, p.palm), s);
          H = v.add(H, v.sub(G, g));
          place(H);
        }
      }
    }
  }
  clearBar(ex, J, upperF, hint, p.palm);

  const bones = [
    { key: 'torso', side: 0, a: J.hip, b: J.neck, ...frame(J.hip, J.neck, upperF) },
    { key: 'pelvis', side: 0, a: J.hip, b: J.waist, ...frame(J.hip, J.waist, lowerF) },
    { key: 'chest', side: 0, a: J.waist, b: J.neck, ...frame(J.waist, J.neck, upperF) },
  ];
  const fc = frame(J.waist, J.neck, upperF).f;
  for (const s of [1, -1]) {
    const add = (key, a, b, h) => bones.push({ key, side: s, a, b, ...frame(a, b, h) });
    add('girdle', J[`sc${s}`], J[`shoulder${s}`], fc);
    add('ua', J[`shoulder${s}`], J[`elbow${s}`], hint[`ua${s}`]);
    // `palm`: how the hand is turned on the forearm. 0 = neutral (palms facing in, the
    // knuckle line along the forearm's front: hammer curl, dumbbells at the sides),
    // 90 = underhand (palms toward the forearm's front: curls, chin-ups), -90 = overhand
    // (bench press, rows, pull-ups). The forearm takes half the turn, the hand the rest,
    // as the radius rolls over the ulna.
    const fu = v.norm(v.sub(J[`hand${s}`], J[`elbow${s}`]));
    const ff = frame(J[`elbow${s}`], J[`hand${s}`], hint[`fa${s}`]).f;
    const turn = (p.palm ?? 0) * s;
    add('fa', J[`elbow${s}`], J[`hand${s}`], turn ? rotateAbout(ff, fu, turn / 2) : ff);
    const hf = handFrame(ex, frame(J[`elbow${s}`], J[`hand${s}`], hint[`fa${s}`]), s, p.palm);
    bones.push({ key: 'hand', side: s, a: J[`hand${s}`], b: v.add(J[`hand${s}`], v.mul(hf.u, 10)), ...hf });
    add('th', J[`hip${s}`], J[`knee${s}`], hint[`th${s}`]);
    add('sh', J[`knee${s}`], J[`ankle${s}`], hint[`sh${s}`]);
    // The top of the foot faces back up the shin.
    add('foot', J[`ankle${s}`], J[`toe${s}`], ex.view === 'front' ? [0, 1, 0] : v.sub(J[`knee${s}`], J[`ankle${s}`]));
  }
  // The grip channel: where bars, dumbbells and handles sit, running along the knuckle line.
  const axes = {};
  for (const s of [1, -1]) {
    const h = bones.find((b) => b.key === 'hand' && b.side === s);
    J[`grip${s}`] = gripPoint(h.a, h, s);
    axes[`grip${s}`] = h.f;
  }
  return { J, bones, axes, view: ex.view || 'side' };
}

/*
 * Muscle bellies as ellipsoids placed on a bone.
 *   t   position along the bone (0 = start joint, 1 = end joint)
 *   fo  offset towards the bone's front (negative = back), world units
 *   lo  sideways offset in world Z (torso only; mirrored for left/right)
 *   r   radii [along bone, front-back, side-side]
 */
const TORSO_PARTS = {
  chest: [{ t: 0.77, fo: 8.6, lo: 7.8, r: [10.5, 5, 9.6] }],
  abs: [0.56, 0.44, 0.32, 0.2].map((t) => ({ t, fo: 8.4, lo: 3.4, r: [5, 2.4, 3.4] })),
  obliques: [{ t: 0.38, fo: 5, lo: 12.5, r: [12, 3.4, 3.6] }],
  lats: [{ t: 0.6, fo: -4, lo: 12.5, r: [16, 5, 5] }],
  traps: [{ t: 0.93, fo: -6.5, lo: 6, r: [10, 3.6, 7.5] }],
  midback: [{ t: 0.72, fo: -9, lo: 5, r: [9, 2.8, 5] }],
  lowerback: [{ t: 0.24, fo: -9.6, lo: 3.8, r: [12, 3, 3.4] }],
  glutes: [{ t: -0.04, fo: -7.5, lo: 6.8, r: [9, 7, 8] }],
};
const LIMB_PARTS = {
  biceps: { bone: 'ua', parts: [{ t: 0.56, fo: 3.4, r: [11, 3.6, 3.6] }] },
  triceps: { bone: 'ua', parts: [{ t: 0.48, fo: -3.4, r: [13, 4.2, 4] }] },
  forearms: { bone: 'fa', parts: [{ t: 0.3, fo: 0.6, r: [9.5, 4, 4.4] }] },
  quads: { bone: 'th', parts: [{ t: 0.52, fo: 4.6, r: [18, 5.2, 5.4] }, { t: 0.66, fo: 3, r: [10, 4.4, 6.8] }] },
  hamstrings: { bone: 'th', parts: [{ t: 0.5, fo: -4.4, r: [17, 4.6, 5.6] }] },
  calves: { bone: 'sh', parts: [{ t: 0.3, fo: -3.6, r: [10.5, 4.2, 4.8] }] },
};
/** Every muscle the body shows, mapped to the library's muscle ids (obliques/mid-back fold into abs/lats). */
export const MUSCLE_OF = { obliques: 'abs', midback: 'lats' };

/** All muscle ellipsoids for a rigged pose: [{ muscle, id, center, basis: {u,f,l}, r }]. */
export function muscles({ J, bones }) {
  const out = [];
  const torso = bones.find((b) => b.key === 'torso');
  const zs = Math.sign(J.shoulder1[2]) || 1; // the right side is at -Z when lying face down
  for (const [id, parts] of Object.entries(TORSO_PARTS)) {
    for (const s of [1, -1]) {
      parts.forEach((p, i) => {
        const c = v.add(v.add(v.lerp(torso.a, torso.b, p.t), v.mul(torso.f, p.fo)), [0, 0, s * zs * p.lo]);
        out.push({ muscle: MUSCLE_OF[id] || id, id: `${id}${i}${s}`, center: c, basis: torso, r: p.r });
      });
    }
  }
  for (const s of [1, -1]) {
    const sh = J[`shoulder${s}`];
    const ua = bones.find((b) => b.key === 'ua' && b.side === s);
    out.push({ muscle: 'shoulders', id: `delt${s}`, center: v.add(v.add(sh, v.mul(ua.u, 3)), [0, 0, s * zs * 2.5]), basis: ua, r: [8, 7.2, 7.2] });
    for (const [id, { bone, parts }] of Object.entries(LIMB_PARTS)) {
      const b = bones.find((x) => x.key === bone && x.side === s);
      parts.forEach((p, i) => {
        out.push({ muscle: id, id: `${id}${i}${s}`, center: v.add(v.lerp(b.a, b.b, p.t), v.mul(b.f, p.fo)), basis: b, r: p.r });
      });
    }
  }
  return out;
}

/** Centre of the first part of a muscle — where the "feel it here" label points. */
export function muscleAnchor(list, muscle) {
  const parts = list.filter((m) => m.muscle === muscle && m.id.endsWith('1') && !m.id.endsWith('-1'));
  const pick = parts[0] || list.find((m) => m.muscle === muscle);
  return pick?.center || null;
}

/* Interior angle at a joint, in degrees. */
function angleAt(J, a, j, b) {
  const u = v.norm(v.sub(J[a], J[j])); const w = v.norm(v.sub(J[b], J[j]));
  return (Math.acos(Math.max(-1, Math.min(1, v.dot(u, w)))) * 180) / Math.PI;
}
const JOINT_CHAINS = {
  shoulder: (s) => ['hip', `shoulder${s}`, `elbow${s}`],
  elbow: (s) => [`shoulder${s}`, `elbow${s}`, `hand${s}`],
  hip: (s) => ['neck', `hip${s}`, `knee${s}`],
  knee: (s) => [`hip${s}`, `knee${s}`, `ankle${s}`],
  ankle: (s) => [`knee${s}`, `ankle${s}`, `toe${s}`],
};
export const JOINT_LABEL = { shoulder: 'Shoulder', elbow: 'Elbow', hip: 'Hip', knee: 'Knee', ankle: 'Ankle' };

/** Joints that bend by more than `min` degrees during the rep, biggest movement first. */
export function workingJoints(ex, min = 25) {
  const A = rig(ex, 0).J; const B = rig(ex, 1).J;
  return Object.entries(JOINT_CHAINS)
    .map(([name, chain]) => ({ name, range: Math.abs(angleAt(A, ...chain(1)) - angleAt(B, ...chain(1))) }))
    .filter((j) => j.range >= min)
    .sort((a, b) => b.range - a.range);
}

/** Muscles that face the back of the body — the camera starts behind the athlete for these. */
export const BACK_MUSCLES = new Set(['lats', 'traps', 'lowerback', 'glutes', 'hamstrings', 'triceps', 'calves']);
