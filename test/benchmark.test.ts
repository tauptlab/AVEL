import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { convertOnvifMetadata } from "../src/adapters/onvif.js";
import { convertOpenLabel } from "../src/adapters/openlabel.js";
import { benchmarkAdapter } from "../src/benchmark.js";

const onvif = readFileSync(
  new URL("../../examples/onvif-metadata.xml", import.meta.url),
  "utf8",
);
const openlabel = readFileSync(
  new URL("../../examples/openlabel-camera.json", import.meta.url),
  "utf8",
);

test("adapter benchmark reports semantic and validation metrics", () => {
  const result = benchmarkAdapter(
    onvif,
    () =>
      convertOnvifMetadata(onvif, {
        streamId: "cam:benchmark",
      }),
    {
      format: "onvif",
      iterations: 2,
      warmupIterations: 0,
    },
  );

  assert.equal(result.iterations, 2);
  assert.equal(result.semantics.records, 6);
  assert.equal(result.semantics.assertions, 2);
  assert.equal(result.diagnostics.schema_errors, 0);
  assert.equal(result.diagnostics.runtime_errors, 0);
  assert.ok(result.sizes.input_bytes > 0);
  assert.ok(result.sizes.avel_jsonl_bytes > 0);
  assert.ok(result.latency_ms.total_mean >= 0);
});

test("the same benchmark contract accepts OpenLABEL conversion", () => {
  const result = benchmarkAdapter(
    openlabel,
    () =>
      convertOpenLabel(openlabel, {
        streamId: "cam:benchmark",
      }),
    {
      format: "openlabel",
      iterations: 1,
      warmupIterations: 0,
    },
  );

  assert.equal(result.semantics.records, 6);
  assert.equal(result.semantics.assertions, 2);
  assert.equal(result.diagnostics.adapter_errors, 0);
  assert.equal(result.diagnostics.schema_errors, 0);
});

test("adapter benchmark rejects invalid iteration counts", () => {
  assert.throws(
    () =>
      benchmarkAdapter(
        "{}",
        () => ({ records: [], diagnostics: [] }),
        {
          format: "test",
          iterations: 0,
        },
      ),
    /iterations must be an integer/u,
  );
});
