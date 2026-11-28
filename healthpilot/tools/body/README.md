# 3-D body

`public/body/body.{bin,json}` is the athlete in the exercise viewer: the MakeHuman base mesh
(CC0 1.0, https://github.com/makehumancommunity/makehuman) shaped into a young athletic man,
skinned to the exercise rig's 17 bones, with closed fists, a palms-flat morph for push-ups,
painted shorts/hair/eyes, baked cavity shading, and the muscle head under each skin vertex
(from the atlas in `atlas/`, see `../anatomy/README.md`).

```bash
python -m venv .venv && .venv/bin/pip install numpy scipy
# MakeHuman assets (CC0): makehuman/data/3dobjs/base.obj, rigs/default.mhskel, rigs/default_weights.mhw,
# and these targets into <mh>/t/: macrodetails/{african,asian,caucasian}-male-young.target,
# macrodetails/universal-male-young-maxmuscle-averageweight.target
.venv/bin/python build_body.py --mh <mh> --atlas atlas --out ../../public/body
```

The exercise viewer draws this body in a fitness-illustration style (`src/components/illusBody.js`): the muscle
layout comes from `src/components/muscleMap.js` (shapes described around the limb bones and the torso), each muscle
gets a smooth ink border, the working muscle is painted red with fibre lines. `/tools/body/illus.html?ex=bench-press&t=key`
previews it (`&dbg=2` colours every muscle group, `&views=def,0:14,90:14` renders several camera angles).

Then regenerate the exercise thumbnails and body-map images:

```bash
node tools/body/save-server.mjs             # writes into public/thumbs and public/body
npm run dev                                  # then open /tools/body/render-assets.html
```

Bump `CACHE` in `public/sw.js` afterwards (these files are not content-hashed).

Checks: `node tools/body/clash-report.mjs [id…]` lists limbs crossing the body, equipment
cutting into it, machine pads sinking into it, cables, ropes, bars or levers passing through the
skin, bars or handles that do not lie in the fist (along the knuckle line, through the grip point,
clear of the palm), and anything sinking through the floor; `tests/body-clash.test.js` enforces it. The moving
machine parts (lever rollers, pec-deck arms, hack-squat sled, chest-press arms, cables) are placed
by `src/lib/equipment.js`, which both the scene and the check use.
`/tools/body/preview.html?ex=all` renders a contact sheet of every exercise.
