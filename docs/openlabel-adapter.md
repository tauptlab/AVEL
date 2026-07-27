# ASAM OpenLABEL adapter profile

The AVEL 0.1 OpenLABEL adapter converts camera-oriented ASAM OpenLABEL 1.0.0
JSON into evidence-grounded AVEL records. The profile follows the official
[ASAM OpenLABEL 1.0.0 specification](https://www.asam.net/fileadmin/Standards/OpenLABEL/ASAM_OpenLABEL_BS_V1-0-0.html)
and its published
[JSON Schema](https://openlabel.asam.net/V1-0-0/schema/openlabel_json_schema.json).

## Supported input

- `metadata/schema_version` equal to `1.0.0`.
- Zero or one selected camera in `streams`.
- Camera URI and pinhole/fisheye image dimensions.
- Integer-indexed `frames`.
- RFC 3339 frame timestamps.
- Frame/object references and top-level object declarations.
- `object_data/bbox` in center-based `[x, y, width, height]` form.
- Boolean, numeric, text, and scalar-vector object attributes.
- Bounding-box `score` or `confidence` attributes.

When timestamps are absent or numeric, callers may provide `startTime` and
`frameRate`. The adapter then derives a frame time as:

```text
event_time = start_time + frame_number / frame_rate
```

Multiple camera streams require an explicit `streamUid`; the adapter does not
guess which camera produced a 2D annotation.

## Mapping

| OpenLABEL | AVEL |
| --- | --- |
| Selected camera stream | One `stream` declaration |
| Frame | One `evidence` record |
| First frame reference to an object UID | One `entity` declaration |
| Frame object data | One `observe` assertion |
| Object type and name | Entity type and name |
| `bbox` | Top-left image-space AVEL `bbox_2d` |
| Scalar element data | Namespaced `openlabel/*` attributes |
| `score` / `confidence` | Observation confidence |

OpenLABEL defines `bbox` as center-based coordinates. AVEL uses a top-left
origin, so the adapter converts:

```text
left = center_x - width / 2
top = center_y - height / 2
```

The 0.1 profile treats these values as image coordinates and preserves
out-of-frame boxes. It does not normalize by camera dimensions.

## Current limitations

- Actions, events, relations, contexts, and tags are diagnosed but not
  converted.
- Cuboids, rotated boxes, polylines, points, images, matrices, meshes, and
  coordinate-system transforms are diagnosed but not converted.
- Only the first `bbox` for an object in a frame becomes AVEL geometry.
- The adapter validates the required conversion profile, not every constraint
  in the complete OpenLABEL JSON Schema.
- The adapter does not fetch the media referenced by a stream.

Unsupported content remains in the source JSON. The adapter does not claim a
lossless OpenLABEL round trip.
