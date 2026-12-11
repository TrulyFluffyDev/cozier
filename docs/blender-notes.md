# How Blender models things: notes for Cozier's Model tab

Notes from five written tutorials and the Blender manual. (Read as text: video can't be watched from here.)
The Model tab is built from the shortlist at the end, and nothing else.

## What I read

| | Tutorial | What it builds |
|---|---|---|
| T1 | [Low poly ninja, part 1](https://design.tutsplus.com/tutorials/creating-a-low-poly-ninja-game-character-using-blender-part-1--cg-16132) | A 1,200-face game character, in 45+ steps |
| T2 | [Low polygon sword](https://gamefromscratch.com/blender-howto-model-a-low-polygon-sword/) | A weapon as one mesh |
| T3 | [Hard surface modeling](https://rays-blender.netlify.app/lesson_29_hard_surface_modeling) | A mechanical prop, with modifiers |
| T4 | [Advanced modeling](https://blenderbeginner.readthedocs.io/en/latest/lessons/lesson3.html) | Sci-fi containers, by cutting shapes |
| T5 | [Character from a cube](https://www3.cs.stonybrook.edu/~tony/intromm/Modeling/Box_Modeling,_Part_1.html) | Box modeling from reference pictures |

Manual pages: loop cut, bevel, inset, bridge edge loops, symmetrize, select loops, proportional editing,
snapping, modifiers (introduction, mirror, array, bevel, solidify, subdivision surface, boolean, screw,
simple deform).

## How the work goes

1. **Start from a picture.** T1 and T5 put a drawing behind the model first, and look at it straight from the
   front or side, with no perspective, so sizes can be matched by eye.
2. **Start from a simple shape** (cube, or an 8-sided cylinder) and only model **half** of it. A Mirror
   modifier makes the other half live (T1, T2, T3, T5). "Clipping" keeps the middle points on the middle line.
3. **Pick a whole ring, extrude, scale, repeat.** A leg, an arm and a blade are all made this way (T1, T2).
   Alt+click picks the ring. This is the most repeated action in T1.
4. **Loop cuts** add a ring where detail is needed: elbows, knees, a blade's edge. The wheel sets how many.
5. **Keys while moving:** G, R or S, then X, Y or Z to keep to one direction, then a number. `S Z 0` flattens
   a ring (T2); T1 scales on a single axis all the time.
6. **Round it off at the end:** bevel hard edges, smooth organic shapes with subdivision.

## Ideas worth keeping

- **Modifiers are a list of live effects.** The mesh you edit stays small and simple. Each effect changes the
  result of the one above it, can be switched off, and is only made permanent with Apply.
- **Order matters.** Mirror, Array, Solidify, Boolean, Bevel, Subdivision (T3).
- **Bevel by angle.** Only corners sharper than about 30° are rounded, so flat areas stay untouched. Nothing
  real has a perfectly sharp edge, so a small bevel makes props look finished (T3, manual).
- **Subdivision needs a way to keep some edges hard.**
- **Boolean = cut with another shape.** The cutter stays a separate, see-through object you can keep moving
  (T4). Meshes should be closed.
- **Soft moves.** Proportional editing drags nearby points along, less the farther away they are. The wheel
  changes how far it reaches.
- **Bridge** joins two rings with a tube, or makes a hole through a solid.
- **Colors per face** (material slots) give a low poly model its detail without textures (T4).

## What to leave out

Sculpting, UV maps, nodes, rendering, retopology, weights and the dozens of options on each tool. Each tool
here gets one or two settings.

## Shortlist

| Feature | Seen in | Already there? |
|---|---|---|
| Extrude, inset, merge, fill, subdivide, box select, see-through | T1, T2, T5 | Yes |
| Modifier list: on/off, reorder, apply | T1 to T5 | **Add** |
| Mirror, Array, Thickness, Cut / join, Bevel, Smooth | T1 to T5 | **Add** |
| Bend, twist and taper | T2 (bend), manual | **Add** |
| Pick a whole ring (Alt+click) | T1 | **Add** |
| G / R / S with X Y Z lock and typed numbers | T1, T2 | **Add** |
| Loop cut on whatever you point at, wheel for more cuts | T1, T2, manual | **Add** |
| Bevel picked edges, wheel for rounder | T2, manual | **Add** |
| Bridge two rings | T5 (welding a hand on), manual | **Add** |
| Soft move with adjustable reach | Manual | **Add** |
| Color per face | T4 | **Add** |
| Reference picture, and flat front / side / top views | T1, T5 | **Add** |
