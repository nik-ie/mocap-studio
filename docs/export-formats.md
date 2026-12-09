# Choosing export formats

The hackathon app saved motion as its own JSON (MediaPipe landmarks per frame), which nothing
else can read. This note records which interchange formats exist for motion capture, which we
export, and why.

## What's out there

| Format | What it stores | Open? | Read by |
|---|---|---|---|
| **BVH** (Biovision Hierarchy) | A joint hierarchy with rest offsets, then per-frame root position + joint rotations (Euler angles) | Plain text, de facto standard | Blender (built in: File › Import › Motion Capture), MotionBuilder, Maya, Houdini, Cascadeur, iClone, Unity/Unreal via importers and retargeting tools |
| **C3D** | 3D point (marker) trajectories, plus optional analog channels and metadata | Open binary spec ([c3d.org](https://www.c3d.org)) | Vicon, Qualisys, OptiTrack, Motion Analysis, Mokka, Visual3D, OpenSim, MATLAB/Python (ezc3d, c3d) |
| FBX | Full scenes: meshes, skeletons, animation | Proprietary (Autodesk SDK) | Nearly every DCC and game engine |
| glTF 2.0 | Scenes with skinned meshes and animation | Open (Khronos) | Blender, three.js, Babylon, Unity/Unreal via plugins |
| TRC | Marker trajectories as text | Open | OpenSim |

Commercial markerless tools land in the same place: Rokoko Studio exports FBX, BVH, CSV and C3D;
OptiTrack Motive exports BVH (skeleton only) and C3D (markers).

## What we export

- **BVH — the main format.** It's what "motion capture file" means to animators, Blender reads
  it with no add-ons, and it carries exactly what a markerless system can measure: joint
  rotations on a skeleton. Our rig uses Mixamo-style bone names (`Hips`, `Spine`, `LeftArm`,
  `LeftHandIndex1`, …) so retargeting tools map it to other characters automatically.
- **C3D — for analysis and re-solving.** It keeps every tracked landmark (33 body + 21 per hand)
  unaltered, which is what biomechanics tools and optical-mocap pipelines expect, and lets other
  software fit its own skeleton.
- **JSON** — the take as tracked, to load back into Mocap Studio.

Not exported:

- **FBX** needs Autodesk's proprietary SDK. Import the BVH into Blender and export FBX from
  there if a tool needs it (the usual route for Unity and Unreal).
- **glTF** would need a mesh and skin weights to be useful; BVH covers the skeleton-animation
  case. It would be the natural next format if we add a skinned character.

## How the BVH is made

MediaPipe gives joint *positions*, but BVH stores *rotations*, so each take is solved onto a rig
(`src/vision_hackathon/mocap/`):

1. **Resample** to a fixed rate (live tracking is uneven); bridge gaps up to 0.5 s.
2. **Recover travel.** MediaPipe's world landmarks are centred on the hips, so the performer
   never moves. Knowing the camera's field of view, the hip position that makes the 3D landmarks
   project onto the 2D ones is a small linear least-squares solve per frame.
3. **Smooth** with a zero-phase Gaussian, so there's no lag.
4. **Build the rig** in a T-pose with the performer's median bone lengths.
5. **Solve rotations.** Each joint's frame comes from landmarks: an axis along the bone, plus a
   second axis for twist (elbow bend plane, knuckle line, palm normal…). The same function run
   on the rest pose gives the rest frame, so global rotation = measured · restᵀ.
6. **Write** ZXY Euler channels, unwrapped so angles don't jump ±360° between frames.

This is checked against known poses in `tests/test_mocap.py`, and against Blender itself:
importing an exported BVH with Blender's own importer puts every joint within 0.25 mm of where
the app's preview draws it (the difference is the 4-decimal rounding in the file).

## Using the files

**Blender:** File › Import › Motion Capture (.bvh). Exports in centimetres need *Scale 0.01*;
or choose metres when exporting. Leave *Forward* −Z and *Up* Y (the defaults). To drive your
own character, retarget with Blender's add-ons (e.g. Rokoko's free retargeting add-on, Auto-Rig
Pro) — the Mixamo bone names map automatically.

**Unity / Unreal:** import the BVH into Blender and export FBX, then set the rig as Humanoid
(Unity) or retarget with IK Retargeter (Unreal).

**C3D:** open in Mokka to view trajectories; OpenSim, Visual3D or ezc3d for analysis.
Coordinates are millimetres, Z up; points not seen in a frame are flagged invalid (residual −1).
