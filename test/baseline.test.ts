import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { convertOnvifMetadata } from "../src/adapters/onvif.js";
import { convertOpenLabel } from "../src/adapters/openlabel.js";
import { benchmarkAdapter } from "../src/benchmark.js";
import { canonicalAgentView } from "../src/comparison.js";

const onvif = readFileSync(
  new URL("../../examples/onvif-metadata.xml", import.meta.url),
  "utf8",
);
const openlabel = readFileSync(
  new URL("../../examples/openlabel-camera.json", import.meta.url),
  "utf8",
);
const baseline = JSON.parse(
  readFileSync(
    new URL(
      "../../benchmarks/baseline-node22-win32-x64.json",
      import.meta.url,
    ),
    "utf8",
  ),
) as {
  semantics: {
    equivalent: boolean;
    canonical_state: ReturnType<typeof canonicalAgentView>;
  };
  performance: {
    onvif: {
      input_bytes: number;
      avel_jsonl_bytes: number;
      projected_state_bytes: number;
    };
    openlabel: {
      input_bytes: number;
      avel_jsonl_bytes: number;
      projected_state_bytes: number;
    };
  };
};

test("checked-in benchmark baseline matches current deterministic outputs", () => {
  const onvifResult = convertOnvifMetadata(onvif, {
    streamId: "cam:equivalent",
    width: 640,
    height: 480,
  });
  const openLabelResult = convertOpenLabel(openlabel, {
    streamId: "cam:equivalent",
    width: 640,
    height: 480,
  });
  assert.equal(baseline.semantics.equivalent, true);
  assert.deepEqual(
    canonicalAgentView(onvifResult.records),
    baseline.semantics.canonical_state,
  );
  assert.deepEqual(
    canonicalAgentView(openLabelResult.records),
    baseline.semantics.canonical_state,
  );

  const onvifBenchmark = benchmarkAdapter(
    onvif,
    () =>
      convertOnvifMetadata(onvif, {
        streamId: "cam:equivalent",
        width: 640,
        height: 480,
      }),
    {
      format: "onvif",
      iterations: 1,
      warmupIterations: 0,
    },
  );
  const openLabelBenchmark = benchmarkAdapter(
    openlabel,
    () =>
      convertOpenLabel(openlabel, {
        streamId: "cam:equivalent",
        width: 640,
        height: 480,
      }),
    {
      format: "openlabel",
      iterations: 1,
      warmupIterations: 0,
    },
  );
  assert.deepEqual(
    {
      input_bytes: onvifBenchmark.sizes.input_bytes,
      avel_jsonl_bytes: onvifBenchmark.sizes.avel_jsonl_bytes,
      projected_state_bytes: onvifBenchmark.sizes.projected_state_bytes,
    },
    {
      input_bytes: baseline.performance.onvif.input_bytes,
      avel_jsonl_bytes: baseline.performance.onvif.avel_jsonl_bytes,
      projected_state_bytes:
        baseline.performance.onvif.projected_state_bytes,
    },
  );
  assert.deepEqual(
    {
      input_bytes: openLabelBenchmark.sizes.input_bytes,
      avel_jsonl_bytes: openLabelBenchmark.sizes.avel_jsonl_bytes,
      projected_state_bytes: openLabelBenchmark.sizes.projected_state_bytes,
    },
    {
      input_bytes: baseline.performance.openlabel.input_bytes,
      avel_jsonl_bytes:
        baseline.performance.openlabel.avel_jsonl_bytes,
      projected_state_bytes:
        baseline.performance.openlabel.projected_state_bytes,
    },
  );
});
