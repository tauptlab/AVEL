#!/usr/bin/env node

import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

import {
  convertOnvifMetadata,
  type OnvifAdapterDiagnostic,
  type OnvifAdapterOptions,
} from "./adapters/onvif.js";
import { parseAvelJsonl } from "./jsonl.js";
import { AvelRuntime, type RuntimeDiagnostic } from "./runtime.js";
import type { JsonlIssue } from "./types.js";

const usage = `AVEL 0.1 reference CLI

Usage:
  avel validate <file.avel.jsonl>
  avel inspect <file.avel.jsonl>
  avel import-onvif <metadata.xml> --stream-id <id> [options]

Commands:
  validate  Validate JSON, schema, identities, ordering, and references.
  inspect   Validate and print the projected semantic state as JSON.
  import-onvif
            Convert ONVIF Scene Description XML to AVEL JSONL on stdout.

ONVIF options:
  --stream-id <id>       Required AVEL stream identifier.
  --source-uri <uri>     Optional source video URI.
  --sequence-start <n>   Initial AVEL sequence, default 0.
  --width <pixels>       Optional video width.
  --height <pixels>      Optional video height.
  --frame-rate <fps>     Optional video frame rate.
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

function importOptions(
  args: string[],
): { options?: OnvifAdapterOptions; error?: string } {
  const values = new Map<string, string>();
  const supported = new Set([
    "--stream-id",
    "--source-uri",
    "--sequence-start",
    "--width",
    "--height",
    "--frame-rate",
  ]);

  for (let index = 0; index < args.length; index += 2) {
    const name = args[index];
    const value = args[index + 1];
    if (name === undefined || !supported.has(name)) {
      return { error: `Unknown ONVIF option "${name ?? ""}".` };
    }
    if (value === undefined || value.startsWith("--")) {
      return { error: `Option "${name}" requires a value.` };
    }
    values.set(name, value);
  }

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

async function runOnvifImport(
  file: string,
  args: string[],
): Promise<number> {
  const parsedOptions = importOptions(args);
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

async function main(): Promise<void> {
  const [command, file, ...args] = process.argv.slice(2);

  if (command === "import-onvif" && file !== undefined) {
    process.exitCode = await runOnvifImport(file, args);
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
