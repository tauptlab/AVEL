import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { evaluateCorpus } from "../src/evaluation-runner.js";

const baselinePath = fileURLToPath(
  new URL(
    "../../benchmarks/evaluation-baseline-node22-win32-x64.json",
    import.meta.url,
  ),
);
const corpusPath = fileURLToPath(
  new URL("../../evaluation/corpus-v0.1.json", import.meta.url),
);

test("checked-in AVEL-Eval baseline matches deterministic fidelity outputs", async () => {
  const baseline = JSON.parse(readFileSync(baselinePath, "utf8")) as Awaited<
    ReturnType<typeof evaluateCorpus>
  >;
  const current = await evaluateCorpus(corpusPath, {
    iterations: 1,
    warmupIterations: 0,
  });

  assert.deepEqual(current.summary, baseline.summary);
  assert.equal(current.scenarios.length, baseline.scenarios.length);
  for (const [index, scenario] of current.scenarios.entries()) {
    const expected = baseline.scenarios[index];
    assert.ok(expected);
    assert.equal(scenario.scenario_id, expected.scenario_id);
    assert.equal(scenario.format, expected.format);
    assert.equal(scenario.passed, expected.passed);
    assert.deepEqual(scenario.matching, expected.matching);
    assert.deepEqual(scenario.counts, expected.counts);
    assert.deepEqual(scenario.metrics, expected.metrics);
    assert.deepEqual(scenario.diagnostics, expected.diagnostics);
    assert.deepEqual(scenario.determinism, expected.determinism);
    assert.deepEqual(scenario.sizes, expected.sizes);
    assert.deepEqual(scenario.thresholds, expected.thresholds);
    assert.deepEqual(scenario.gates, expected.gates);
  }
});
