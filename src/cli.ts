#!/usr/bin/env node

import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

import {
  convertOnvifMetadata,
  type OnvifAdapterDiagnostic,
  type OnvifAdapterOptions,
} from "./adapters/onvif.js";
import {
  convertOpenLabel,
  type OpenLabelAdapterDiagnostic,
  type OpenLabelAdapterOptions,
} from "./adapters/openlabel.js";
import { benchmarkAdapter } from "./benchmark.js";
import { compareAdapters } from "./comparison.js";
import {
  evaluateCorpus,
  EvaluationManifestError,
} from "./evaluation-runner.js";
import { parseAvelJsonl } from "./jsonl.js";
import { AvelRuntime, type RuntimeDiagnostic } from "./runtime.js";
import type { JsonlIssue } from "./types.js";

const usage = `AVEL 0.1 reference CLI

Usage:
  avel validate <file.avel.jsonl>
  avel inspect <file.avel.jsonl>
  avel import-onvif <metadata.xml> --stream-id <id> [options]
  avel import-openlabel <annotations.json> --stream-id <id> [options]
  avel benchmark <onvif|openlabel> <input> --stream-id <id> [options]
  avel compare <onvif.xml> <openlabel.json> --stream-id <id> [options]
  avel evaluate <corpus.json> [--iterations <n>]

Commands:
  validate  Validate JSON, schema, identities, ordering, and references.
  inspect   Validate and print the projected semantic state as JSON.
  import-onvif
            Convert ONVIF Scene Description XML to AVEL JSONL on stdout.
  import-openlabel
            Convert ASAM OpenLABEL 1.0.0 JSON to AVEL JSONL on stdout.
  benchmark Measure conversion, validation, projection, and representation size.
  compare   Verify semantic equivalence and compare adapter performance.
  evaluate  Score adapter fidelity against a versioned AVEL-Eval gold corpus.

ONVIF options:
  --stream-id <id>       Required AVEL stream identifier.
  --source-uri <uri>     Optional source video URI.
  --sequence-start <n>   Initial AVEL sequence, default 0.
  --width <pixels>       Optional video width.
  --height <pixels>      Optional video height.
  --frame-rate <fps>     Optional video frame rate.

OpenLABEL options:
  --stream-id <id>       Required AVEL stream identifier.
  --stream-uid <uid>     Select a camera when the file declares several.
  --source-uri <uri>     Override the source video URI.
  --start-time <utc>     UTC origin for frames without timestamps.
  --frame-rate <fps>     Rate used with --start-time to derive frame times.
  --sequence-start <n>   Initial AVEL sequence, default 0.
  --width <pixels>       Override video width.
  --height <pixels>      Override video height.

Benchmark options:
  --iterations <n>       Measured end-to-end iterations, default 50.

Comparison options:
  Uses the shared --stream-id, --width, --height, --frame-rate, and
  --iterations options for both equivalent inputs.

Evaluation options:
  --iterations <n>       Repeated end-to-end runs per scenario, default 20.
`;

function printJsonlIssue(issue: JsonlIssue): void {
  console.error(
    `error schema line=${issue.line} path=${issue.path} keyword=${issue.keyword}: ${issue.message}`,
  );
}

function printRuntimeDiagnostic(issue: RuntimeDiagnostic): void {
  const output = issue.severity === "error" ? console.error : console.warn;
  output(
    `${issue.severity} ${issue.code} record=${issue.record_id}: ${issue.message}`,
  );
}

function printOnvifDiagnostic(issue: OnvifAdapterDiagnostic): void {
  const output = issue.severity === "error" ? console.error : console.warn;
  const context = [
    issue.frame_index === undefined ? undefined : `frame=${issue.frame_index}`,
    issue.object_id === undefined ? undefined : `object=${issue.object_id}`,
  ]
    .filter((value) => value !== undefined)
    .join(" ");
  output(
    `${issue.severity} ${issue.code}${context.length > 0 ? ` ${context}` : ""}: ${issue.message}`,
  );
}

function printOpenLabelDiagnostic(
  issue: OpenLabelAdapterDiagnostic,
): void {
  const output = issue.severity === "error" ? console.error : console.warn;
  const context = [
    issue.frame_number === undefined
      ? undefined
      : `frame=${issue.frame_number}`,
    issue.object_uid === undefined
      ? undefined
      : `object=${issue.object_uid}`,
  ]
    .filter((value) => value !== undefined)
    .join(" ");
  output(
    `${issue.severity} ${issue.code}${context.length > 0 ? ` ${context}` : ""}: ${issue.message}`,
  );
}

async function readInput(file: string): Promise<string | undefined> {
  const path = resolve(file);
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    console.error(
      `Unable to read "${path}": ${error instanceof Error ? error.message : String(error)}`,
    );
    return undefined;
  }
}

async function run(command: string, file: string): Promise<number> {
  const input = await readInput(file);
  if (input === undefined) {
    return 2;
  }

  const parsed = parseAvelJsonl(input);
  for (const issue of parsed.issues) {
    printJsonlIssue(issue);
  }

  const runtime = new AvelRuntime();
  runtime.applyAll(parsed.records);
  const snapshot = runtime.snapshot();

  for (const issue of snapshot.diagnostics) {
    printRuntimeDiagnostic(issue);
  }

  const errorCount =
    parsed.issues.length +
    snapshot.diagnostics.filter((issue) => issue.severity === "error").length;
  const warningCount = snapshot.diagnostics.filter(
    (issue) => issue.severity === "warning",
  ).length;

  if (command === "inspect") {
    console.log(JSON.stringify(snapshot, null, 2));
  } else {
    console.log(
      `AVEL 0.1: ${parsed.records.length} valid record(s), ${errorCount} error(s), ${warningCount} warning(s).`,
    );
  }

  return errorCount === 0 ? 0 : 1;
}

function optionValues(
  args: string[],
  supported: Set<string>,
  format: string,
): { values?: Map<string, string>; error?: string } {
  const values = new Map<string, string>();

  for (let index = 0; index < args.length; index += 2) {
    const name = args[index];
    const value = args[index + 1];
    if (name === undefined || !supported.has(name)) {
      return { error: `Unknown ${format} option "${name ?? ""}".` };
    }
    if (value === undefined || value.startsWith("--")) {
      return { error: `Option "${name}" requires a value.` };
    }
    values.set(name, value);
  }
  return { values };
}

function onvifImportOptions(
  args: string[],
): { options?: OnvifAdapterOptions; error?: string } {
  const parsed = optionValues(
    args,
    new Set([
      "--stream-id",
      "--source-uri",
      "--sequence-start",
      "--width",
      "--height",
      "--frame-rate",
    ]),
    "ONVIF",
  );
  if (parsed.values === undefined) {
    return { error: parsed.error ?? "Invalid ONVIF options." };
  }
  const values = parsed.values;

  const streamId = values.get("--stream-id");
  if (streamId === undefined) {
    return { error: "--stream-id is required." };
  }

  const options: OnvifAdapterOptions = { streamId };
  const sourceUri = values.get("--source-uri");
  if (sourceUri !== undefined) {
    options.sourceUri = sourceUri;
  }

  const numericOptions: Array<
    [string, "sequenceStart" | "width" | "height" | "frameRate"]
  > = [
    ["--sequence-start", "sequenceStart"],
    ["--width", "width"],
    ["--height", "height"],
    ["--frame-rate", "frameRate"],
  ];
  for (const [flag, property] of numericOptions) {
    const raw = values.get(flag);
    if (raw === undefined) {
      continue;
    }
    const number = Number(raw);
    if (!Number.isFinite(number)) {
      return { error: `Option "${flag}" must be numeric.` };
    }
    options[property] = number;
  }

  return { options };
}

function openLabelImportOptions(
  args: string[],
): { options?: OpenLabelAdapterOptions; error?: string } {
  const parsed = optionValues(
    args,
    new Set([
      "--stream-id",
      "--stream-uid",
      "--source-uri",
      "--start-time",
      "--sequence-start",
      "--width",
      "--height",
      "--frame-rate",
    ]),
    "OpenLABEL",
  );
  if (parsed.values === undefined) {
    return { error: parsed.error ?? "Invalid OpenLABEL options." };
  }
  const values = parsed.values;
  const streamId = values.get("--stream-id");
  if (streamId === undefined) {
    return { error: "--stream-id is required." };
  }

  const options: OpenLabelAdapterOptions = { streamId };
  const stringOptions: Array<
    [string, "streamUid" | "sourceUri" | "startTime"]
  > = [
    ["--stream-uid", "streamUid"],
    ["--source-uri", "sourceUri"],
    ["--start-time", "startTime"],
  ];
  for (const [flag, property] of stringOptions) {
    const value = values.get(flag);
    if (value !== undefined) {
      options[property] = value;
    }
  }

  const numericOptions: Array<
    [string, "sequenceStart" | "width" | "height" | "frameRate"]
  > = [
    ["--sequence-start", "sequenceStart"],
    ["--width", "width"],
    ["--height", "height"],
    ["--frame-rate", "frameRate"],
  ];
  for (const [flag, property] of numericOptions) {
    const raw = values.get(flag);
    if (raw === undefined) {
      continue;
    }
    const number = Number(raw);
    if (!Number.isFinite(number)) {
      return { error: `Option "${flag}" must be numeric.` };
    }
    options[property] = number;
  }
  return { options };
}

async function runOnvifImport(
  file: string,
  args: string[],
): Promise<number> {
  const parsedOptions = onvifImportOptions(args);
  if (parsedOptions.options === undefined) {
    console.error(parsedOptions.error ?? "Invalid ONVIF options.");
    return 2;
  }

  const input = await readInput(file);
  if (input === undefined) {
    return 2;
  }

  const result = convertOnvifMetadata(input, parsedOptions.options);
  for (const issue of result.diagnostics) {
    printOnvifDiagnostic(issue);
  }
  if (result.records.length > 0) {
    process.stdout.write(
      `${result.records.map((record) => JSON.stringify(record)).join("\n")}\n`,
    );
  }

  return result.diagnostics.some((issue) => issue.severity === "error")
    ? 1
    : 0;
}

async function runOpenLabelImport(
  file: string,
  args: string[],
): Promise<number> {
  const parsedOptions = openLabelImportOptions(args);
  if (parsedOptions.options === undefined) {
    console.error(parsedOptions.error ?? "Invalid OpenLABEL options.");
    return 2;
  }

  const input = await readInput(file);
  if (input === undefined) {
    return 2;
  }

  const result = convertOpenLabel(input, parsedOptions.options);
  for (const issue of result.diagnostics) {
    printOpenLabelDiagnostic(issue);
  }
  if (result.records.length > 0) {
    process.stdout.write(
      `${result.records.map((record) => JSON.stringify(record)).join("\n")}\n`,
    );
  }
  return result.diagnostics.some((issue) => issue.severity === "error")
    ? 1
    : 0;
}

function splitBenchmarkArgs(
  args: string[],
): { adapterArgs?: string[]; iterations?: number; error?: string } {
  const adapterArgs: string[] = [];
  let iterations = 50;
  for (let index = 0; index < args.length; index += 2) {
    const name = args[index];
    const value = args[index + 1];
    if (name === undefined || value === undefined || value.startsWith("--")) {
      return {
        error: `Benchmark option "${name ?? ""}" requires a value.`,
      };
    }
    if (name === "--iterations") {
      iterations = Number(value);
    } else {
      adapterArgs.push(name, value);
    }
  }
  if (
    !Number.isInteger(iterations) ||
    iterations < 1 ||
    iterations > 10_000
  ) {
    return {
      error: "--iterations must be an integer between 1 and 10000.",
    };
  }
  return { adapterArgs, iterations };
}

async function runBenchmark(
  format: string,
  file: string,
  args: string[],
): Promise<number> {
  const parsed = splitBenchmarkArgs(args);
  if (
    parsed.adapterArgs === undefined ||
    parsed.iterations === undefined
  ) {
    console.error(parsed.error ?? "Invalid benchmark options.");
    return 2;
  }
  const input = await readInput(file);
  if (input === undefined) {
    return 2;
  }

  let convert: (() => ReturnType<typeof convertOnvifMetadata>) | undefined;
  if (format === "onvif") {
    const options = onvifImportOptions(parsed.adapterArgs);
    if (options.options === undefined) {
      console.error(options.error ?? "Invalid ONVIF options.");
      return 2;
    }
    const adapterOptions = options.options;
    convert = () => convertOnvifMetadata(input, adapterOptions);
  } else if (format === "openlabel") {
    const options = openLabelImportOptions(parsed.adapterArgs);
    if (options.options === undefined) {
      console.error(options.error ?? "Invalid OpenLABEL options.");
      return 2;
    }
    const adapterOptions = options.options;
    convert = () => convertOpenLabel(input, adapterOptions);
  } else {
    console.error(`Unknown benchmark format "${format}".`);
    return 2;
  }

  const result = benchmarkAdapter(input, convert, {
    format,
    iterations: parsed.iterations,
  });
  console.log(JSON.stringify(result, null, 2));
  const diagnostics = result.diagnostics;
  return diagnostics.adapter_errors +
    diagnostics.schema_errors +
    diagnostics.runtime_errors >
    0
    ? 1
    : 0;
}

async function runComparison(
  onvifFile: string,
  openLabelFile: string,
  args: string[],
): Promise<number> {
  const parsed = splitBenchmarkArgs(args);
  if (
    parsed.adapterArgs === undefined ||
    parsed.iterations === undefined
  ) {
    console.error(parsed.error ?? "Invalid comparison options.");
    return 2;
  }
  const onvifOptions = onvifImportOptions(parsed.adapterArgs);
  const openLabelOptions = openLabelImportOptions(parsed.adapterArgs);
  if (
    onvifOptions.options === undefined ||
    openLabelOptions.options === undefined
  ) {
    console.error(
      onvifOptions.error ??
        openLabelOptions.error ??
        "Invalid comparison options.",
    );
    return 2;
  }

  const [onvifInput, openLabelInput] = await Promise.all([
    readInput(onvifFile),
    readInput(openLabelFile),
  ]);
  if (onvifInput === undefined || openLabelInput === undefined) {
    return 2;
  }
  const selectedOnvifOptions = onvifOptions.options;
  const selectedOpenLabelOptions = openLabelOptions.options;
  const result = compareAdapters(
    {
      format: "onvif",
      source: onvifInput,
      convert: () =>
        convertOnvifMetadata(onvifInput, selectedOnvifOptions),
    },
    {
      format: "openlabel",
      source: openLabelInput,
      convert: () =>
        convertOpenLabel(openLabelInput, selectedOpenLabelOptions),
    },
    {
      iterations: parsed.iterations,
    },
  );
  console.log(JSON.stringify(result, null, 2));

  const left = result.performance.left.diagnostics;
  const right = result.performance.right.diagnostics;
  const errors =
    left.adapter_errors +
    left.schema_errors +
    left.runtime_errors +
    right.adapter_errors +
    right.schema_errors +
    right.runtime_errors;
  return result.semantics.equivalent && errors === 0 ? 0 : 1;
}

async function runEvaluation(
  corpusFile: string,
  args: string[],
): Promise<number> {
  const parsed = optionValues(
    args,
    new Set(["--iterations"]),
    "evaluation",
  );
  if (parsed.values === undefined) {
    console.error(parsed.error ?? "Invalid evaluation options.");
    return 2;
  }
  const rawIterations = parsed.values.get("--iterations");
  const iterations =
    rawIterations === undefined ? 20 : Number(rawIterations);
  if (
    !Number.isInteger(iterations) ||
    iterations < 1 ||
    iterations > 10_000
  ) {
    console.error(
      "--iterations must be an integer between 1 and 10000.",
    );
    return 2;
  }

  try {
    const report = await evaluateCorpus(corpusFile, { iterations });
    console.log(JSON.stringify(report, null, 2));
    return report.summary.passed ? 0 : 1;
  } catch (error) {
    if (error instanceof EvaluationManifestError) {
      console.error(error.message);
      for (const issue of error.issues) {
        console.error(`  ${issue}`);
      }
      return 2;
    }
    throw error;
  }
}

async function main(): Promise<void> {
  const [command, file, ...args] = process.argv.slice(2);

  if (command === "evaluate" && file !== undefined) {
    process.exitCode = await runEvaluation(file, args);
    return;
  }
  if (command === "compare" && file !== undefined && args[0] !== undefined) {
    process.exitCode = await runComparison(file, args[0], args.slice(1));
    return;
  }
  if (command === "benchmark" && file !== undefined && args[0] !== undefined) {
    process.exitCode = await runBenchmark(file, args[0], args.slice(1));
    return;
  }
  if (command === "import-onvif" && file !== undefined) {
    process.exitCode = await runOnvifImport(file, args);
    return;
  }
  if (command === "import-openlabel" && file !== undefined) {
    process.exitCode = await runOpenLabelImport(file, args);
    return;
  }

  if (
    command === undefined ||
    file === undefined ||
    (command !== "validate" && command !== "inspect")
  ) {
    console.log(usage);
    process.exitCode = command === undefined ? 0 : 2;
    return;
  }

  process.exitCode = await run(command, file);
}

await main();
