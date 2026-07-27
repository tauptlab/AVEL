import type {
  AvelRecord,
  JsonlIssue,
  JsonlParseResult,
  ValidationIssue,
} from "./types.js";
import { validateRecord } from "./validator.js";

function withLine(issue: ValidationIssue, line: number): JsonlIssue {
  return {
    line,
    path: issue.path,
    keyword: issue.keyword,
    message: issue.message,
  };
}

export function parseAvelJsonl(input: string): JsonlParseResult {
  const records: AvelRecord[] = [];
  const issues: JsonlIssue[] = [];
  const lines = input.split(/\r?\n/u);

  for (let index = 0; index < lines.length; index += 1) {
    const lineNumber = index + 1;
    const line = lines[index];

    if (line === undefined || line.trim() === "") {
      continue;
    }

    let value: unknown;

    try {
      value = JSON.parse(line);
    } catch (error) {
      issues.push({
        line: lineNumber,
        path: "/",
        keyword: "json",
        message: error instanceof Error ? error.message : "invalid JSON",
      });
      continue;
    }

    const result = validateRecord(value);
    if (!result.valid) {
      issues.push(...result.issues.map((issue) => withLine(issue, lineNumber)));
      continue;
    }

    records.push(value as AvelRecord);
  }

  return { records, issues };
}
