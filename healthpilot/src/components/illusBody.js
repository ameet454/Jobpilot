/**
 * Fitness-illustration look for the 3-D body, like the exercise charts in professional
 * training apps: a light grey muscular figure, a thin ink line around every muscle, and
 * the working muscle painted red with fine fibre lines.
 *
 * Everything is drawn on the skin body (bodyModel.js). The muscle layout comes from
 * muscleMap.js. `prepareIllus` adds, once per geometry:
 *  - aLineA/aLineB: each outline group gets one of 8 "colours" (touching groups always
 *    differ), stored one-hot per vertex and blurred over the mesh. Where the two strongest
 *    colours are equal there is a border; the shader inks it a fixed number of pixels wide,
 *    so borders are smooth curves instead of following the mesh's triangles.
 *  - aHd/aHdW: the three strongest muscle heads near each vertex, as shares of everything
 *    there (muscles and bare skin), so a painted muscle ends exactly where another takes
 *    over — however small it is — with the same smooth edge as its outline.
 *  - aFibU: a coordinate across each muscle's fibres (fan-shaped for chest, shoulders, lats,
 *    traps and glutes), for the fibre lines in the painted muscle.
 *  - a slight swell in the middle of every muscle, so each one reads as its own shape.
 */
import * as THREE from 'three';
import { mapMuscles, PROXY } from './muscleMap.js';

/** Fan-shaped muscles: fibres converge on a point near the bone they pull on. */
function fanFocus(group, J, side) {
  const s = side > 0 ? '1' : '-1';
  const sh = J[`shoulder${s}`]; const el = J[`elbow${s}`]; const hip = J[`hip${s}`];
  const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  switch (group) {
    case 'chest': return add(sh, [3, -5, -side * 1]);
    case 'shoulders.front': case 'shoulders.side': case 'shoulders.rear': return lerp(sh, el, 0.5);
    case 'lats.lats': return add(sh, [-3, -10, -side * 2]);
    case 'traps': return add(sh, [-3, 1, -side * 3]);
    case 'glutes.max': return add(hip, [-6, -16, side * 6]);
    default: return null;
  }
}

export const ILLUS = {
  figure: '#e1e4e8', ink: '#262c35',
  primary: '#e3352b', primaryDeep: '#a3170f', secondary: '#f6a06d',
  shorts: '#2e343d', hair: '#3d424a',
};

/** Smoothing passes for the border fields (more = rounder borders, small shapes fade). */
const BLUR = 9;
/** Smoothing passes for the painted-muscle shares (borders only need to lose the mesh's zigzag). */
const HEAD_BLUR = 4;
/** How far the middle of a muscle stands out (body units ≈ 0.8 cm). */
const SWELL = 0.6;

function blurField(f, ch, n, nb, weld, passes) {
  let a = f; let b = new Float32Array(f.length);
  for (let it = 0; it < passes; it += 1) {
    for (let i = 0; i < n; i += 1) {
      if (weld[i] !== i) continue;
      const s = nb[i];
      for (let k = 0; k < ch; k += 1) {
        let acc = a[i * ch + k];
        for (const j of s) acc += a[j * ch + k];
        b[i * ch + k] = acc / (1 + s.size);
      }
    }
    for (let i = 0; i < n; i += 1) if (weld[i] !== i) for (let k = 0; k < ch; k += 1) b[i * ch + k] = b[weld[i] * ch + k];
    [a, b] = [b, a];
  }
  return a;
}

/** Computed once per loaded body (keyed by its metadata object) and shared by every build. */
const PREPARED = new WeakMap();

/** Add the illustration attributes to a body built by buildBody(). Idempotent per geometry. */
export function prepareIllus(body) {
  const { meta } = body;
  const geo = body.mesh.geometry;
  if (geo.userData.illus) return geo.userData.illus;
  let pre = PREPARED.get(meta);
  if (!pre) { pre = computeIllus(meta, geo); PREPARED.set(meta, pre); }
  for (const [name, [arr, size]] of Object.entries(pre.attrs)) geo.setAttribute(name, new THREE.BufferAttribute(arr, size));
  geo.attributes.position.array.set(pre.position);
  geo.attributes.position.needsUpdate = true;
  geo.computeVertexNormals();
  geo.userData.illus = pre.info;
  return pre.info;
}

function computeIllus(meta, geo0) {
  // Work on copies: the geometry passed in is only read.
  const geo = new THREE.BufferGeometry();
  for (const k of ['position', 'normal', 'aAttr', 'skinIndex', 'skinWeight']) geo.setAttribute(k, geo0.attributes[k].clone());
  geo.setIndex(geo0.index);
  const attrs = {};
  const keep = (name, arr, size) => { attrs[name] = [arr, size]; };
  const n = meta.vertexCount;
  const pos = geo.attributes.position.array;
  const index = geo.index.array;
  const attr = geo.attributes.aAttr.array; // x: eye flag
  const map = mapMuscles(meta, pos, geo.attributes.skinIndex.array, geo.attributes.skinWeight.array);

  // Weld split vertices (same position) so fields blur across texture seams.
  const weld = new Int32Array(n);
  const seen = new Map();
  for (let i = 0; i < n; i += 1) {
    const k = `${Math.round(pos[i * 3] * 50)},${Math.round(pos[i * 3 + 1] * 50)},${Math.round(pos[i * 3 + 2] * 50)}`;
    const j = seen.get(k);
    if (j === undefined) { seen.set(k, i); weld[i] = i; } else weld[i] = j;
  }
  const nb = Array.from({ length: n }, () => new Set());
  for (let t = 0; t < index.length; t += 3) {
    const a = weld[index[t]]; const b = weld[index[t + 1]]; const c = weld[index[t + 2]];
    nb[a].add(b).add(c); nb[b].add(a).add(c); nb[c].add(a).add(b);
  }
  nb.forEach((s, i) => s.delete(i));

  const region = new Int32Array(n);
  const headOf = new Int32Array(n);
  for (let i = 0; i < n; i += 1) {
    const eye = attr[i * 2] > 0.5;
    region[i] = eye ? 0 : map.group[weld[i]];
    headOf[i] = eye ? -1 : map.head[weld[i]];
  }

  // Colour the outline groups so touching groups never share a colour (greedy, ≤ 8).
  const G = map.groups.length;
  const touch = Array.from({ length: G }, () => new Set());
  for (let i = 0; i < n; i += 1) for (const j of nb[i]) if (region[i] !== region[j] && region[i] && region[j]) { touch[region[i]].add(region[j]); touch[region[j]].add(region[i]); }
  const colour = new Int32Array(G).fill(-1);
  const order = [...Array(G).keys()].filter((g) => g > 0).sort((a, b) => touch[b].size - touch[a].size);
  for (const g of order) {
    const used = new Set([...touch[g]].map((x) => colour[x]));
    let c = 0; while (used.has(c)) c += 1;
    colour[g] = c;
  }
  const K = Math.max(0, ...colour) + 1;
  if (K > 8) console.warn(`illus: ${K} border colours needed, only 8 fit`);
  const one = new Float32Array(n * 8);
  for (let i = 0; i < n; i += 1) if (region[i]) one[i * 8 + Math.min(7, colour[region[i]])] = 1;
  const f = blurField(one, 8, n, nb, weld, BLUR);
  const la = new Float32Array(n * 4); const lb = new Float32Array(n * 4);
  for (let i = 0; i < n; i += 1) for (let k = 0; k < 4; k += 1) { la[i * 4 + k] = f[i * 8 + k]; lb[i * 4 + k] = f[i * 8 + 4 + k]; }
  keep('aLineA', la, 4); keep('aLineB', lb, 4);
  const lk = blurField(map.lineK, 1, n, nb, weld, 3);
  keep('aLineK', lk, 1);
  keep('aGrp', Float32Array.from(region), 1); // debug view only
  // Outline width: thinner on hands and feet, where a full line clogs the fingers and toes.
  const sw = geo.attributes.skinWeight.array; const si = geo.attributes.skinIndex.array;
  const thin = meta.bones.map((b) => /^(hand|foot)/.test(b));
  const inkW = new Float32Array(n).fill(1);
  for (let i = 0; i < n; i += 1) for (let k = 0; k < 4; k += 1) if (thin[si[i * 4 + k]]) inkW[i] -= 0.55 * (sw[i * 4 + k] / 255);
  // …and in creases (mouth corners, nostrils), where a full line pokes through the surface.
  for (let i = 0; i < n; i += 1) { const ao = attr[i * 2 + 1]; /* baked cavity, low in creases */ inkW[i] *= 0.25 + 0.75 * Math.min(1, Math.max(0, (ao - 0.45) / 0.3)); }
  keep('aInkW', inkW, 1);

  // Heads: blurred one-hot (bare skin is the last channel), keep the three strongest per vertex
  // as shares of the total there. A head is painted where its share passes one half, i.e.
  // where it outweighs everything around it: small muscles keep their full size.
  const H = meta.heads.length; const H1 = H + 1;
  const ho = new Float32Array(n * H1);
  for (let i = 0; i < n; i += 1) ho[i * H1 + (headOf[i] >= 0 ? headOf[i] : H)] = 1;
  const hb = blurField(ho, H1, n, nb, weld, HEAD_BLUR);
  const hd = new Float32Array(n * 3); const hw = new Float32Array(n * 3);
  for (let i = 0; i < n; i += 1) {
    const top = [-1, -1, -1];
    for (let k = 0; k < H; k += 1) {
      const v = hb[i * H1 + k]; if (v <= 0) continue;
      if (top[0] < 0 || v > hb[i * H1 + top[0]]) { top[2] = top[1]; top[1] = top[0]; top[0] = k; }
      else if (top[1] < 0 || v > hb[i * H1 + top[1]]) { top[2] = top[1]; top[1] = k; }
      else if (top[2] < 0 || v > hb[i * H1 + top[2]]) top[2] = k;
    }
    let tot = hb[i * H1 + H];
    for (const k of top) if (k >= 0) tot += hb[i * H1 + k];
    for (let j = 0; j < 3; j += 1) {
      hd[i * 3 + j] = top[j] >= 0 ? top[j] : 0;
      hw[i * 3 + j] = top[j] >= 0 && tot > 0 ? hb[i * H1 + top[j]] / tot : 0;
    }
  }
  keep('aHd', hd, 3); keep('aHdW', hw, 3);

  // Swell: the middle of each muscle stands out a little from its borders.
  const nrm = geo.attributes.normal.array;
  for (let i = 0; i < n; i += 1) {
    if (!region[i]) continue;
    let m1 = 0; let m2 = 0;
    for (let k = 0; k < 8; k += 1) { const v = f[i * 8 + k]; if (v > m1) { m2 = m1; m1 = v; } else if (v > m2) m2 = v; }
    const d = Math.min(1, (m1 - m2) * 1.3);
    const s = d * d * (3 - 2 * d) * SWELL * lk[i];
    for (let k = 0; k < 3; k += 1) pos[i * 3 + k] += nrm[i * 3 + k] * s;
  }
  geo.computeVertexNormals();

  // Fibre coordinate: across the fibres of each muscle group, per side of the body.
  const J = meta.joints;
  const fibU = new Float32Array(n);
  const byKey = new Map();
  for (let i = 0; i < n; i += 1) {
    if (!region[i]) continue;
    const key = `${region[i]}:${pos[i * 3 + 2] >= 0 ? 1 : -1}`;
    if (!byKey.has(key)) byKey.set(key, []);
    byKey.get(key).push(i);
  }
  const N2 = geo.attributes.normal.array;
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const norm = (a) => { const l = Math.hypot(...a) || 1; return a.map((x) => x / l); };
  const P = (i) => [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]];
  for (const [key, list] of byKey) {
    const [gi, sd] = key.split(':').map(Number);
    const c = [0, 0, 0]; const nm = [0, 0, 0];
    for (const i of list) for (let k = 0; k < 3; k += 1) { c[k] += pos[i * 3 + k]; nm[k] += N2[i * 3 + k]; }
    for (let k = 0; k < 3; k += 1) c[k] /= list.length;
    const nmn = norm(nm);
    const Fp = fanFocus(map.groups[gi], J, sd);
    if (Fp) {
      let e1 = sub(c, Fp); e1 = norm(sub(e1, nmn.map((x) => x * dot(e1, nmn))));
      const e2 = cross(nmn, e1);
      const rad = Math.hypot(...sub(c, Fp));
      for (const i of list) { const q = sub(P(i), Fp); fibU[i] = Math.atan2(dot(q, e2), dot(q, e1)) * rad; }
    } else {
      const cov = [0, 0, 0, 0, 0, 0, 0, 0, 0];
      for (const i of list) { const q = sub(P(i), c); for (let a = 0; a < 3; a += 1) for (let b = 0; b < 3; b += 1) cov[a * 3 + b] += q[a] * q[b]; }
      let ax = [0.3, 1, 0.2];
      for (let it = 0; it < 30; it += 1) ax = norm([0, 1, 2].map((a) => cov[a * 3] * ax[0] + cov[a * 3 + 1] * ax[1] + cov[a * 3 + 2] * ax[2]));
      const perp = norm(cross(ax, nmn));
      for (const i of list) fibU[i] = dot(sub(P(i), c), perp);
    }
  }
  keep('aFibU', fibU, 1);

  // Six-pack: the rectus abdominis in the rest pose, for the tendon lines.
  const ri = map.groups.indexOf('abs.rectus');
  let y0 = Infinity; let y1 = -Infinity; let xf = -Infinity;
  for (let i = 0; i < n; i += 1) if (region[i] === ri) { y0 = Math.min(y0, pos[i * 3 + 1]); y1 = Math.max(y1, pos[i * 3 + 1]); xf = Math.max(xf, pos[i * 3]); }
  const info = { groups: map.groups, colours: K, abs: [y0, y1, xf] };
  const position = Float32Array.from(pos);
  geo.dispose();
  return { attrs, position, info };
}

/**
 * The illustration material for a body prepared with prepareIllus(). Shares the body's
 * role/glow/pump uniforms, so setRoles() and setPump() work as before.
 */
export function illusMaterial(body, { lineWidth = 1.5 } = {}) {
  const info = prepareIllus(body);
  const u = body.uniforms;
  const uniforms = {
    lineW: { value: lineWidth },
    dbg: { value: 0 },
    idMode: { value: 0 }, idStep: { value: 7 },
    absBox: { value: new THREE.Vector3(...info.abs) },
    cFig: { value: new THREE.Color(ILLUS.figure) },
    cInk: { value: new THREE.Color(ILLUS.ink) },
    cPri: { value: new THREE.Color(ILLUS.primary) },
    cPriDeep: { value: new THREE.Color(ILLUS.primaryDeep) },
    cSec: { value: new THREE.Color(ILLUS.secondary) },
    cShorts: { value: new THREE.Color(ILLUS.shorts) },
    cHair: { value: new THREE.Color(ILLUS.hair) },
  };
  const mat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.62, metalness: 0 });
  // Role of a head as painted: a muscle over a hidden one (PROXY) also shows the hidden one's role.
  const hi = (h) => body.meta.heads.indexOf(h);
  const proxyGlsl = Object.entries(PROXY).filter(([a, b]) => hi(a) >= 0 && hi(b) >= 0)
    .map(([hidden, over]) => `if (h == ${hi(over)}) r = max(r, role[${hi(hidden)}]);`).join(' ');
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms, { role: u.role, glow: u.glow, pump: u.pump });
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec3 aHd; attribute vec3 aHdW; attribute vec2 aAttr; attribute vec4 aCut; attribute float aBrow;
        attribute vec4 aLineA; attribute vec4 aLineB; attribute float aFibU; attribute float aLineK; attribute float aGrp; flat varying float vGrp; flat varying float vHd0;
        uniform float role[32]; uniform float pump;
        varying float vHot; varying float vWarm; varying float vAO; varying float vEye; varying vec4 vCut; varying float vBrow;
        varying vec4 vLA; varying vec4 vLB; varying float vFibU; varying vec3 vRest; varying float vLineK;
        float roleOf(int h) { float r = role[h]; ${proxyGlsl} return r; }`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vEye = aAttr.x; vAO = aAttr.y; vCut = aCut; vBrow = aBrow;
        vLA = aLineA; vLB = aLineB; vFibU = aFibU; vRest = position; vLineK = aLineK; vGrp = aGrp; vHd0 = aHdW.x > 0.45 && aAttr.x < 0.5 ? aHd.x : -1.0;
        vHot = 0.0; vWarm = 0.0;
        for (int j = 0; j < 3; j++) {
          float r = roleOf(int(aHd[j] + 0.5));
          float w = aHdW[j];
          vHot += r > 1.5 ? w : 0.0;
          vWarm += (r > 0.01 && r < 1.5) ? w * r : 0.0;
        }
        vHot = clamp(vHot, 0.0, 1.0); vWarm = clamp(vWarm, 0.0, 1.0);
        transformed += normal * (pump * 0.7 * smoothstep(0.3, 0.8, vHot));`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform float lineW; uniform vec3 absBox; uniform float glow; uniform float dbg; uniform float idMode; uniform float idStep; flat varying float vHd0;
        uniform vec3 cFig; uniform vec3 cInk; uniform vec3 cPri; uniform vec3 cPriDeep; uniform vec3 cSec; uniform vec3 cShorts; uniform vec3 cHair;
        varying float vHot; varying float vWarm; varying float vAO; varying float vEye; varying vec4 vCut; varying float vBrow;
        varying vec4 vLA; varying vec4 vLB; varying float vFibU; varying vec3 vRest; varying float vLineK; flat varying float vGrp;
        float edge(float d) { float w = fwidth(d) * 0.75 + 1e-4; return smoothstep(-w, w, d); }
        // Ink line of a given pixel width where the scalar d crosses zero.
        float inkAt(float d, float wpx) { float px = abs(d) / max(fwidth(d), 1e-5); return 1.0 - smoothstep(wpx * 0.5 - 0.5, wpx * 0.5 + 0.5, px); }
        float hp_n(vec3 p) { return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }
        // Border between the two strongest outline colours: a signed difference between them in a
        // fixed (channel) order, so it changes sign smoothly across the border and the line keeps an
        // even width (an unsigned gap would cancel its own derivative right on the border).
        vec2 border() {
          float v[8]; v[0]=vLA.x; v[1]=vLA.y; v[2]=vLA.z; v[3]=vLA.w; v[4]=vLB.x; v[5]=vLB.y; v[6]=vLB.z; v[7]=vLB.w;
          int i1 = 0; int i2 = 1; if (v[1] > v[0]) { i1 = 1; i2 = 0; }
          for (int k = 2; k < 8; k++) { if (v[k] > v[i1]) { i2 = i1; i1 = k; } else if (v[k] > v[i2]) { i2 = k; } }
          int lo = min(i1, i2); int hi = max(i1, i2);
          return vec2(v[lo] - v[hi], v[i2]);
        }
        float vInk = 0.0; float vShorts = 0.0;`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        // Trunks: the shorts' hem raised to the upper thigh, so the thigh muscles show.
        float shorts = edge(vCut.x - 13.0) * edge(vCut.y) * (1.0 - vEye);
        float hair = max(smoothstep(-2.6, 2.2, vCut.z), smoothstep(0.0, 0.45, vBrow) * 0.8) * (1.0 - vEye);
        float bare = (1.0 - shorts) * (1.0 - vEye) * (1.0 - hair);
        // Target / helper masks with a crisp edge.
        float fh = fwidth(vHot) + 1e-4; float hotA = smoothstep(0.5 - fh, 0.5 + fh, vHot);
        float skinM = (1.0 - vEye) * (1.0 - hair);
        float hot = hotA * skinM; // the target shows on skin and trunks alike, so its red runs on across the hem
        float fw2 = fwidth(vWarm) + 1e-4; float warmA = smoothstep(0.5 - fw2, 0.5 + fw2, vWarm) * (1.0 - hotA);
        float warm = warmA * bare; // helpers only on skin: through the trunks they would read as stains
        // Fibre lines across the working muscles.
        float fu = vFibU / 1.15; float fwU = fwidth(fu) + 1e-5;
        float fib = (1.0 - smoothstep(0.35, 1.0, abs(fract(fu + 0.5) - 0.5) / fwU)) * smoothstep(0.34, 0.18, fwU);
        fib *= 0.6 + 0.4 * hp_n(floor(vec3(fu, vRest.y * 0.4, vRest.x * 0.4)));
        vec3 base = cFig * mix(0.86, 1.0, vAO);
        float rim = 1.0 - smoothstep(0.5, 0.92, vHot); // deeper red toward the muscle's edge
        vec3 red = mix(cPri, cPriDeep, clamp(fib * 0.7 + rim * 0.45, 0.0, 1.0));
        vec3 amb = mix(cSec, cSec * vec3(0.86, 0.72, 0.66), clamp(fib * 0.6 + (1.0 - smoothstep(0.5, 0.92, vWarm)) * 0.4, 0.0, 1.0));
        base = mix(base, amb, warm);
        base = mix(base, red, hot);
        base = mix(base, cHair, hair);
        // A working muscle under the trunks still shows: red through the fabric, a shade darker.
        base = mix(base, cShorts, shorts * (1.0 - hotA));
        base = mix(base, vec3(0.86), vEye * (1.0 - edge(vCut.w)));
        base = mix(base, vec3(0.45), vEye * edge(vCut.w));
        // Ink: borders between muscles (only where two muscles meet), around the painted muscle, the six-pack.
        vec2 tg = border();
        float ink = inkAt(tg.x, lineW) * smoothstep(0.16, 0.3, tg.y) * bare * mix(0.25, 0.85, vLineK);
        ink = max(ink, inkAt(vHot - 0.5, lineW * 1.1) * (bare + shorts * 0.8));
        ink = max(ink, inkAt(vWarm - 0.5, lineW * 0.9) * bare * (1.0 - hotA) * 0.8);
        float ay = (vRest.y - absBox.x) / max(absBox.y - absBox.x, 1.0);
        float inAbs = step(0.0, ay) * step(ay, 1.0) * smoothstep(absBox.z - 9.0, absBox.z - 5.0, vRest.x);
        float midline = inkAt(vRest.z, lineW * 0.85) * smoothstep(0.04, 0.12, ay) * smoothstep(0.99, 0.9, ay);
        float bands = max(max(inkAt(ay - 0.42 + 0.012 * abs(vRest.z), lineW * 0.8), inkAt(ay - 0.62 + 0.01 * abs(vRest.z), lineW * 0.8)), inkAt(ay - 0.8 + 0.008 * abs(vRest.z), lineW * 0.8));
        ink = max(ink, max(midline, bands * smoothstep(8.5, 3.0, abs(vRest.z))) * inAbs * bare * 0.75);
        ink = max(ink, inkAt(vCut.y - 2.4, lineW * 0.8) * shorts * 0.5);
        if (dbg > 0.5) {
          float v[8]; v[0]=vLA.x; v[1]=vLA.y; v[2]=vLA.z; v[3]=vLA.w; v[4]=vLB.x; v[5]=vLB.y; v[6]=vLB.z; v[7]=vLB.w;
          int a = -1; float m = 0.05; for (int k = 0; k < 8; k++) if (v[k] > m) { m = v[k]; a = k; }
          vec3 Pc[8]; Pc[0]=vec3(.9,.3,.3); Pc[1]=vec3(.3,.8,.3); Pc[2]=vec3(.3,.4,.95); Pc[3]=vec3(.95,.85,.2); Pc[4]=vec3(.8,.3,.9); Pc[5]=vec3(.2,.85,.85); Pc[6]=vec3(.95,.55,.15); Pc[7]=vec3(.5,.5,.5);
          base = a < 0 ? vec3(1.0) : Pc[a];
          if (dbg > 2.5) { float h = fract((vHd0 + 1.0) * 0.618); base = vHd0 < 0.0 ? vec3(1.0) : clamp(abs(mod(h * 6.0 + vec3(0.0, 4.0, 2.0), 6.0) - 3.0) - 1.0, 0.0, 1.0) * 0.7 + 0.25; }
          else if (dbg > 1.5) { float h = fract(vGrp * 0.618); base = vGrp < 0.5 ? vec3(1.0) : clamp(abs(mod(h * 6.0 + vec3(0.0, 4.0, 2.0), 6.0) - 3.0) - 1.0, 0.0, 1.0) * 0.7 + 0.25; }
        }
        diffuseColor.rgb = base;
        vInk = ink; vShorts = shorts;`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor = mix(roughnessFactor, 0.85, vShorts);`)
      .replace('#include <opaque_fragment>', `
        {
          // Illustration tone: soft, clean shading from white to cool grey.
          float lum = dot(outgoingLight, vec3(0.299, 0.587, 0.114));
          float alb = max(dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114)), 0.05);
          float k = clamp(lum / alb, 0.0, 1.6);
          float tone = 0.45 + 0.55 * smoothstep(0.08, 1.05, k);
          outgoingLight = mix(outgoingLight, diffuseColor.rgb * tone + max(k - 1.05, 0.0) * 0.3, 0.82);
          outgoingLight = mix(outgoingLight, cInk, vInk);
        }
        #include <opaque_fragment>`)
      .replace('#include <dithering_fragment>', `#include <dithering_fragment>
        if (idMode > 0.5) gl_FragColor = vec4((vHd0 + 1.0) * idStep / 255.0, 0.0, 0.0, 1.0);`);
  };
  mat.customProgramCacheKey = () => 'hp-illus-v11';
  return { mat, uniforms };
}
