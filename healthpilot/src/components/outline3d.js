/**
 * Ink outlines, like the line art of an anatomy illustration ("inverted hull"):
 * each mesh is drawn a second time, back faces only, in dark ink and pushed out
 * along its normals. Where the real surface turns away from the camera — the
 * silhouette and the edge of every muscle that overlaps another — a thin line shows.
 *
 * The push is made in view space and scaled by depth, so the line keeps about the
 * same width in pixels however close the camera is.
 */
import * as THREE from 'three';

export const OUTLINE_COLOR = '#262b33';
/** Line width as a fraction of view depth: ≈ px × 2·tan(fov/2) / screen height. */
export const outlineWidth = { value: 0.0017 };

/** Ink material; `keep`: honour the body's aKeep attribute (the clay cap shows only some skin). */
export function outlineMaterial({ keep = false, inkW = false } = {}) {
  // Pushed back in depth a little, so the ink doesn't poke through creases (mouth, fingers).
  const m = new THREE.MeshBasicMaterial({ color: OUTLINE_COLOR, side: THREE.BackSide, polygonOffset: true, polygonOffsetFactor: 2, polygonOffsetUnits: 6 });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uOutline = outlineWidth;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
        uniform float uOutline;${keep ? '\n        attribute float aKeep; varying float vKeep;' : ''}${inkW ? '\n        attribute float aInkW;' : ''}`)
      .replace('#include <project_vertex>', `#include <project_vertex>
        #ifdef USE_SKINNING
          vec3 hpN = normalize(normalMatrix * objectNormal);
        #else
          vec3 hpN = normalize(normalMatrix * normal);
        #endif
        mvPosition.xyz += hpN * uOutline * max(1.0, -mvPosition.z)${inkW ? ' * aInkW' : ''};
        gl_Position = projectionMatrix * mvPosition;${keep ? '\n        vKeep = aKeep;' : ''}`);
    if (keep) {
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying float vKeep;')
        .replace('void main() {', 'void main() {\n  if (vKeep <= 0.5) discard;');
    }
  };
  m.customProgramCacheKey = () => `hp-outline-${keep ? 'keep' : 'all'}${inkW ? '-w' : ''}`;
  return m;
}

/**
 * Outline for a skinned mesh, sharing its geometry and skeleton so it follows every pose.
 * `hideGroup(i)`: geometry groups to leave unlined (see-through muscles would show the ink through them).
 */
export function outlineSkinned(src, skeleton, { keep = false, hideGroup = null, inkW = false } = {}) {
  const ink = outlineMaterial({ keep, inkW });
  const none = new THREE.MeshBasicMaterial({ visible: false });
  const groups = src.geometry.groups;
  const mats = hideGroup && groups.length ? groups.map((g, i) => (hideGroup(i) ? none : ink)) : ink;
  const mesh = new THREE.SkinnedMesh(src.geometry, mats);
  mesh.bind(skeleton, new THREE.Matrix4());
  if (src.morphTargetInfluences) mesh.morphTargetInfluences = src.morphTargetInfluences;
  mesh.frustumCulled = false;
  mesh.renderOrder = -1;
  return { mesh, dispose: () => { ink.dispose(); none.dispose(); } };
}

/** Outlines on every mesh in a group (the equipment). Returns a dispose function. */
export function outlineGroup(group) {
  const ink = outlineMaterial();
  const meshes = [];
  group.traverse((o) => { if (o.isMesh && !o.userData.ink && o.material?.visible !== false) meshes.push(o); });
  for (const o of meshes) {
    const h = new THREE.Mesh(o.geometry, ink);
    h.userData.ink = true;
    o.add(h);
  }
  return () => ink.dispose();
}
