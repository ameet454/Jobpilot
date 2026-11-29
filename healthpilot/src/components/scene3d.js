/**
 * Shared 3-D scene pieces for the exercise viewer and the thumbnail renderer:
 * studio lighting, gym equipment and camera framing.
 */
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { BACK_MUSCLES, backBarPoint, DUMBBELL, dumbbellAt, FLOOR_Y, frontBarPoint, rig, v } from '../lib/rig3d.js';
import { cablePath, gripBar, gripPost, hackSled, LEVER_PLATE, leverFrame, leverPlate, nearestLeg, POST_BAR, pecDeckFrame, pecPad, pressArm, pressFrame, pulleyAt, ROLLER, shinRoller, UP } from '../lib/equipment.js';

/* ── Materials ────────────────────────────────────────────────────────── */
export function makeMaterials(dark) {
  return {
    chrome: new THREE.MeshStandardMaterial({ color: '#d9dde3', roughness: 0.22, metalness: 1 }),
    knurl: new THREE.MeshStandardMaterial({ color: '#9aa1ab', roughness: 0.55, metalness: 1 }),
    plate: new THREE.MeshStandardMaterial({ color: '#1e2228', roughness: 0.62, metalness: 0.1 }),
    plateRim: new THREE.MeshStandardMaterial({ color: '#2b3038', roughness: 0.45, metalness: 0.2 }),
    frame: new THREE.MeshStandardMaterial({ color: dark ? '#3a414c' : '#2f353e', roughness: 0.4, metalness: 0.75 }),
    pad: new THREE.MeshStandardMaterial({ color: dark ? '#353c47' : '#2a3039', roughness: 0.72 }),
    foam: new THREE.MeshStandardMaterial({ color: '#1f242b', roughness: 0.9 }),
    cable: new THREE.MeshStandardMaterial({ color: '#1b1f24', roughness: 0.5 }),
    shadow: new THREE.ShadowMaterial({ opacity: dark ? 0.35 : 0.16 }),
  };
}

let envCache = null;
/** Soft studio light: an environment map plus one shadow-casting key light. */
export function addStudio(renderer, scene, { shadows = true, dark = false, cinema = false, atlas = false } = {}) {
  if (!envCache || envCache.renderer !== renderer) {
    const pmrem = new THREE.PMREMGenerator(renderer);
    envCache = { renderer, tex: pmrem.fromScene(new RoomEnvironment(), 0.04).texture };
    pmrem.dispose();
  }
  scene.environment = envCache.tex;
  // Atlas: less ambient and a stronger key, so grey muscles keep their shape on white.
  scene.environmentIntensity = atlas ? 0.42 : cinema ? 0.32 : dark ? 0.55 : 0.7;
  const key = new THREE.DirectionalLight(atlas ? '#ffffff' : '#fff1e2', atlas ? 2.5 : cinema ? 2.3 : dark ? 1.6 : 1.9);
  key.position.set(140, 300, 200);
  if (shadows) {
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.radius = 6;
    key.shadow.bias = -0.0004;
    Object.assign(key.shadow.camera, { left: -170, right: 170, top: 260, bottom: -60, near: 50, far: 800 });
    key.shadow.camera.updateProjectionMatrix();
  }
  scene.add(key);
  const rim = new THREE.DirectionalLight(cinema ? '#8fc2ff' : '#cfe0ff', cinema ? 2.6 : dark ? 1.1 : 0.8);
  rim.position.set(-220, 180, -170);
  scene.add(rim);
  if (cinema) {
    // Studio look: a warm kicker from the other side and a soft fill, so the body is sculpted by light.
    const kick = new THREE.DirectionalLight('#ffc89e', 1.5); kick.position.set(200, 120, -220); scene.add(kick);
    scene.add(new THREE.HemisphereLight('#3a4658', '#0d0f13', 0.6));
  }
  return { key, rim };
}

/** Studio backdrop: a soft radial pool of light behind the athlete (`light`: clean white atlas studio). */
export function studioBackdrop(light = false) {
  const c = document.createElement('canvas'); c.width = 512; c.height = 512;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(256, 200, 10, 256, 230, 380);
  if (light) { grad.addColorStop(0, '#ffffff'); grad.addColorStop(0.55, '#f6f7f9'); grad.addColorStop(1, '#e7eaee'); }
  else { grad.addColorStop(0, '#343b48'); grad.addColorStop(0.45, '#1a1e26'); grad.addColorStop(1, '#090b0e'); }
  g.fillStyle = grad; g.fillRect(0, 0, 512, 512);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** A soft pool of light on the floor under the athlete. */
export function floorGlow(scene, radius = 120) {
  const c = document.createElement('canvas'); c.width = 256; c.height = 256;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(128, 128, 0, 128, 128, 128);
  grad.addColorStop(0, 'rgba(150,175,210,0.35)'); grad.addColorStop(0.6, 'rgba(90,110,140,0.12)'); grad.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grad; g.fillRect(0, 0, 256, 256);
  const tex = new THREE.CanvasTexture(c);
  const m = new THREE.Mesh(new THREE.PlaneGeometry(radius * 2, radius * 2), new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
  m.rotation.x = -Math.PI / 2; m.position.y = 0.05; m.renderOrder = -1;
  scene.add(m);
  return m;
}

/**
 * Camera distance and stage shape that make the athlete fill the frame: the rep's
 * joints (plus head top and feet) projected onto the view, fitted with a margin.
 */
export function fitView(ex, ox, az, el, fovDeg = 30, aspect = 0.8) {
  const pts = [];
  for (const t of [0, 0.25, 0.5, 0.75, 1]) {
    const R = rig(ex, t, ox);
    // Joints, the head top, the floor under the hips, and the ends of whatever is held.
    pts.push(...Object.values(R.J), v.add(R.J.head, [0, 24, 0]), [R.J.hip[0], 0, R.J.hip[2]],
      v.add(R.J.grip1, [0, 0, 14]), v.add(R.J['grip-1'], [0, 0, -14]), v.add(R.J.grip1, [0, 8, 0]), v.add(R.J['grip-1'], [0, 8, 0]));
    // A barbell held in the hands reaches well past them: keep both plates in frame.
    if (ex.props?.some((p) => p.t === 'barbell' && (p.at === 'hand' || !p.at))) {
      const c = v.lerp(R.J.grip1, R.J['grip-1'], 0.5);
      for (const z of [-68, 68]) for (const dy of [-20, 20]) pts.push(v.add(c, [0, dy, z]));
    }
  }
  const a = (az * Math.PI) / 180; const e = (el * Math.PI) / 180;
  const fwd = [-Math.cos(e) * Math.cos(a), -Math.sin(e), -Math.cos(e) * Math.sin(a)];
  const right = v.norm(v.cross(fwd, [0, 1, 0]));
  const up = v.cross(right, fwd);
  const xs = pts.map((p) => v.dot(p, right)); const ys = pts.map((p) => v.dot(p, up));
  const hw = (Math.max(...xs) - Math.min(...xs)) / 2 + 10; const hh = (Math.max(...ys) - Math.min(...ys)) / 2 + 12;
  const center = pts.reduce((acc, p) => v.add(acc, p), [0, 0, 0]).map((q) => q / pts.length);
  const cyMid = (Math.max(...pts.map((p) => p[1])) + Math.min(...pts.map((p) => p[1]))) / 2;
  const shape = Math.max(0.85, Math.min(1.3, hh / hw)); // stage height ÷ width
  const vf = (fovDeg * Math.PI) / 360; const hf = Math.atan(Math.tan(vf) / shape);
  const dist = Math.max(hh / Math.tan(vf), hw / Math.tan(hf)) * 1.12;
  return { dist, shape, target: [center[0] * 0.3, cyMid, center[2] * 0.3] };
}

/** A floor that only shows the shadow, so the athlete sits in a seamless studio backdrop. */
export function addFloor(scene, mat) {
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(900, 900), mat.shadow);
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);
  return floor;
}

/* ── Geometry helpers ─────────────────────────────────────────────────── */
const Y = new THREE.Vector3(0, 1, 0);
const tmpQ = new THREE.Quaternion();
/** Place a unit-height Y-cylinder between points a and b. */
function stretchBetween(mesh, a, b) {
  const d = v.sub(b, a);
  const len = v.len(d) || 1e-3;
  mesh.position.set(...v.lerp(a, b, 0.5));
  mesh.quaternion.copy(tmpQ.setFromUnitVectors(Y, new THREE.Vector3(...v.mul(d, 1 / len))));
  mesh.scale.set(1, len, 1);
}
const cyl = (r, segs = 24) => new THREE.CylinderGeometry(r, r, 1, segs, 1);

/** A weight plate turned on a lathe: raised rim, recessed face, hub. Axis = Y. */
function plateGeometry(r, thick) {
  const h = thick / 2;
  const pts = [
    [2.6, -h * 0.55], [r * 0.32, -h * 0.55], [r * 0.36, -h * 0.4], [r * 0.82, -h * 0.4], [r * 0.88, -h],
    [r * 0.97, -h], [r, -h * 0.75], [r, h * 0.75], [r * 0.97, h], [r * 0.88, h], [r * 0.82, h * 0.4],
    [r * 0.36, h * 0.4], [r * 0.32, h * 0.55], [2.6, h * 0.55],
  ].map(([x, y]) => new THREE.Vector2(x, y));
  const g = new THREE.LatheGeometry(pts, 48);
  g.computeVertexNormals();
  return g;
}

/** Olympic barbell along Z: knurled shaft, sleeves, collars and plates. */
function barbell(mat, plateR, halfLen = 82) {
  const g = new THREE.Group();
  const shaft = new THREE.Mesh(cyl(1.25), mat.knurl); shaft.rotation.x = Math.PI / 2; shaft.scale.y = 2 * 50; g.add(shaft);
  for (const z of [-1, 1]) {
    const collar = new THREE.Mesh(cyl(2.6), mat.chrome); collar.rotation.x = Math.PI / 2; collar.scale.y = 2.2; collar.position.z = z * 51; g.add(collar);
    const sleeve = new THREE.Mesh(cyl(2.1), mat.chrome); sleeve.rotation.x = Math.PI / 2; sleeve.scale.y = halfLen - 52; sleeve.position.z = z * (52 + (halfLen - 52) / 2); g.add(sleeve);
    if (plateR > 0) {
      const big = new THREE.Mesh(plateGeometry(plateR, 5.5), mat.plate); big.rotation.x = Math.PI / 2; big.position.z = z * 56; g.add(big);
      const small = new THREE.Mesh(plateGeometry(plateR * 0.72, 4), mat.plateRim); small.rotation.x = Math.PI / 2; small.position.z = z * 61; g.add(small);
      const clip = new THREE.Mesh(cyl(3), mat.chrome); clip.rotation.x = Math.PI / 2; clip.scale.y = 2; clip.position.z = z * 64.5; g.add(clip);
    }
  }
  g.traverse((o) => { o.castShadow = true; });
  return g;
}

/** Dumbbell along local Z (the handle runs through the fist). */
function dumbbell(mat) {
  const g = new THREE.Group();
  const { inner, plateR, plates, cap: capW } = DUMBBELL;
  const h = new THREE.Mesh(cyl(1.25), mat.knurl); h.rotation.x = Math.PI / 2; h.scale.y = 2 * inner; g.add(h);
  for (const z of [-1, 1]) {
    let at = inner;
    plates.forEach((w, k) => {
      const p = new THREE.Mesh(plateGeometry(k ? plateR * 0.87 : plateR, w), mat.plate); p.rotation.x = Math.PI / 2; p.position.z = z * (at + w / 2); g.add(p);
      at += w;
    });
    const cap = new THREE.Mesh(cyl(1.8), mat.chrome); cap.rotation.x = Math.PI / 2; cap.scale.y = capW; cap.position.z = z * (at + capW / 2); g.add(cap);
  }
  g.traverse((o) => { o.castShadow = true; });
  return g;
}

const Z = new THREE.Vector3(0, 0, 1);
const tmpV = new THREE.Vector3();
/** Point a group's local Z along `axis`. */
function alignZ(obj, axis) { obj.quaternion.setFromUnitVectors(Z, tmpV.set(...axis).normalize()); }

const mid = (R) => v.lerp(R.J.grip1, R.J['grip-1'], 0.5);

const V3 = (p) => new THREE.Vector3(...p);
const tmpM = new THREE.Matrix4();
/** Place a unit box with its local X along `ax` and Y as close to `ay` as fits, centred at c, sized s. */
function placeBox(m, c, ax, ay, s) {
  const x = v.norm(ax); const z = v.norm(v.cross(x, ay)); const y = v.cross(z, x);
  m.quaternion.setFromRotationMatrix(tmpM.makeBasis(V3(x), V3(y), V3(z)));
  m.position.set(...c); m.scale.set(...s);
}
const unitBox = (material, round = 0.15) => new THREE.Mesh(new RoundedBoxGeometry(1, 1, 1, 2, round), material);
const flat = (p) => v.norm([p[0], 0, p[2]]);
/** Place a unit cylinder / unit box on a part from lib/equipment.js. */
const rod = (m, q) => stretchBetween(m, q.a, q.b);
const box = (m, q) => placeBox(m, q.c, q.ax, q.ay, q.size);

/**
 * A cable column: upright on a floor plate, weight stack behind it and the pulley on
 * a short bracket. `out` is the horizontal way from the athlete to the column; `boom`
 * stands the upright that much further off with an arm reaching over to the pulley
 * (lat pulldown, cable crunch), so nothing stands where the athlete moves.
 */
function cableTower(add, mat, pulley, out, boom = 0) {
  const side = v.norm(v.cross(UP, out));
  const at = v.add([pulley[0], 0, pulley[2]], v.mul(out, 9 + boom));
  const top = Math.max(pulley[1] + 16, 60);
  placeBox(add(unitBox(mat.frame, 0.12)), [at[0], top / 2, at[2]], out, UP, [7, top, 7]);
  placeBox(add(unitBox(mat.frame, 0.12)), v.add(at, [0, 1.6, 0]), out, UP, [40, 3.2, 34]);
  placeBox(add(unitBox(mat.frame, 0.12)), v.add(at, [0, top + 1.5, 0]), out, UP, [13, 3, 11]);
  // Weight stack between two guide rods, behind the upright.
  const st = v.add(at, v.mul(out, 13));
  placeBox(add(unitBox(mat.plate, 0.06)), v.add(st, [0, 26, 0]), out, UP, [11, 44, 18]);
  for (const k of [-1, 1]) {
    const rod = add(new THREE.Mesh(cyl(0.8, 8), mat.chrome));
    stretchBetween(rod, v.add(st, v.mul(side, k * 11)), v.add(st, [side[0] * k * 11, top - 4, side[2] * k * 11]));
  }
  const arm = add(new THREE.Mesh(cyl(1.8, 12), mat.frame));
  if (boom) {
    const y = pulley[1] + 7;
    stretchBetween(arm, [at[0], y, at[2]], [pulley[0], y, pulley[2]]);
    const drop = add(new THREE.Mesh(cyl(1.4, 10), mat.frame));
    stretchBetween(drop, [pulley[0], y, pulley[2]], pulley);
  } else {
    stretchBetween(arm, [at[0], pulley[1], at[2]], pulley);
  }
}

/** Lowest grip height over the rep (keeps plates from sinking into the floor). */
function lowestGrip(ex, ox) {
  let y = Infinity;
  for (let i = 0; i <= 8; i += 1) { const R = rig(ex, i / 8, ox); y = Math.min(y, R.J.grip1[1], R.J['grip-1'][1]); }
  return y;
}

/** Equipment. Returns update(R), which moves the pieces that follow the body. */
export function buildProps(group, ex, mat, ox) {
  const updates = [];
  const add = (m) => { m.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } }); group.add(m); return m; };
  const R0 = rig(ex, 0, ox);
  for (const p of ex.props) {
    if (p.t === 'line') {
      const pts = p.pts.map(([x, y]) => [x - ox, FLOOR_Y - y, 0]);
      if (p.kind === 'bar') {
        // Pull-up bar: sits in the athlete's fists.
        const bar = add(new THREE.Mesh(cyl(1.6), mat.chrome));
        bar.rotation.x = Math.PI / 2; bar.scale.y = 110;
        const c = mid(R0); bar.position.set(c[0], c[1], 0);
        for (const z of [-55, 55]) {
          const post = add(new THREE.Mesh(cyl(2.2), mat.frame));
          post.scale.y = c[1] + 8; post.position.set(c[0], (c[1] + 8) / 2, z);
        }
        continue;
      }
      for (let i = 0; i < pts.length - 1; i += 1) {
        const a = pts[i]; const b = pts[i + 1];
        const len = v.len(v.sub(b, a));
        const zs = p.kind === 'dipbars' ? [-26, 26] : [p.z || 0];
        for (const z of zs) {
          const thin = p.kind === 'dipbars' || p.w <= 6;
          const depth = p.d || (thin ? 5 : 30);
          let m;
          if (p.kind === 'dipbars') {
            m = new THREE.Mesh(cyl(2.2), mat.chrome); m.scale.y = len; m.rotation.z = Math.PI / 2;
          } else if (thin) {
            m = new THREE.Mesh(new RoundedBoxGeometry(len, p.w * 0.7, Math.min(depth, 5), 2, 1), mat.frame);
          } else {
            m = new THREE.Mesh(new RoundedBoxGeometry(len, p.w, depth, 4, Math.min(3, p.w / 2 - 0.2)), mat.pad);
          }
          m.position.set((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, z);
          m.rotation.z = Math.atan2(b[1] - a[1], b[0] - a[0]) + (p.kind === 'dipbars' ? Math.PI / 2 : 0);
          add(m);
        }
      }
      continue;
    }
    if (p.t === 'barbell') {
      const want = p.r || 22;
      const fromFloor = p.at === 'hand' || !p.at ? lowestGrip(ex, ox) : p.at === 'hip' ? Infinity : Infinity;
      const g = add(barbell(mat, Math.max(8, Math.min(want, fromFloor))));
      updates.push((R) => {
        let base = p.at === 'neck' ? R.J.neck : p.at === 'hip' ? R.J.hip : mid(R);
        if (p.at === 'back') base = backBarPoint(R.J, R.bones.find((x) => x.key === 'chest'));
        if (p.at === 'front') base = frontBarPoint(R.J, R.bones.find((x) => x.key === 'chest'));
        g.position.set(base[0] + (p.dx || 0), base[1] - (p.dy || 0), 0);
      });
    } else if (p.t === 'dumbbell') {
      // `one`: only the near hand holds it (one-arm row); `mid`: one dumbbell in both hands,
      // hanging upright from the palms under its top plate (goblet squat, overhead extension).
      const sides = ex.view === 'front' ? [p.at === 'handL' ? -1 : 1] : p.one ? [1] : p.mid ? [0] : [1, -1];
      for (const s of sides) {
        const g = add(dumbbell(mat));
        if (s === 0) g.rotation.x = Math.PI / 2;
        updates.push((R) => {
          if (s === 0) { g.position.set(...v.sub(mid(R), [0, p.drop ?? 0, 0])); return; }
          const { c, ax } = dumbbellAt(R, s);
          g.position.set(...c);
          alignZ(g, ax);
        });
      }
    } else if (p.t === 'grip' && p.kind === 'rope') {
      continue; // the rope is drawn with its cable
    } else if (p.t === 'grip' && p.kind === 'press') {
      // Chest press: a handle in each fist on a lever that swings from a pivot above and
      // behind the shoulder, the pivots carried by posts behind the seat back.
      const fr = pressFrame(ex, ox); const { bx, py, pz } = fr;
      for (const z of [-pz, pz]) {
        stretchBetween(add(new THREE.Mesh(cyl(2.4, 12), mat.frame)), [bx, 0, z], [bx, py + 4, z]);
        const hub = add(new THREE.Mesh(cyl(4, 16), mat.frame)); hub.rotation.x = Math.PI / 2; hub.scale.y = 6; hub.position.set(bx + 6, py, z);
        stretchBetween(add(new THREE.Mesh(cyl(1.6, 10), mat.frame)), [bx, py + 4, z], [bx + 6, py, z]);
      }
      stretchBetween(add(new THREE.Mesh(cyl(2, 12), mat.frame)), [bx, py + 4, -pz], [bx, py + 4, pz]);
      for (const s of [1, -1]) {
        const handle = add(new THREE.Mesh(cyl(1.5, 12), mat.knurl));
        const cap = add(new THREE.Mesh(cyl(2.4, 12), mat.frame));
        const side = add(new THREE.Mesh(cyl(2.2, 12), mat.frame));
        const lever = add(new THREE.Mesh(cyl(2.2, 12), mat.frame));
        // A ball at the bend so the side arm and the lever read as one welded piece.
        const knee = add(new THREE.Mesh(new THREE.SphereGeometry(2.2, 12, 8), mat.frame));
        updates.push((R) => {
          const q = pressArm(R, s, fr);
          rod(handle, q.handle); rod(cap, q.cap); rod(side, q.side); rod(lever, q.lever);
          knee.position.set(...q.lever.a);
        });
      }
      continue;
    } else if (p.t === 'grip') {
      const g = add(new THREE.Mesh(cyl(1.4), mat.chrome));
      updates.push((R) => rod(g, gripBar(R, p.mount ? POST_BAR : undefined)));
      if (p.mount === 'post') {
        const caps = [0, 1].map(() => add(new THREE.Mesh(cyl(2, 12), mat.foam)));
        updates.push((R) => {
          const b = gripBar(R, POST_BAR); const ax = v.norm(v.sub(b.b, b.a));
          rod(caps[0], { a: b.a, b: v.add(b.a, v.mul(ax, 3)) }); rod(caps[1], { a: v.sub(b.b, v.mul(ax, 3)), b: b.b });
        });
        // Handle bar on an upright, tied to the bench by a floor rail (lying leg curl).
        const post = add(new THREE.Mesh(cyl(2.2, 12), mat.frame));
        const hub = add(new THREE.Mesh(cyl(2.8, 14), mat.frame));
        const q0 = gripPost(ex, R0, ox);
        if (q0.rail) rod(add(new THREE.Mesh(cyl(1.8, 10), mat.frame)), q0.rail);
        placeBox(add(unitBox(mat.frame)), [q0.post.a[0], 1.5, 0], [1, 0, 0], UP, [12, 3, 22]);
        updates.push((R) => { const q = gripPost(ex, R, ox); rod(post, q.post); rod(hub, q.hub); });
      }
    } else if (p.t === 'cable') {
      const from = pulleyAt(ex, p, ox);
      // The column stands beyond the pulley, away from the athlete.
      const out = ex.view === 'front' ? [0, 0, Math.sign(from[2]) || 1] : [Math.sign(from[0]) || 1, 0, 0];
      cableTower(add, mat, from, out, p.boom || 0);
      const pulley = add(new THREE.Mesh(new THREE.TorusGeometry(4, 1.6, 12, 32), mat.frame)); pulley.position.set(...from);
      // Wheel turned to run in the plane of the cable.
      const toward = flat(v.sub(cablePath(ex, p, R0, from).wire.b, from));
      pulley.lookAt(V3(v.add(from, v.cross(UP, toward))));
      const hub = add(new THREE.Mesh(cyl(1.4), mat.chrome)); hub.quaternion.copy(pulley.quaternion); hub.rotateX(Math.PI / 2); hub.scale.y = 4; hub.position.set(...from);
      const wire = add(new THREE.Mesh(cyl(0.55, 8), mat.cable));
      // `rope`: a rope attachment (face pull, cable crunch): the cable ends at a knot in
      // front of the face and the two tails run to the fists.
      const tails = p.rope ? [1, -1].map(() => add(new THREE.Mesh(cyl(1.15, 10), mat.cable))) : [];
      const knot = p.rope && add(new THREE.Mesh(new THREE.SphereGeometry(2.4, 14, 10), mat.frame));
      updates.push((R) => {
        const c = cablePath(ex, p, R, from);
        rod(wire, c.wire);
        c.tails.forEach((t, i) => rod(tails[i], t));
        if (knot) knot.position.set(...c.knot);
      });
    } else if (p.t === 'pad' && (p.lever || p.hold)) {
      // A roller on the shins. `lever`: carried by an arm pivoting beside the knee (leg
      // extension, leg curls), on the front or back of the shin. `hold`: fixed on posts
      // from the floor (decline bench leg hold-down).
      const rl = add(new THREE.Mesh(new THREE.CapsuleGeometry(ROLLER.r, ROLLER.half * 2, 6, 16), mat.foam)); rl.rotation.x = Math.PI / 2;
      const axle = add(new THREE.Mesh(cyl(1.3, 10), mat.chrome));
      // Outside the legs on the camera's (+Z) side, whichever leg lies there (face down it is the left).
      const zo = Math.max(...['knee1', 'knee-1', 'ankle1', 'ankle-1'].map((k) => R0.J[k][2])) + 13;
      if (p.lever) {
        const fr = leverFrame(ex, p, ox); const { k0 } = fr;
        // The post stands on a floor rail to the nearest bench leg; `plate`: the lever carries
        // a weight plate near its pivot (the machine's load), where it hides nothing that matters.
        const leg = nearestLeg(ex, k0[0], ox);
        if (leg != null) rod(add(new THREE.Mesh(cyl(1.8, 10), mat.frame)), { a: [k0[0], 1.6, zo + 2], b: [leg, 1.6, 0] });
        if (p.plate) {
          const horn = add(new THREE.Mesh(cyl(1.5, 10), mat.chrome));
          const plate = add(new THREE.Mesh(plateGeometry(LEVER_PLATE.r, LEVER_PLATE.thick), mat.plate)); plate.rotation.x = Math.PI / 2;
          updates.push((R) => { const q = leverPlate(p, R, fr); rod(horn, q.horn); plate.position.set(...q.plate.c); });
        }
        const hub = add(new THREE.Mesh(cyl(5, 18), mat.frame)); hub.rotation.x = Math.PI / 2; hub.scale.y = 5; hub.position.set(k0[0], k0[1], zo);
        stretchBetween(add(new THREE.Mesh(cyl(2.4, 12), mat.frame)), [k0[0], 0, zo + 2], [k0[0], k0[1], zo + 2]);
        placeBox(add(unitBox(mat.frame)), [k0[0], 1.5, zo + 2], [1, 0, 0], UP, [26, 3, 10]);
        const arm = add(unitBox(mat.frame, 0.3));
        updates.push((R) => {
          const { c } = shinRoller(p, R);
          const a = [k0[0], k0[1], zo]; const b = [c[0], c[1], zo];
          placeBox(arm, v.lerp(a, b, 0.5), v.sub(b, a), [0, 0, 1], [v.len(v.sub(b, a)) + 6, 4.4, 3]);
          rl.position.set(...c); stretchBetween(axle, [c[0], c[1], ROLLER.half], b);
        });
      } else {
        const { c } = shinRoller(p, R0);
        rl.position.set(...c); stretchBetween(axle, [c[0], c[1], -zo], [c[0], c[1], zo]);
        for (const z of [-zo, zo]) stretchBetween(add(new THREE.Mesh(cyl(2.2, 12), mat.frame)), [c[0], 0, z], [c[0], c[1], z]);
        // A floor bar joins the two uprights and a rail ties it to the nearest bench leg.
        rod(add(new THREE.Mesh(cyl(1.8, 10), mat.frame)), { a: [c[0], 1.6, -zo], b: [c[0], 1.6, zo] });
        const leg = nearestLeg(ex, c[0], ox);
        if (leg != null) rod(add(new THREE.Mesh(cyl(1.8, 10), mat.frame)), { a: [c[0], 1.6, 0], b: [leg, 1.6, 0] });
      }
      continue;
    } else if (p.t === 'pecdeck') {
      // Pec deck: arm pads hang from swing arms that turn about upright axes above the
      // shoulders; the axes hang from a beam carried by a column behind the seat back.
      const fr = pecDeckFrame(ex, ox); const { top, piv, bx } = fr;
      stretchBetween(add(new THREE.Mesh(cyl(2.4, 12), mat.frame)), v.add(piv[1], [0, 5, 6]), v.add(piv[-1], [0, 5, -6]));
      placeBox(add(unitBox(mat.frame, 0.12)), [bx, (top + 5) / 2, 0], [1, 0, 0], UP, [7, top + 5, 9]);
      stretchBetween(add(new THREE.Mesh(cyl(2.4, 12), mat.frame)), [bx, top + 5, 0], [piv[1][0], top + 5, 0]);
      for (const s of [1, -1]) {
        const hub = add(new THREE.Mesh(cyl(3.4, 14), mat.frame)); hub.scale.y = 8; hub.position.set(...v.add(piv[s], [0, 2, 0]));
        const arm = add(new THREE.Mesh(cyl(1.9, 12), mat.frame));
        const drop = add(new THREE.Mesh(cyl(1.6, 10), mat.frame));
        const pad = add(unitBox(mat.pad, 0.3));
        updates.push((R) => {
          const q = pecPad(R, s, fr);
          box(pad, q.pad); rod(arm, q.arm); rod(drop, q.drop);
        });
      }
      continue;
    } else if (p.t === 'hacksled') {
      // Hack squat sled: back pad, shoulder pads and handles ride the rails with the athlete.
      const backPad = add(unitBox(mat.pad, 0.2));
      const parts = [1, -1].map(() => ({ sp: add(unitBox(mat.pad, 0.35)), plate: add(unitBox(mat.frame, 0.2)), handle: add(new THREE.Mesh(cyl(1.5, 12), mat.knurl)), stem: add(new THREE.Mesh(cyl(1.6, 10), mat.frame)) }));
      updates.push((R) => {
        const h = hackSled(p, R);
        box(backPad, h.back);
        h.sides.forEach((q, i) => {
          const { sp, plate, handle, stem } = parts[i];
          box(sp, q.pad);
          placeBox(plate, v.lerp(q.plate.a, q.plate.b, 0.5), v.sub(q.plate.b, q.plate.a), [0, 0, 1], [v.len(v.sub(q.plate.b, q.plate.a)) + 6, 9, 2.5]);
          rod(handle, q.handle); rod(stem, q.stem);
        });
      });
      continue;
    } else if (p.t === 'pad') {
      const pad = add(new THREE.Mesh(new THREE.CapsuleGeometry(5.5, 22, 6, 16), mat.foam)); pad.rotation.x = Math.PI / 2;
      updates.push((R) => {
        const c = p.at === 'knee' ? v.lerp(R.J.knee1, R.J['knee-1'], 0.5) : v.lerp(R.J.ankle1, R.J['ankle-1'], 0.5);
        pad.position.set(c[0], c[1] - (p.dy || 0), 0);
      });
    } else if (p.t === 'seat') {
      const seat = add(new THREE.Mesh(new RoundedBoxGeometry(1, 1, 1, 3, 0.06), mat.pad));
      const back = p.back && add(new THREE.Mesh(new RoundedBoxGeometry(1, 1, 1, 3, 0.1), mat.pad));
      updates.push((R) => {
        const h = Math.max(4, R.J.hip[1] - 8);
        seat.scale.set(p.depth || 34, h, 34); seat.position.set(R.J.hip[0] + (p.dx || 0), h / 2, 0);
        if (back) { const top = R.J.neck[1] - 4; back.scale.set(6, top - h, 30); back.position.set(R.J.hip[0] - 13, (top + h) / 2, 0); }
      });
    } else if (p.t === 'sled') {
      const sled = add(new THREE.Mesh(new RoundedBoxGeometry(3, 36, 40, 2, 1), mat.frame));
      updates.push((R) => { const c = v.lerp(R.J.toe1, R.J['toe-1'], 0.5); sled.position.set(c[0] + 2, c[1], 0); sled.rotation.z = -((p.angle - 90) * Math.PI) / 180; });
    }
  }
  return (R) => updates.forEach((u) => u(R));
}

/* ── Camera ───────────────────────────────────────────────────────────── */
export function framing(ex) {
  const pts = [];
  for (const t of [0, 0.5, 1]) { const R = rig(ex, t, 0); pts.push(...Object.values(R.J)); }
  const min = [0, 1, 2].map((i) => Math.min(...pts.map((p) => p[i])));
  const max = [0, 1, 2].map((i) => Math.max(...pts.map((p) => p[i])));
  const ox = ex.view === 'front' ? 150 : (min[0] + max[0]) / 2;
  // Head top sits ~20 above the head joint; keep it in frame.
  // Head top sits ~22 above the head joint: keep it, and the chips over it, in frame.
  return { ox, cy: (min[1] + max[1] + 22) / 2, size: Math.max(max[0] - min[0], max[1] - min[1] + 34, 100) };
}

export function defaultView(ex) {
  if (ex.cam) return ex.cam;
  const lying = Math.abs(Math.sin((ex.A.torso * Math.PI) / 180)) < 0.6;
  const f0 = ex.focus[0];
  const back = BACK_MUSCLES.has(f0.split('.')[0]) || f0 === 'shoulders.rear';
  if (lying) {
    // Lying face up, the front of the body faces the sky; face down, the back does.
    const chest = rig(ex, 0, 0).bones.find((b) => b.key === 'chest');
    const supine = chest.f[1] > 0;
    if (supine === back) return { az: back ? 100 : 62, el: 6 }; // target underneath: look from low down
    // Illustration angle: from the side at the foot end, a little above — the whole body,
    // the bench and both plates in view, the working muscles facing the camera.
    if (f0.startsWith('chest')) return { az: 60, el: 22 };
    return { az: back ? 115 : 62, el: 24 };
  }
  if (ex.view === 'front') return { az: back ? 160 : 14, el: 10 };
  // Three-quarter views: far enough round to see the target muscle face-on, close enough
  // to the side to read the movement.
  const AZ = { biceps: 40, chest: 48, quads: 50, abs: 50, shoulders: 45, rear: 135, calves: 130, lats: 138, traps: 145, triceps: 125, glutes: 128, hamstrings: 128, lowerback: 122 };
  return { az: AZ[f0 === 'shoulders.rear' ? 'rear' : f0.split('.')[0]] ?? (back ? 130 : 58), el: 12 };
}
