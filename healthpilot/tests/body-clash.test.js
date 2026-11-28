import { describe, expect, it } from 'vitest';
import { EXERCISES } from '../src/data/exercises.js';
import { analyse } from '../tools/body/clash.mjs';

/*
 * No exercise may show body parts passing through each other, through
 * equipment or through the floor. Uses the real skinned body (tools/body/clash.mjs):
 *   - limb/trunk overlap is measured above a standing pose where the arms rest on the
 *     ribs; up to ~20 shared voxels is skin contact (thighs on the belly in a deep squat).
 *   - benches, seats and pads must not cut into the body by 1 unit or more.
 *   - nothing sinks more than 4 units into the floor.
 *   - dumbbell plates never pass through the hand holding them or the body; up to
 *     6 skin points inside a plate is a light touch (plate brushing the thigh).
 *   - machine parts that move with the body (src/lib/equipment.js): rollers and pads
 *     may touch the skin but not sink 1 unit into it; cables, ropes, bars and press
 *     levers never cross the skin except inside the fists holding them.
 *   - a bar, cable bar or dumbbell handle lies in the fist's grip: along the knuckle line
 *     (within 20°), through the grip point (within 2) and never through the palm or the
 *     back of the hand (no palm points inside the bar).
 */
const CONTACT = 20;
const DB_TOUCH = 6;

describe('no body parts crossing', () => {
  for (const ex of EXERCISES) {
    it(ex.id, () => {
      const r = analyse(ex, 8);
      const body = Object.entries(r.body).filter(([, w]) => w.c > CONTACT).map(([k, w]) => `${k} +${w.c} at t=${w.t}`);
      const props = Object.entries(r.props).filter(([, p]) => p.depth >= 1).map(([k, p]) => `equipment ${k} ${p.depth} deep at t=${p.t}`);
      const floor = r.floor.depth > 4 ? [`${r.floor.depth} below the floor at t=${r.floor.t}`] : [];
      const dbs = Object.entries(r.dumbbells).filter(([, w]) => w.c > DB_TOUCH).map(([k, w]) => `dumbbell through ${k} (${w.c} points) at t=${w.t}`);
      const pads = Object.entries(r.pads).filter(([, p]) => p.depth >= 1).map(([k, p]) => `machine ${k} ${p.depth} deep at t=${p.t}`);
      const rods = Object.entries(r.rods).map(([k, h]) => `${k} through the skin at t=${h.t}`);
      const grips = Object.entries(r.grips).filter(([, g]) => g.angle > 20 || g.off > 2 || g.palm > 0)
        .map(([k, g]) => `bar through ${k} (${g.angle}° off the knuckles, ${g.off} off the grip, ${g.palm} palm points) at t=${g.t}`);
      expect([...body, ...props, ...dbs, ...pads, ...rods, ...grips, ...floor], 'run: node tools/body/clash-report.mjs ' + ex.id).toEqual([]);
    });
  }
}, 120000);
