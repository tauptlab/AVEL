# Adapter benchmark methodology

AVEL's adapter benchmark measures the path an agent-facing application must
execute after receiving source metadata:

1. source-format conversion;
2. AVEL schema validation;
3. AVEL runtime state projection.

Run a benchmark with:

```bash
node dist/src/cli.js benchmark onvif examples/onvif-metadata.xml \
  --stream-id cam:benchmark \
  --iterations 100

node dist/src/cli.js benchmark openlabel examples/openlabel-camera.json \
  --stream-id cam:benchmark \
  --iterations 100
```

The JSON report contains:

- exact UTF-8 byte sizes for source input, AVEL JSONL, and projected state;
- record, assertion, entity, and evidence counts;
- AVEL bytes per semantic assertion;
- adapter, schema, and runtime diagnostic counts;
- mean conversion, validation, and projection latency;
- mean and p95 end-to-end latency.

Three unmeasured warm-up conversions run before measured iterations. Timings
use the Node.js high-resolution performance clock.

## Interpretation limits

The included ONVIF and OpenLABEL examples exercise different scenes and are
conformance fixtures, not equivalent datasets. Their size ratios and timing
results are useful regression baselines but MUST NOT be presented as evidence
that one source format is more compact or semantically complete than another.

The benchmark does not yet measure:

- tokenizer-specific token counts;
- question-answer recall;
- event or relation preservation;
- correction latency;
- evidence retrieval latency;
- model comprehension accuracy.

Those require a shared annotated video corpus and task-specific expected
answers. The current harness establishes exact representation and execution
metrics on which those evaluations can be built.
