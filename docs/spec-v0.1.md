# AVEL 0.1 Specification

Status: frozen record schema; implementation profile under development

AVEL (Agent-oriented Video Event Language) is an append-only semantic event
format for AI agents that consume live video analytics. This document defines
the 0.1 data model and stream semantics.

The key words MUST, MUST NOT, REQUIRED, SHOULD, SHOULD NOT, and MAY are to be
interpreted as normative requirements.

## 1. Design boundary

AVEL 0.1 models semantic outputs of video analysis. It does not encode pixels,
transport video, prescribe a universal ontology, or define how observations are
inferred.

The initial profile targets fixed-camera analytics with UTC timestamps and 2D
bounding boxes. Other sensors, media clocks, 3D geometry, and domain ontologies
are deferred.

## 2. Serialization

An AVEL stream is UTF-8 JSON Lines. Each non-empty line MUST contain exactly one
JSON object conforming to `schema/avel-0.1.schema.json`.

Records are immutable. Corrections MUST be expressed by appending a `revise`
record; producers MUST NOT rewrite an earlier record in place.

## 3. Common envelope

Every record contains:

| Field | Meaning |
| --- | --- |
| `avel` | Format version. MUST be `"0.1"`. |
| `kind` | One of the seven record kinds. |
| `record_id` | Globally unique immutable record identifier. |
| `stream_id` | Stream to which the record belongs. |
| `sequence` | Non-negative sequence assigned within that stream. |
| `event_time` | RFC 3339 UTC time at which the represented fact occurred. |
| `producer` | Name and version of the component that emitted the record. |

`ingest_time` MAY record when AVEL received the record. It is distinct from
`event_time`. Consumers MUST use `event_time` for temporal reasoning and MAY use
`ingest_time` to measure delay.

Sequence numbers MUST be unique inside a stream. They SHOULD increase, but a
consumer MUST tolerate lower sequence numbers arriving late. Duplicate
`record_id` or `(stream_id, sequence)` pairs are semantic errors.

## 4. Record kinds

### 4.1 `stream`

Declares a video stream and its optional source URI, dimensions, and frame rate.
A stream declaration SHOULD appear before records that reference it, but
consumers MAY buffer out-of-order declarations.

### 4.2 `entity`

Declares a stable semantic identity such as a person, vehicle, object, or zone.
`entity_id` remains stable while the producer believes observations refer to the
same real-world entity.

An entity type is an open vocabulary string. Domain profiles SHOULD publish
their vocabulary rather than extending the core schema.

### 4.3 `evidence`

Declares retrievable source evidence: a frame, clip, image, audio clip, or model
output. The URI SHOULD be immutable or content-addressed. A SHA-256 digest MAY
be included.

### 4.4 `observe`

Records directly observed attributes or geometry for one entity. An observation
MUST carry at least one evidence reference and MUST contain attributes,
geometry, or both.

Observations describe evidence, not conclusions. A producer SHOULD use `event`
for inferred situations such as `possible_fall`.

For `bbox_2d`, `xywh` is `[x, y, width, height]` with a top-left origin.
`normalized` coordinates use the interval `[0, 1]`; `image` coordinates use
pixels in the referenced source frame.

### 4.5 `relation`

Asserts or ends a named relation between two declared entities. `relation_id`
groups the `assert` and `end` phases of the same relation.

### 4.6 `event`

Represents a semantically meaningful occurrence. `event_id` groups the
`start`, `update`, and `end` records of a durative event. `instant` represents an
event without a modeled duration.

`status` distinguishes `tentative` inference from `confirmed` inference.
Participants are role-to-entity mappings such as `subject`, `object`, or
`vehicle`.

### 4.7 `revise`

Changes the effective interpretation of an earlier assertion while preserving
history:

- `confirm`: promote the target assertion to confirmed.
- `retract`: mark the target assertion as unsupported.
- `supersede`: replace the target with another record.

`supersede` MUST include `replacement_record_id`, and the replacement MUST be
another assertion record. Other actions MUST NOT include it. A revision MAY
arrive before its target; a streaming runtime SHOULD retain it as pending until
the target arrives.

## 5. Evidence and confidence

`observe`, `relation`, and `event` records MUST reference at least one evidence
record. References MAY resolve after the assertion arrives.

`confidence`, when present, is in the closed interval `[0, 1]`. Confidence is a
producer claim, not a globally calibrated probability. Consumers SHOULD compare
confidence only when producer semantics are compatible.

## 6. State projection

An AVEL log is the source of truth. Current state is a projection:

1. Validate every record.
2. Preserve arrival order and `event_time`.
3. Resolve identities and evidence references.
4. Apply revisions to target record dispositions.
5. Select the latest effective entity, relation, and event state.

The projection MUST preserve the record history used to derive its result.

## 7. Extensibility

Core records are strict and reject unknown top-level fields. Domain-specific
values belong in `attributes`, event types, relation predicates, and entity
types. Attribute names SHOULD use a namespace when interoperability matters,
for example `retail.example/queue_position`.

## 8. Privacy and security

AVEL can expose sensitive locations, identities, and media. Implementations
SHOULD enforce access control on evidence URIs, avoid credentials in serialized
records, and apply retention policies independently to semantic records and raw
media.

## 9. Conformance

- A conforming producer emits schema-valid records and unique IDs/sequences.
- A conforming consumer validates records and preserves unknown vocabulary
  values inside defined extension points.
- A conforming runtime implements append-only revision semantics and exposes
  unresolved references rather than silently inventing missing state.
