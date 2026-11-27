import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { unpackBody } from '../src/components/bodyModel.js';
import { mapMuscles, PROXY } from '../src/components/muscleMap.js';
import { EXERCISES } from '../src/data/exercises.js';

/*
 * The illustration's muscle layout (src/components/muscleMap.js) on the real body:
 * every muscle an exercise paints red must exist on both sides of the body (or, for a
 * muscle that lies under another, the one over it: PROXY), and the layout must be
 * left/right symmetric.
 */
const meta = JSON.parse(readFileSync(new URL('../public/body/body.json', import.meta.url), 'utf8'));
const bin = readFileSync(new URL('../public/body/body.bin', import.meta.url));
const d = unpackBody(meta, bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength));
const map = mapMuscles(meta, d.position, d.skinIndex, d.skinWeight);
const n = meta.vertexCount;

/** Vertex count per head and side. */
const count = {};
for (let i = 0; i < n; i += 1) {
  if (map.head[i] < 0 || Math.abs(d.position[i * 3 + 2]) < 0.5) continue; // midline vertices belong to neither side
  const k = `${meta.heads[map.head[i]]}:${d.position[i * 3 + 2] >= 0 ? 'L' : 'R'}`;
  count[k] = (count[k] || 0) + 1;
}
const heads = (ex) => [...ex.focus, ...ex.helpers].flatMap((h) => (h.includes('.') ? [h] : meta.heads.filter((x) => x.split('.')[0] === h)));

describe('illustration muscle map', () => {
  it('paints every head an exercise targets, on both sides', () => {
    const missing = new Set();
    for (const ex of EXERCISES) {
      for (const h of heads(ex)) for (const s of ['L', 'R']) if (!((count[`${PROXY[h] || h}:${s}`] || 0) >= 5)) missing.add(`${h}:${s} (${ex.id})`);
    }
    expect([...missing]).toEqual([]);
  });

  it('is symmetric left to right', () => {
    const off = meta.heads.filter((h) => {
      const l = count[`${h}:L`] || 0; const r = count[`${h}:R`] || 0;
      return Math.abs(l - r) > Math.max(4, 0.12 * Math.max(l, r));
    });
    expect(off).toEqual([]);
  });

  it('keeps the outline groups few enough for the 8-colour border shader', () => {
    expect(map.groups.length).toBeLessThan(40);
    expect(map.groups[0]).toBe('none');
  });
});
