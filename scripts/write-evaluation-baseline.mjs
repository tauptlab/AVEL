import { writeFile } from "node:fs/promises";
import { resolve } from "node:path";

import { evaluateCorpus } from "../dist/src/evaluation-runner.js";

function option(name, fallback) {
  const index = process.argv.indexOf(name);
  return index === -1 ? fallback : process.argv[index + 1];
}

const rawIterations = option("--iterations", "100");
const iterations = Number(rawIterations);
if (
  !Number.isInteger(iterations) ||
  iterations < 1 ||
  iterations > 10_000
) {
  throw new RangeError(
    "--iterations must be an integer between 1 and 10000.",
  );
}

const manifestPath = resolve(
  option("--corpus", "evaluation/corpus-v0.1.json"),
);
const defaultOutput = `benchmarks/evaluation-baseline-node${process.versions.node.split(".")[0]}-${process.platform}-${process.arch}.json`;
const outputPath = resolve(option("--output", defaultOutput));
const report = await evaluateCorpus(manifestPath, { iterations });

await writeFile(outputPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
console.log(outputPath);
if (!report.summary.passed) {
  process.exitCode = 1;
}
