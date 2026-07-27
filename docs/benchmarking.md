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

Compare the checked-in equivalent scene:

```bash
node dist/src/cli.js compare \
  examples/onvif-metadata.xml \
  examples/openlabel-camera.json \
  --stream-id cam:equivalent \
  --width 640 \
  --height 480 \
  --iterations 500
```

The comparison normalizes image-space geometry using stream dimensions and
checks the canonical current agent view before reporting performance.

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

The included ONVIF and OpenLABEL examples describe the same handcrafted scene.
They prove the supported subset reaches an equivalent current agent view, but
they remain tiny conformance fixtures. Their size ratios and timings MUST NOT be
presented as general evidence that one source format is more compact, faster,
or semantically complete.

The adapter microbenchmark does not measure:

- tokenizer-specific token counts;
- question-answer recall;
- event or relation preservation;
- correction latency;
- evidence retrieval latency;
- model comprehension accuracy.

The separate real-video pilot now measures tokenizer counts and fixed-question
answers on one detector trace, but it is not a substitute for a shared,
independently annotated corpus. AVEL-Eval adds synthetic E1 fidelity gates for
observations, geometry, time, confidence, attributes, evidence, and identity;
see [`evaluation.md`](evaluation.md). The adapter benchmark remains the
narrower representation and execution-cost harness.

The FFmpeg media experiment in that document measures a separate path:
encoded H.264 generation, frame timestamp probing, complete RGB24 decode,
pixel-derived box detection, metadata conversion, AVEL evaluation, and
selective PNG retrieval. Its exact representation sizes are comparable within
the fixed fixture. Its wall-clock timings are machine-specific, and its
synthetic markers do not substitute for a natural-video detection benchmark.
