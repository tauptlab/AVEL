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
3. candidate pairs are sorted by IoU, then temporal error, with stable index
   tie-breaking; and
4. candidates are greedily accepted into a deterministic one-to-one matching.

The current matcher is intentionally simple and inspectable. Dense,
long-running real scenes may require globally optimal assignment and explicit
occlusion policy in a later evaluator version.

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
- 0 adapter, schema, or runtime errors.

See `benchmarks/evaluation-baseline-node22-win32-x64.json` for the full report.
Latency values are environment-sensitive. Semantic counts, fidelity metrics,
sizes, diagnostics, thresholds, and gate results are regression-tested.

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
quality.

The input fixtures target the
[ONVIF Analytics Scene Description](https://www.onvif.org/specs/2206/Analytics.html)
and [ASAM OpenLABEL 1.0.0](https://www.asam.net/standards/detail/openlabel/)
adapter profiles. AVEL-Eval does not redefine those standards.

## What is not proven yet

E1 does not measure:

- detector precision or recall on unseen pixels;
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
