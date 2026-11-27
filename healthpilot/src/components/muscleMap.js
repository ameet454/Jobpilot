/**
 * Where each muscle sits on the skin, drawn the way a fitness illustrator would: smooth
 * shapes described around the limb bones and the torso, instead of the noisy patches a
 * scan-to-skin projection gives. Used by the illustration look (illusBody.js) for the ink
 * lines between muscles and for painting the working muscle.
 *
 * Coordinates are the body's rest pose (x forward, y up, z to the athlete's side '1').
 * Around a limb bone: t runs 0 → 1 from the joint above to the joint below; θ is the angle
 * around the bone, 0° at the front, +90° on the outer side, ±180° at the back, −90° inner.
 *
 * Each vertex gets a muscle head (one of the body's heads, which the exercises light up)
 * and an outline group: heads of one muscle share a group, and a few muscles that are
 * never trained on their own here (serratus, adductors, tibialis) get a group but no head.
 */

const D = 180 / Math.PI;
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const smooth = (e0, e1, x) => { const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };

/**
 * Heads that lie under another muscle and never reach the skin: when an exercise works
 * one of them, the illustration paints the muscle over it instead (rhomboids → mid traps).
 */
export const PROXY = { 'lats.rhomboids': 'traps.mid' };

/** Outline group of each head (heads not listed are their own group). */
export const HEAD_GROUP = {
  'chest.lower': 'chest', 'chest.mid': 'chest', 'chest.upper': 'chest',
  'traps.upper': 'traps', 'traps.mid': 'traps', 'traps.lower': 'traps',
};

/** Borders drawn lighter: small or deep muscles an illustrator only hints at. */
const MINOR = {
  adductors: 0.45, tibialis: 0.55, serratus: 0.6, 'calves.soleus': 0.5, 'lats.teres': 0.55, 'lats.rotators': 0.55,
  'forearms.extensors': 0.7, 'forearms.flexors': 0.7, 'forearms.brachioradialis': 0.8, 'biceps.brachialis': 0.7,
  lowerback: 0.6, 'glutes.med': 0.6,
};

/** Limb frame for a bone in the rest pose: origin, axis, front, outer side, length. */
function limbFrame(meta, bone, side) {
  const r = meta.rest[bone];
  const lat = cross(r.u, r.f).map((x) => x * side);
  return { a: r.a, u: r.u, f: r.f, lat, len: r.len };
}
function limbCoords(fr, p) {
  const q = sub(p, fr.a);
  const along = dot(q, fr.u);
  const rr = sub(q, fr.u.map((x) => x * along));
  return { t: along / fr.len, th: Math.atan2(dot(rr, fr.lat), dot(rr, fr.f)) * D };
}
const inArc = (th, a, b) => (a <= b ? th >= a && th < b : th >= a || th < b); // degrees, wraps at ±180

/**
 * Classify every vertex. Returns { head: Int16Array (index into meta.heads, −1 none),
 * group: Int16Array (index into groups), groups: string[], lineK: Float32Array (0..1, how
 * strongly borders around this vertex are inked) }.
 */
export function mapMuscles(meta, position, skinIndex, skinWeight) {
  const n = meta.vertexCount;
  const headIdx = Object.fromEntries(meta.heads.map((h, i) => [h, i]));
  const groups = ['none'];
  const gid = (name) => { let i = groups.indexOf(name); if (i < 0) { groups.push(name); i = groups.length - 1; } return i; };
  const head = new Int16Array(n).fill(-1);
  const group = new Int16Array(n);
  const lineK = new Float32Array(n).fill(1);
  const segOf = (b) => (/^(pelvis|chest|girdle)/.test(b) ? 'torso' : /^ua/.test(b) ? 'ua' : /^(fa|hand)/.test(b) ? (/^hand/.test(b) ? 'hand' : 'fa') : /^th/.test(b) ? 'th' : /^sh/.test(b) ? 'sh' : /^foot/.test(b) ? 'foot' : 'head');
  const boneSeg = meta.bones.map(segOf);
  const frames = {};
  for (const side of [1, -1]) {
    const s = side > 0 ? '1' : '-1';
    frames[side] = {
      ua: limbFrame(meta, `ua${s}`, side), fa: limbFrame(meta, `fa${s}`, side),
      th: limbFrame(meta, `th${s}`, side), sh: limbFrame(meta, `sh${s}`, side),
      shoulder: meta.joints[`shoulder${s}`],
    };
  }

  const deltoid = (c) => {
    // Deltoid cap: reaches lowest on the outer side of the arm (its V-shaped insertion).
    const dT = 0.33 + 0.13 * Math.cos((c.th - 90) / D);
    if (c.t >= dT) return null;
    // The side head is the broad middle of the cap (what a lateral raise lights up); the
    // front and rear heads are narrower bands on either side of it.
    if (inArc(c.th, -45, 34)) return 'shoulders.front';
    if (inArc(c.th, 34, 136)) return 'shoulders.side';
    if (inArc(c.th, 136, -150)) return 'shoulders.rear';
    return c.t < 0.3 ? 'none' : null; // the armpit
  };

  for (let i = 0; i < n; i += 1) {
    const p = [position[i * 3], position[i * 3 + 1], position[i * 3 + 2]];
    const side = p[2] >= 0 ? 1 : -1;
    const F = frames[side];
    const w = {};
    for (let k = 0; k < 4; k += 1) { const sg = boneSeg[skinIndex[i * 4 + k]]; w[sg] = (w[sg] || 0) + skinWeight[i * 4 + k]; }
    const seg = Object.keys(w).reduce((a, b) => (w[a] >= w[b] ? a : b));
    const [x, y] = p; const az = Math.abs(p[2]);
    let h = 'none'; let g = null; let lk = 1;

    if (seg === 'ua') {
      const c = limbCoords(F.ua, p);
      const d = deltoid(c);
      if (d) h = d;
      else if (c.t > 0.9) h = 'none';
      else if (inArc(c.th, -75, 62)) h = 'biceps.biceps';
      else if (inArc(c.th, 62, 100)) h = c.t > 0.45 ? 'biceps.brachialis' : 'triceps.short';
      else if (inArc(c.th, 100, 168) || (c.t > 0.7 && inArc(c.th, 168, -110))) h = 'triceps.short';
      else h = 'triceps.long';
    } else if (seg === 'fa') {
      const c = limbCoords(F.fa, p);
      if (c.t > 0.84 || c.t < 0.04) h = 'none';
      else if (inArc(c.th, 18, 104)) h = 'forearms.brachioradialis';
      else if (inArc(c.th, 104, -150)) h = 'forearms.extensors';
      else h = 'forearms.flexors';
      lk = 1 - smooth(0.5, 0.74, c.t);
    } else if (seg === 'th') {
      const c = limbCoords(F.th, p);
      const rfHalf = 22 * (0.5 + 0.5 * Math.sin(Math.PI * Math.min(1, Math.max(0, (c.t - 0.04) / 0.8))));
      const front = Math.abs(c.th) < 62;
      if (c.t > (front ? 0.86 : 0.91)) h = 'none';
      else if (c.t < 0.15 && inArc(c.th, 68, 112)) h = 'glutes.max'; // side of the buttock, as seen from the side
      else if (inArc(c.th, 112, -115)) { h = c.t < 0.1 ? 'glutes.max' : 'hamstrings'; g = c.t < 0.1 ? null : (c.th > 0 ? 'hams.lat' : 'hams.med'); }
      else if (Math.abs(c.th - 6) < rfHalf && c.t > 0.04 && c.t < 0.84) h = 'quads.rf';
      else if (c.th > 6) h = 'quads.outer';
      else if (c.t > 0.56 + 0.12 * smooth(-30, -95, c.th)) h = 'quads.inner';
      else { h = 'none'; g = 'adductors'; }
    } else if (seg === 'sh') {
      const c = limbCoords(F.sh, p);
      const gEnd = c.th > 0 ? 0.42 : 0.5;
      if (c.t > 0.84 || c.t < (Math.abs(c.th) < 70 ? 0.08 : 0.035)) h = 'none';
      else if (inArc(c.th, 112, -105) && c.t < gEnd) { h = 'calves.gastroc'; g = c.th > 0 ? 'gastro.lat' : 'gastro.med'; }
      else if (inArc(c.th, 70, -100) && c.t < 0.84) h = 'calves.soleus'; // the back and both sides below the gastrocnemius, not the shin
      else if (inArc(c.th, 6, 62) && c.t < 0.72) { h = 'none'; g = 'tibialis'; lk = 1 - smooth(0.55, 0.72, c.t); }
      else h = 'none';
    } else if (seg === 'torso' || seg === 'head') {
      const phi = Math.atan2(az, x - 3) * D; // 0 front, 90 side, 180 back
      const sh = F.shoulder;
      const dS = Math.hypot(...sub(p, sh));
      const cu = limbCoords(F.ua, p);
      const delt = seg === 'torso' && dS < 13 && y > 54 && az > 14 ? deltoid(cu) : null;
      const yPec = 43.5 + 0.34 * az; // lower border of the chest, rising toward the armpit
      const wR = 8.6 - 3.2 * smooth(16, -6, y); // half width of the six-pack
      const yObl = 38 - 4 * smooth(40, 100, phi); // top of the obliques
      const yCrest = 7 - 9 * smooth(80, 20, phi); // iliac crest → groin
      if (delt && delt !== 'none') h = delt;
      else if (seg === 'head') {
        h = y < 80 && phi > 100 && az > 2 ? 'traps.upper' : 'none';
      } else if (y > 69) {
        h = phi > 62 && az < 21 ? 'traps.upper' : 'none';
      } else if (phi < 82 && y > yPec && y < 67 - 0.05 * az && az < 23.5) {
        h = y > 56.5 ? 'chest.upper' : y > 49.5 ? 'chest.mid' : 'chest.lower'; // clavicular third, sternal middle, lower fibres
      } else if (phi < 64 && az < wR && y > -6 && y <= yPec) {
        h = 'abs.rectus';
      } else if (phi > 96) {
        // Back: traps diamond, shoulder-blade muscles, lats, spinal erectors, glutes.
        // Traps: a kite from the neck out to the shoulders and down to a point mid-back.
        const trapHalf = y >= 64 ? 20 : y >= 58 ? 13 + (y - 58) * (7 / 6) : Math.max(0, (y - 36) * 0.59);
        if (y > 36 && az < trapHalf) h = y > 63 ? 'traps.upper' : y > 51 ? 'traps.mid' : 'traps.lower';
        else if (y > 49.5 && y < 60 && az < 18 && phi > 118) h = 'lats.rotators';
        else if (y > 45 && y <= 49.5 && az > 12 && az < 19 && phi > 115) h = 'lats.teres';
        else if (y < 11 && y > -24) h = y > 1 && az > 11 ? 'glutes.med' : 'glutes.max';
        else if (az < 6 && y < 32) h = 'lowerback'; // the erector column: narrow, so the lats nearly meet at the spine
        else if (y >= 11 && y < 55) h = 'lats.lats';
        else h = 'none';
      } else if (phi > 72 && y < 6 && y > -22) {
        // The side of the hip: glutes, as seen from the side (bridges, thrusts, lunges).
        h = y > -2 && az > 12 ? 'glutes.med' : 'glutes.max';
      } else if (phi > 78 && y >= 26 && y < 53) {
        h = 'lats.lats'; // the lats wrap round the side of the trunk below the armpit
      } else if (y < yObl && y > yCrest) {
        h = 'abs.obliques';
      } else if (y >= yObl && y < 54 && phi >= 40) {
        h = 'none'; g = 'abs.obliques'; // serratus: drawn as part of the side wall, no extra border
      } else h = 'none';
    }
    head[i] = h === 'none' ? -1 : headIdx[h] ?? -1;
    const gname = g || (h === 'none' ? 'none' : HEAD_GROUP[h] || h);
    group[i] = gid(gname);
    lineK[i] = lk * (MINOR[gname] ?? 1);
  }
  return { head, group, groups, lineK };
}
