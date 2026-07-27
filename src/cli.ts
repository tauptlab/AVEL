#!/usr/bin/env node

import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

import { parseAvelJsonl } from "./jsonl.js";
import { AvelRuntime, type RuntimeDiagnostic } from "./runtime.js";
import type { JsonlIssue } from "./types.js";

const usage = `AVEL 0.1 reference CLI

Usage:
  avel validate <file.avel.jsonl>
  avel inspect <file.avel.jsonl>

Commands:
  validate  Validate JSON, schema, identities, ordering, and references.
  inspect   Validate and print the projected semantic state as JSON.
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

async function run(command: string, file: string): Promise<number> {
  const path = resolve(file);
  let input: string;

  try {
    input = await readFile(path, "utf8");
  } catch (error) {
    console.error(
      `Unable to read "${path}": ${error instanceof Error ? error.message : String(error)}`,
    );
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

async function main(): Promise<void> {
  const [command, file] = process.argv.slice(2);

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
