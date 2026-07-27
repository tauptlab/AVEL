# ONVIF Scene Description adapter profile

The AVEL 0.1 ONVIF adapter converts the object layer of ONVIF Analytics Scene
Description XML into evidence-grounded AVEL records. It is based on the
[ONVIF Analytics Service Specification 26.06](https://www.onvif.org/specs/2606/ONVIF-Analytics-Service-Spec-v2606.pdf).

## Supported input

- Namespace-prefix-independent `Frame` discovery.
- `Frame/@UtcTime`.
- Frame and object appearance `Transformation`.
- `Object/@ObjectId`.
- `Appearance/Shape/BoundingBox`.
- Both `Class/Type[@Likelihood]` and legacy
  `Class/ClassCandidate/{Type,Likelihood}` forms.
- `Behaviour/Idle` and `Behaviour/Removed`.
- `SceneImageRef`.

The stateful `OnvifAvelAdapter` can consume consecutive XML chunks while keeping
sequence numbers and entity declarations stable.

## Mapping

| ONVIF | AVEL |
| --- | --- |
| Input source | One `stream` declaration |
| Frame | One `evidence` record |
| First ObjectId occurrence | One `entity` declaration |
| Object appearance in a frame | One `observe` assertion |
| BoundingBox | Top-left normalized AVEL `bbox_2d` |
| Class candidates | Namespaced observation attributes and confidence |
| Idle / Removed | `onvif/idle` / `onvif/removed` attributes |

When `SceneImageRef` is absent, the adapter emits a stable logical URN that
identifies the ONVIF frame by stream, UTC time, and adapter frame index. A host
application may provide an evidence URI factory to produce retrievable URLs.

## Coordinate conversion

ONVIF scene coordinates use a centered axis with positive Y pointing upward.
The adapter composes frame and appearance scale/translation transforms, then
converts the result to AVEL's top-left `[x, y, width, height]` convention:

```text
x = (left + 1) / 2
y = (1 - top) / 2
width = (right - left) / 2
height = (top - bottom) / 2
```

Coordinates outside the frame are preserved and reported as a warning rather
than silently clipped.

## Current limitations

- ONVIF 26.06 `AspectRatioTransformation` is detected but not applied.
- Object trees, split/merge tracking, polygons, colors, face/body descriptors,
  vehicle details, and sensor data are not converted.
- ONVIF rule events and MQTT JSON payloads are not converted.
- The adapter does not fetch video or image evidence.

Unsupported content remains in the source XML; the adapter does not claim a
lossless ONVIF round trip.
