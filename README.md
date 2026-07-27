# AVEL

**Agent-oriented Video Event Language**

AVEL is an evidence-grounded semantic intermediate language for streaming video
agents. It converts observations, relationships, and events into an append-only
JSONL stream that agents can validate, remember, revise, and trace back to source
evidence.

AVEL 0.1 is an early, deliberately narrow foundation for fixed-camera analytics.
It is not a video codec, a Video-LLM, or a replacement for ONVIF/OpenLABEL.

## 0.1 goals

- A compact, canonical JSONL record format.
- Seven record kinds: `stream`, `entity`, `observe`, `relation`, `event`,
  `evidence`, and `revise`.
- First-class time, producer provenance, confidence, and evidence references.
- Append-only confirmation, retraction, and supersession.
- A strict JSON Schema, a TypeScript validator, a state runtime, and a CLI.
- Source adapters for ONVIF Scene Description and ASAM OpenLABEL 1.0.0.
- A common adapter representation and latency benchmark.

## Quick start

Requires Node.js 20 or later.

```bash
npm install
npm test
npm run build
node dist/src/cli.js validate examples/camera.avel.jsonl
node dist/src/cli.js inspect examples/camera.avel.jsonl
```

The validator reports syntax and schema errors. The runtime additionally reports
semantic issues such as duplicate IDs, unknown references, and out-of-order
records.

## Example

Each line is an independent AVEL record:

```json
{"avel":"0.1","kind":"event","record_id":"rec:event:fall:1","stream_id":"cam:07","sequence":8,"event_time":"2026-07-27T03:03:16.320Z","producer":{"name":"posture-agent","version":"0.4.0"},"event":{"event_id":"event:fall:1","type":"possible_fall","phase":"start","status":"tentative","participants":{"subject":"person:p17"}},"confidence":0.62,"evidence":["evidence:clip:1842-1875"]}
{"avel":"0.1","kind":"revise","record_id":"rec:revise:fall:1","stream_id":"cam:07","sequence":9,"event_time":"2026-07-27T03:03:16.720Z","producer":{"name":"posture-agent","version":"0.4.0"},"revision":{"target_record_id":"rec:event:fall:1","action":"retract","reason":"The subject tied a shoelace; no fall occurred."}}
```

See [the 0.1 specification](docs/spec-v0.1.md) and the complete
[camera example](examples/camera.avel.jsonl).

Convert an ONVIF Scene Description document to AVEL JSONL:

```bash
node dist/src/cli.js import-onvif examples/onvif-metadata.xml \
  --stream-id cam:onvif \
  --source-uri rtsp://camera.example/onvif
```

Convert ASAM OpenLABEL camera annotations:

```bash
node dist/src/cli.js import-openlabel examples/openlabel-camera.json \
  --stream-id cam:openlabel
```

Measure conversion, validation, projection, and representation size:

```bash
node dist/src/cli.js benchmark openlabel examples/openlabel-camera.json \
  --stream-id cam:benchmark \
  --iterations 100
```

## Project layout

- `schema/`: normative JSON Schema.
- `docs/`: language semantics and architecture decisions.
- `src/adapters/`: ONVIF and OpenLABEL source-format adapters.
- `src/`: validator, JSONL parser, runtime, and CLI.
- `examples/`: valid AVEL streams.
- `test/`: conformance and runtime tests.

## Status

AVEL 0.1 is pre-release work. The record schema is frozen and protected by a
checked-in SHA-256 digest; adapters and runtime diagnostics remain under active
development.
