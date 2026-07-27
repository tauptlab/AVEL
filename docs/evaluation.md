# AVEL-Eval 0.1

AVEL-Eval is the quantitative evaluation contract for AVEL adapters and
agent-facing projections. Version 0.1 measures whether source metadata survives
conversion into valid, evidence-grounded AVEL records. It does not claim that a
detector understood a real video correctly.

The checked-in corpus is deliberately labeled **Evidence Level E1
(synthetic)**. Its perfect fidelity score is a conformance result for known
scenes, not a production-accuracy result.

## Run the evaluation

```bash
npm run evaluation:run
```

The underlying CLI command is:

```bash
node dist/src/cli.js evaluate evaluation/corpus-v0.1.json \
  --iterations 20
```

The command prints one JSON report and exits with:

- `0` when every scenario passes every gate;
- `1` when the corpus is valid but one or more gates fail; or
- `2` when the command, manifest, schema, or source path is invalid.

Generate the machine-specific checked-in performance baseline with:

```bash
npm run evaluation:baseline
```

## What is measured

AVEL-Eval separates conversion fidelity from upstream model quality.

| Dimension | Metric | Interpretation |
| --- | --- | --- |
| Detection preservation | observation precision, recall, F1 | Gold observations and emitted `observe` records are one-to-one |
| Semantic type | type accuracy | Matched observation resolves to an entity with the expected normalized type |
| Spatial fidelity | mean bbox IoU, IoU pass rate | Normalized source and AVEL boxes overlap; missing boxes score zero |
| Temporal fidelity | timestamp MAE, tolerance rate | AVEL `event_time` remains aligned to the gold timestamp |
| Confidence fidelity | confidence MAE | Adapter preserves the source confidence; missing expected confidence has error 1 |
| Attribute fidelity | micro precision, recall, F1 | Expected canonical attribute names and values survive namespacing |
| Evidence grounding | grounding rate | Required evidence list is non-empty and every reference is declared |
| Track continuity | identity consistency | All observations for a multi-frame gold track map to one AVEL subject |
| Track coverage | mean coverage, mostly tracked/lost | Fraction of each gold track that remains matched; `>= 80%` is mostly tracked and `< 20%` is mostly lost |
| Identity assignment | identity precision, recall, F1 | Best global gold-track-to-AVEL-subject mapping over matched observations |
| Tracking errors | ID switches and fragmentations | Subject changes within a gold track and reappearance after an unmatched gap |
| Contract validity | schema-valid rate and diagnostics | Emitted records satisfy AVEL 0.1 and project without runtime errors |
| Repeatability | deterministic output | Records and adapter diagnostics are byte-equivalent over repeated conversions |
| Cost | bytes and end-to-end latency | Source, JSONL, projected-state size and convert/evaluate latency |

Attribute scoring is contract-oriented. It scores only attributes declared by
the gold observation, after removing an adapter namespace such as
`onvif/` or `openlabel/`. Adapter-specific supplemental attributes are not
false positives. Evidence is required by default; a gold observation must set
`evidence_required` to `false` to opt out.

A dimension with no applicable gold target is reported as `null` and its gate
has `applicable: false`; it does not fail the scenario. A dimension that is
applicable but missing from emitted output receives the defined penalty and can
fail its gate.

## Matching contract

Matching deliberately does not use source track IDs or entity types. Using
either would hide the exact identity and type failures the evaluator is meant
to detect.

For each gold/emitted observation pair:

1. absolute timestamp error must not exceed
   `matching_time_tolerance_ms`;
2. when gold geometry exists, both boxes are normalized and IoU must be at
   least `matching_iou_min`;
3. each feasible edge receives a weight from spatial overlap and temporal
   proximity; and
4. an `O(n^3)` Hungarian assignment finds a deterministic one-to-one matching
   that maximizes cardinality first and total edge quality second.

The cardinality-first rule prevents a locally attractive pair from consuming
an observation needed to produce the maximum number of valid matches. Source
track IDs and semantic types remain excluded from candidate construction.
Dense, long-running real scenes still require an explicit occlusion and
re-identification policy.

Image-space AVEL boxes are normalized using the width and height in the AVEL
stream declaration. If dimensions are unavailable, a geometry-bearing gold
observation cannot match that emitted observation.

## Default gates

The corpus can override any default globally or per scenario.

| Gate | AVEL-Eval 0.1 default |
| --- | ---: |
| Observation F1 | `>= 1.0` |
| Type accuracy | `>= 1.0` |
| Mean bbox IoU | `>= 0.99` |
| Bbox IoU pass rate at IoU 0.5 | `>= 1.0` |
| Timestamp MAE | `<= 1 ms` |
| Timestamp within 40 ms | `>= 1.0` |
| Confidence MAE | `<= 0.001` |
| Attribute F1 | `>= 1.0` |
| Evidence grounding | `>= 1.0` |
| Identity consistency | `>= 1.0` |
| Schema-valid records | `>= 1.0` |
| Adapter/schema/runtime errors | `<= 0` |
| Repeated output | identical |

These strict defaults are appropriate for deterministic metadata translation.
They are not appropriate thresholds for evaluating a probabilistic detector
against human labels.

## Corpus v0.1

`evaluation/corpus-v0.1.json` contains four scenarios and 16 gold
observations:

| Logical scene | ONVIF | OpenLABEL | Purpose |
| --- | :---: | :---: | --- |
| Two-frame vehicle | Yes | Yes | Coordinate conversion, class change, idle attribute, confidence, evidence |
| Three-frame crossing persons | Yes | Yes | Two stable identities moving through a close crossing |

Every logical scene is represented in both input standards and evaluated
against the same normalized semantic gold contract. The corpus manifest itself
is validated by `evaluation/avel-eval-0.1.schema.json`; the versioned schema
digest is protected by the test suite.

The Node.js 22 Windows baseline records:

- 4 of 4 scenarios passing;
- 16 of 16 observations matched;
- observation F1 `1.0`;
- mean bbox IoU `0.999999`;
- timestamp MAE and confidence MAE `0`;
- attribute F1, evidence grounding, identity consistency, and schema-valid
  rate `1.0`; and
- track coverage and identity F1 `1.0`, with 0 ID switches and 0
  fragmentations; and
- 0 adapter, schema, or runtime errors.

See `benchmarks/evaluation-baseline-node22-win32-x64.json` for the full report.
Latency values are environment-sensitive. Semantic counts, fidelity metrics,
sizes, diagnostics, thresholds, and gate results are regression-tested.

## FFmpeg pixel-grounded media experiment

The repository also contains an E1 synthetic experiment that crosses a real
codec boundary. It is labeled `pixel-grounded-synthetic-media` to distinguish
it from JSON-only adapter fixtures:

1. FFmpeg creates a 320x180, 10 fps, 4-second H.264/yuv420p MP4 containing two
   moving 32x32 colored markers.
2. ffprobe supplies the timestamps of the 40 encoded frames.
3. FFmpeg decodes the complete MP4 to RGB24.
4. A deterministic red/blue pixel detector derives observed boxes from those
   decoded pixels, independently of the OpenLABEL boxes.
5. Intended trajectories become OpenLABEL, which is converted to AVEL and
   scored against the pixel-derived observations.
6. FFmpeg separately retrieves frames 0, 20, and 39 as PNG evidence.

Run it with the tested Windows FFmpeg 8.1 directory:

```powershell
$env:AVEL_FFMPEG_DIR = 'C:\Users\nbware\Documents\ffmpeg-8.1\bin'
npm run evaluation:media
```

The checked report was produced with FFmpeg
`8.1-full_build-www.gyan.dev`, Node.js `22.23.1`, and 20 AVEL evaluation
iterations:

| Measurement | Result |
| --- | ---: |
| Pixel detections | 80 / 80 |
| Detected box size | 32x32 px on all frames |
| Pixel-to-metadata bbox IoU | min 0.831843; mean 0.909051 |
| Maximum bbox component error | 2 px |
| AVEL matched observations | 80 / 80 |
| Observation F1 / identity F1 | 1.0 / 1.0 |
| Track coverage | 1.0 |
| ID switches / fragmentations | 0 / 0 |
| Schema/runtime errors | 0 |

The size results establish different facts and must not be collapsed into one
"compression" claim:

| Representation | Bytes | Comparison |
| --- | ---: | --- |
| Encoded H.264 MP4 | 4,652 | Smallest complete-media representation |
| OpenLABEL metadata | 67,741 | Source semantic representation |
| AVEL JSONL | 69,484 | 2.573% larger than the source metadata |
| AVEL projected state | 16,871 | 75.095% smaller than the source metadata |
| Decoded RGB24 frames | 6,912,000 | Full uncompressed pixel volume |
| Three selected PNG frames | 2,582 | On-demand evidence subset only |

AVEL JSONL is 14.936x larger than the encoded MP4, while AVEL projected state
is 99.756% smaller than decoded RGB24. This shows that the tested semantic
projection preserves the declared observations across actual encode/decode
loss while exposing a much smaller current state than full decoded pixels. It
does **not** show that AVEL is a better media codec, reduces model tokens, or
improves an agent's answers.

The immutable inputs and full machine-readable result are
`evaluation/media/ffmpeg-crossing-markers-h264.mp4`,
`evaluation/media/ffmpeg-crossing-markers.openlabel.json`, and
`benchmarks/ffmpeg-media-evaluation-node22-win32-x64.json`. SHA-256 hashes
protect the checked-in media and metadata; timing remains informational.

## Tracking diagnostics

The additional tracking metrics use these AVEL-Eval definitions:

- **coverage**: matched observations divided by gold observations for each
  track;
- **mostly tracked / mostly lost**: coverage `>= 80%` / `< 20%`;
- **ID switch**: the AVEL subject differs between consecutive matched states
  of one gold track;
- **fragmentation**: a matched track resumes after one or more unmatched gold
  observations; and
- **identity F1**: identity true positives come from the maximum-overlap global
  assignment between gold track IDs and emitted AVEL subjects; all emitted and
  gold observations supply identity false positives and false negatives.

These are experimental diagnostics. In 0.1, `identity_consistency` remains the
tracking pass/fail gate; the new diagnostics do not silently change corpus
threshold semantics.

## Evidence Levels

Evidence Levels are AVEL project labels, not an external maturity standard.
They prevent a synthetic conformance score from being presented as real-world
proof.

| Level | Required evidence |
| --- | --- |
| E0 | Unit tests and schema examples |
| E1 | Versioned synthetic multi-scenario gold corpus |
| E2 | Licensed real video/metadata with independently reviewed annotations |
| E3 | Fixed-model agent-task A/B evaluation comparing source metadata, AVEL, and pixel retrieval |
| E4 | Multi-site or longitudinal replication with drift and failure analysis |

AVEL-Eval 0.1 currently establishes E1.

## Methodology lineage

The spatial track follows the use of IoU-threshold evaluation in the
[COCO evaluator](https://github.com/cocodataset/cocoapi/blob/master/PythonAPI/pycocotools/cocoeval.py).
The temporal roadmap follows the use of temporal IoU across thresholds in
[ActivityNet localization](https://activity-net.org/challenges/2017/localization.html).
Identity is kept separate from detection and localization for the same
diagnostic reason that
[HOTA](https://pmc.ncbi.nlm.nih.gov/articles/PMC7881978/) decomposes tracking
quality. The coverage, mostly-tracked/lost, identity, switch, and fragmentation
diagnostics are informed by
[TrackEval](https://github.com/JonathonLuiten/TrackEval), the
[MOTChallenge benchmark](https://link.springer.com/article/10.1007/s11263-020-01393-0),
and the [IDF1 paper](https://arxiv.org/abs/1609.01775). They are AVEL-specific
implementations, not official HOTA, CLEAR, or IDF1 scores and are not directly
comparable with tracker leaderboard results.

The input fixtures target the
[ONVIF Analytics Scene Description](https://www.onvif.org/specs/2206/Analytics.html)
and [ASAM OpenLABEL 1.0.0](https://www.asam.net/standards/detail/openlabel/)
adapter profiles. AVEL-Eval does not redefine those standards.

## What is not proven yet

E1 does not measure:

- detector precision or recall on natural or unseen pixels;
- question-answer accuracy or temporal reasoning by an AI agent;
- tokenizer-specific prompt cost;
- evidence retrieval or correction-propagation latency;
- crowded-scene assignment, occlusion, re-identification, or camera handoff;
- relations, events, revisions, polygons, or 3D geometry; or
- cross-site generalization and distribution drift.

The E3 agent track should freeze the model version, prompt, decoding settings,
corpus split, and retrieval policy. It should compare at least raw metadata,
compact AVEL state, and AVEL plus on-demand evidence. Candidate outputs include
QA accuracy, evidence citation accuracy, abstention quality, task latency, and
token counts. [Video-MME](https://arxiv.org/abs/2405.21075) is a useful example
of duration- and domain-diverse video QA design; tokenizer counts should use a
pinned implementation such as
[tiktoken](https://github.com/openai/tiktoken), not character-count proxies.

## Adding a scenario

1. Add a redistributable source fixture under `evaluation/fixtures/`.
2. Add a scenario with a unique `scenario_id`, explicit adapter options, and
   normalized gold observations.
3. Declare provenance and license accurately.
4. Run `npm test` and verify that at least one deliberate perturbation of the
   new capability lowers its intended metric.
5. Regenerate the baseline only after reviewing semantic changes separately
   from timing noise.

Do not add private camera URLs, credentials, biometric data, or footage without
an explicit redistribution license.
