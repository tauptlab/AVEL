<div align="center">

# AVEL

**Agent-oriented Video Event Language**

An evidence-grounded semantic event stream for video AI agents.

[![CI](https://github.com/tauptlab/AVEL/actions/workflows/ci.yml/badge.svg)](https://github.com/tauptlab/AVEL/actions/workflows/ci.yml)
[![License](https://img.shields.io/badge/License-Apache--2.0-blue.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![AVEL format](https://img.shields.io/badge/AVEL-0.1-4f46e5)](docs/spec-v0.1.md)
[![OpenLABEL](https://img.shields.io/badge/OpenLABEL-1.0.0-00629b)](docs/openlabel-adapter.md)

</div>

AVEL converts video analytics metadata into append-only JSON Lines that an AI
agent can validate, project into current state, revise without deleting
history, and trace back to source evidence.

It is a semantic interoperability layer—not a video codec, inference model,
transport protocol, or replacement for ONVIF and OpenLABEL.

> **Release status:** AVEL 0.1.0 is the first public release of the format and
> reference toolchain. The schema, adapters, runtime, tests, benchmarks,
> AVEL-Eval fidelity gates, packaging checks, and release automation are
> included. npm registry publication is not required to use the project.

## Why AVEL?

Video pipelines usually expose one of two interfaces to an agent:

- raw frames, which are expensive to inspect continuously; or
- vendor-specific detector payloads, which require format-specific prompts and
  application code.

AVEL provides a third layer: compact semantic records with stable identity,
time, confidence, producer provenance, corrections, and evidence references.
An agent can reason over this stream and retrieve pixels only when it needs to
verify a claim.

```mermaid
flowchart LR
    A["Camera analytics<br/>ONVIF / OpenLABEL / detector"] --> B["AVEL adapter"]
    B --> C["Strict AVEL 0.1 JSONL"]
    C --> D["Validator"]
    D --> E["Append-only runtime"]
    E --> F["Compact agent state"]
    F --> G["AI agent"]
    G -. "verify when needed" .-> H["Frame or clip evidence"]
    C --> H
```

## Highlights

- Seven record kinds: `stream`, `entity`, `evidence`, `observe`, `relation`,
  `event`, and `revise`.
- Strict JSON Schema with a frozen SHA-256-guarded 0.1 contract.
- Immutable, append-only confirmation, retraction, and supersession.
- Out-of-order-tolerant state projection with explicit diagnostics.
- Evidence references on every semantic assertion.
- ONVIF Analytics Scene Description object conversion.
- ASAM OpenLABEL 1.0.0 camera-object conversion.
- Equivalent-scene semantic comparison across source formats.
- Versioned AVEL-Eval gold corpus with fidelity and regression gates.
- Exact representation-size and conversion/validation/projection benchmarks.
- Deterministic temporal agent view for compact multi-frame prompt context.
- FFmpeg/OpenCV real-video pilot and fixed-question Codex/Claude A/B harness.
- TypeScript library, CLI, package exports, and consumer-install smoke test.

## Installation

### From source

Requires Node.js 22 or 24 LTS and npm 11 or later.

```bash
git clone https://github.com/tauptlab/AVEL.git
cd AVEL
npm ci
npm test
```

### From a release tarball

Release candidates are verified as installable npm tarballs:

```bash
npm install ./avel-lang-0.1.0.tgz
npx avel
```

## Quick start

Build the project and validate the complete AVEL example:

```bash
npm run build
node dist/src/cli.js validate examples/camera.avel.jsonl
```

Expected output:

```text
AVEL 0.1: 10 valid record(s), 0 error(s), 0 warning(s).
```

Inspect the projected semantic state:

```bash
node dist/src/cli.js inspect examples/camera.avel.jsonl
```

Convert ONVIF Scene Description metadata:

```bash
node dist/src/cli.js import-onvif examples/onvif-metadata.xml \
  --stream-id cam:onvif \
  --width 640 \
  --height 480
```

Convert equivalent OpenLABEL annotations:

```bash
node dist/src/cli.js import-openlabel examples/openlabel-camera.json \
  --stream-id cam:openlabel
```

Each import command writes only AVEL JSONL to standard output. Diagnostics are
written to standard error so conversion can be used safely in a pipeline.

## CLI reference

| Command | Purpose |
| --- | --- |
| `avel validate <file>` | Validate JSON, schema, identity, sequence, and references |
| `avel inspect <file>` | Print the projected semantic state |
| `avel import-onvif <xml>` | Convert ONVIF Scene Description XML to AVEL JSONL |
| `avel import-openlabel <json>` | Convert OpenLABEL 1.0.0 JSON to AVEL JSONL |
| `avel benchmark <format> <file>` | Measure adapter, validation, and projection cost |
| `avel compare <onvif> <openlabel>` | Compare equivalent inputs semantically and by performance |
| `avel evaluate <corpus>` | Score adapter fidelity against a versioned gold corpus |

Run `avel` without arguments for the complete option reference.

### Compare equivalent source formats

The checked-in ONVIF and OpenLABEL fixtures describe the same two frames:

```bash
node dist/src/cli.js compare \
  examples/onvif-metadata.xml \
  examples/openlabel-camera.json \
  --stream-id cam:equivalent \
  --width 640 \
  --height 480 \
  --iterations 500
```

The command exits successfully only when:

- both adapters emit no error diagnostics;
- all generated AVEL records pass the frozen schema;
- both runtime projections contain the same evidence and observation counts;
- image and normalized boxes resolve to the same normalized geometry; and
- entity type, latest event time, confidence, class label, and supported
  semantic attributes match.

### Evaluate adapter fidelity

Run the checked-in AVEL-Eval 0.1 corpus:

```bash
npm run evaluation:run
```

The corpus contains four equivalent-format scenarios and 16 gold
observations. It scores observation preservation, entity type, bbox IoU,
timestamp and confidence error, semantic attributes, evidence grounding,
multi-frame identity continuity, track coverage, identity assignment, ID
switches, fragmentations, schema validity, diagnostics, repeatability, size,
and end-to-end latency. Feasible observations are paired with a global
maximum-cardinality, maximum-weight one-to-one assignment.

The checked-in synthetic E1 baseline passes all four scenarios:

| Metric | Result |
| --- | ---: |
| Matched observations | 16 / 16 |
| Observation F1 | 1.0 |
| Mean bbox IoU | 0.999999 |
| Timestamp MAE | 0 ms |
| Confidence MAE | 0 |
| Attribute F1 | 1.0 |
| Evidence grounding | 1.0 |
| Identity consistency | 1.0 |
| Track coverage / identity F1 | 1.0 / 1.0 |
| ID switches / fragmentations | 0 / 0 |
| Schema-valid rate | 1.0 |
| Adapter/schema/runtime errors | 0 |

This is a deterministic adapter-conformance result over synthetic fixtures,
not a claim about detector accuracy or real-video agent comprehension. See the
[AVEL-Eval methodology](docs/evaluation.md) and
[full baseline](benchmarks/evaluation-baseline-node22-win32-x64.json).

### Cross the actual video codec boundary

The FFmpeg experiment creates and H.264-encodes a 40-frame clip, obtains
timestamps with ffprobe, decodes every frame to RGB24, detects two markers
directly from the pixels, and scores OpenLABEL-to-AVEL output against those
pixel-derived boxes:

```powershell
$env:AVEL_FFMPEG_DIR = 'C:\Users\nbware\Documents\ffmpeg-8.1\bin'
npm run evaluation:media
```

The checked FFmpeg 8.1 / Node.js 22 result detected and matched all 80
observations. Mean pixel-to-metadata bbox IoU was `0.909051`, observation and
identity F1 were `1.0`, and there were no ID switches, fragmentations, or
schema/runtime errors.

The representation results are deliberately reported without a compression
claim:

| Representation | Bytes |
| --- | ---: |
| H.264 MP4 | 4,652 |
| OpenLABEL metadata | 67,741 |
| AVEL JSONL | 69,484 |
| AVEL projected state | 16,871 |
| Decoded RGB24 frames | 6,912,000 |

AVEL JSONL was `2.573%` larger than the source metadata and `14.936x` larger
than the encoded video. The projected current state was `75.095%` smaller than
the metadata and `99.756%` smaller than decoded pixels. The experiment
therefore validates codec-crossing semantic fidelity and state projection for
a controlled scene—not natural-scene detector accuracy, model-token savings,
or better agent answers. See the
[full methodology](docs/evaluation.md#ffmpeg-pixel-grounded-media-experiment)
and [machine-readable report](benchmarks/ffmpeg-media-evaluation-node22-win32-x64.json).

### Real-video token and agent pilot

The external-media pilot pins OpenCV's 795-frame `vtest.avi` by SHA-256,
decodes ten frames with FFmpeg 8.1, and runs OpenCV 4.12's fixed HOG people
detector. The resulting 29 observations survive OpenLABEL-to-AVEL conversion
and temporal agent projection with exact per-frame counts, boxes, and scores
and no adapter, schema, or runtime errors.

The detector itself is the limiting factor. A single-review visual audit found
precision `0.9655`, recall `0.4912`, and F1 `0.6512`. AVEL preserved the trace;
it did not recover the 29 missed people.

On eight fixed metadata questions, Codex `gpt-5.6-sol` and Claude
`claude-sonnet-4-5-20250929` both retained perfect answers and evidence checks
under both conditions:

| Measurement | Minified OpenLABEL | AVEL temporal view | Change |
| --- | ---: | ---: | ---: |
| Representation `o200k_base` tokens | 3,025 | 1,868 | -38.25% |
| Full prompt `o200k_base` tokens | 3,338 | 2,183 | -34.60% |
| Codex reported input tokens | 18,133 | 16,978 | -6.37% |
| Claude reported effective input tokens | 40,006 | 36,739 | -8.17% |
| Answers / evidence checks | 16 / 16 | 16 / 16 | unchanged |

This is a one-video, one-run-per-condition pilot, not a statistical superiority
claim. Raw AVEL JSONL was larger than the source; the token result depends on
the non-normative agent projection. Full reproduction instructions, negative
results, and claim boundaries are in the
[AVEL-Eval methodology](docs/evaluation.md#real-video-and-agent-ab-pilot).
Machine-readable results are in the
[media/conversion report](benchmarks/real-video-agent-prep-node22-win32-x64.json)
and [combined A/B report](benchmarks/agent-ab-real-video-node22-win32-x64.json).

## Library API

AVEL is an ESM package.

### Validate and project AVEL

```ts
import {
  AvelRuntime,
  parseAvelJsonl,
} from "avel-lang";

const input = await readMetadataFile();
const parsed = parseAvelJsonl(input);

if (parsed.issues.length > 0) {
  throw new Error(JSON.stringify(parsed.issues));
}

const runtime = new AvelRuntime();
runtime.applyAll(parsed.records);

const state = runtime.snapshot();
console.log(state.entities);
console.log(state.events);
```

### Convert ONVIF

```ts
import { convertOnvifMetadata } from "avel-lang/adapters/onvif";

const result = convertOnvifMetadata(xml, {
  streamId: "cam:entrance",
  sourceUri: "rtsp://camera.example/entrance",
  width: 1920,
  height: 1080,
});

for (const diagnostic of result.diagnostics) {
  console.error(diagnostic);
}

for (const record of result.records) {
  process.stdout.write(`${JSON.stringify(record)}\n`);
}
```

### Convert OpenLABEL

```ts
import { convertOpenLabel } from "avel-lang/adapters/openlabel";

const result = convertOpenLabel(json, {
  streamId: "cam:front",
  streamUid: "front_camera",
});
```

### Compare adapter outputs

```ts
import {
  compareAvelSemantics,
  convertOnvifMetadata,
  convertOpenLabel,
} from "avel-lang";

const onvif = convertOnvifMetadata(xml, {
  streamId: "cam:equivalent",
  width: 640,
  height: 480,
});
const openlabel = convertOpenLabel(json, {
  streamId: "cam:equivalent",
});

const comparison = compareAvelSemantics(
  onvif.records,
  openlabel.records,
);

if (!comparison.equivalent) {
  throw new Error(comparison.differences.join("\n"));
}
```

## Record model

Every line is an independent immutable record with a common envelope:

```json
{
  "avel": "0.1",
  "kind": "observe",
  "record_id": "rec:observe:p17:1842",
  "stream_id": "cam:07",
  "sequence": 7,
  "event_time": "2026-07-27T03:03:16.220Z",
  "producer": {
    "name": "posture-agent",
    "version": "0.4.0"
  },
  "subject": "person:p17",
  "geometry": {
    "type": "bbox_2d",
    "coordinate_space": "normalized",
    "xywh": [0.42, 0.31, 0.12, 0.44]
  },
  "confidence": 0.91,
  "evidence": ["evidence:frame:1842"]
}
```

| Kind | Meaning |
| --- | --- |
| `stream` | Declares video source and clock metadata |
| `entity` | Declares stable semantic identity |
| `evidence` | Points to a frame, clip, image, audio clip, or model output |
| `observe` | Records evidence-grounded attributes or geometry |
| `relation` | Asserts or ends a relation between entities |
| `event` | Starts, updates, ends, or instantaneously records an occurrence |
| `revise` | Confirms, retracts, or supersedes a previous assertion |

Corrections append history instead of rewriting it:

```json
{"avel":"0.1","kind":"event","record_id":"rec:event:fall:1","stream_id":"cam:07","sequence":8,"event_time":"2026-07-27T03:03:16.320Z","producer":{"name":"posture-agent","version":"0.4.0"},"event":{"event_id":"event:fall:1","type":"possible_fall","phase":"start","status":"tentative","participants":{"subject":"person:p17"}},"confidence":0.62,"evidence":["evidence:clip:1842-1875"]}
{"avel":"0.1","kind":"revise","record_id":"rec:revise:fall:1","stream_id":"cam:07","sequence":9,"event_time":"2026-07-27T03:03:16.720Z","producer":{"name":"posture-agent","version":"0.4.0"},"revision":{"target_record_id":"rec:event:fall:1","action":"retract","reason":"The subject tied a shoelace; no fall occurred."}}
```

See the [AVEL 0.1 specification](docs/spec-v0.1.md) and
[normative JSON Schema](schema/avel-0.1.schema.json).

## Adapter coverage

| Capability | ONVIF | OpenLABEL |
| --- | :---: | :---: |
| Stream declaration | Yes | Yes |
| UTC frame time | Yes | Yes |
| Stable object identity | Yes | Yes |
| 2D bounding boxes | Yes | Yes |
| Classification/confidence | Yes | Yes |
| Scalar attributes | Partial | Yes |
| Logical evidence URI fallback | Yes | Yes |
| Multiple camera selection | Not applicable | Yes |
| Relations and events | Not yet | Not yet |
| 3D geometry and polygons | Not yet | Not yet |
| Lossless source round trip | No | No |

Detailed profiles:

- [ONVIF adapter profile](docs/onvif-adapter.md)
- [OpenLABEL adapter profile](docs/openlabel-adapter.md)

Unsupported and ambiguous input is surfaced as diagnostics; adapters do not
silently claim complete source-format coverage.

## Performance and semantic equivalence

The baseline uses equivalent handcrafted ONVIF and OpenLABEL inputs and 1,000
measured end-to-end iterations after warm-up.

Environment: Node.js 22.23.1, Windows x64, Intel Core i7-13650HX.

| Metric | ONVIF XML | OpenLABEL JSON |
| --- | ---: | ---: |
| Source bytes | 1,733 | 2,700 |
| AVEL JSONL bytes | 2,892 | 2,848 |
| Projected state bytes | 1,605 | 1,545 |
| AVEL records | 6 | 6 |
| Semantic assertions | 2 | 2 |
| End-to-end mean | 0.563 ms | 0.228 ms |
| End-to-end p95 | 1.040 ms | 0.450 ms |
| Adapter/schema/runtime errors | 0 | 0 |

The canonical agent views were equivalent. Both resolved to:

- one `vehicle`;
- two evidence frames and two observations;
- latest normalized box `[0.0625, 0.791667, 0.125, 0.125]`;
- confidence `0.88`;
- class label `Car`;
- `idle: true`.

These microbenchmarks measure parser and representation overhead for tiny
fixtures. They do not establish production throughput, token savings, model
comprehension, or superiority of one source standard. See the
[benchmark methodology](docs/benchmarking.md) and
[checked-in baseline](benchmarks/baseline-node22-win32-x64.json).

## Compatibility and stability

| Component | Status |
| --- | --- |
| AVEL record schema 0.1 | Frozen; digest protected |
| TypeScript types | Release candidate |
| Validator and runtime | Release candidate |
| ONVIF object profile | Experimental |
| OpenLABEL camera-object profile | Experimental |
| Benchmark API | Experimental |
| AVEL-Eval 0.1 and E1 corpus | Experimental |
| FFmpeg pixel-grounded E1 experiment | Experimental |
| CLI | Release candidate |

Supported runtimes:

- Node.js 22 LTS;
- Node.js 24 LTS;
- Node.js 26 Current in CI as an early-compatibility check.

Node.js 20 is not supported because it reached end of life in 2026.

## Documentation

- [AVEL 0.1 specification](docs/spec-v0.1.md)
- [Architecture and design boundary](docs/architecture.md)
- [Versioning and schema freeze](docs/versioning.md)
- [ONVIF adapter profile](docs/onvif-adapter.md)
- [OpenLABEL adapter profile](docs/openlabel-adapter.md)
- [Benchmark methodology](docs/benchmarking.md)
- [AVEL-Eval methodology and Evidence Levels](docs/evaluation.md)
- [Release process](docs/releasing.md)
- [Changelog](CHANGELOG.md)
- [Contributing](CONTRIBUTING.md)
- [Security policy](SECURITY.md)

## Development

```bash
npm ci
npm test
npm run test:coverage
npm run benchmark:compare
npm run evaluation:run
npm run evaluation:baseline
npm run evaluation:media
npm run release:check
npm run release:tag-check -- v0.1.0
```

`npm run test:coverage` enforces the release-candidate floor of 80% line,
70% branch, and 85% function coverage across the compiled public runtime.
`npm run release:check` builds and tests AVEL with those thresholds, creates
the npm tarball in a temporary directory, installs it into a clean consumer
project, imports the public API, and executes the installed CLI.

The CI matrix covers Node.js 22 and 24 on Linux and Windows, plus Node.js 26 on
Linux. CI also audits production dependencies, inspects package contents, runs
the consumer-install smoke test, verifies the checked FFmpeg media/report
artifacts, and uploads comparison and AVEL-Eval reports.
Publishing a GitHub Release runs a second guarded workflow that verifies
version alignment, publishes through npm trusted publishing, and attaches the
package plus checksum to the release.

## Roadmap

- E2 licensed real-video corpus with independent gold annotations.
- E3 fixed-model agent-task A/B evaluation across raw metadata, AVEL, and
  on-demand pixel evidence.
- Tokenizer-specific context cost and evidence-citation measurements.
- Correction propagation and evidence-retrieval latency benchmarks.
- ONVIF object trees, rules, events, and sensor metadata.
- OpenLABEL actions, events, relations, polygons, and 3D geometry.
- Query-oriented agent state and evidence retrieval surface.
- Explicit AVEL 0.2 design process for any schema evolution.

## Contributing and security

Contributions are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) before
changing the frozen schema or adapter semantics.

Report vulnerabilities privately according to [SECURITY.md](SECURITY.md).
Do not include camera credentials, private stream URIs, or production biometric
metadata in public issues.

## License

Copyright 2026 TauPt Lab. Licensed under the
[Apache License 2.0](LICENSE). Attribution notices are recorded in
[NOTICE](NOTICE).

## Standards

AVEL interoperates with, but is not affiliated with or endorsed by:

- [ONVIF](https://www.onvif.org/), using the Analytics Scene Description model;
- [ASAM OpenLABEL](https://www.asam.net/standards/detail/openlabel/), version
  1.0.0.

AVEL is maintained by TauPt Lab.
