import { readFileSync } from "node:fs";

import {
  Ajv2020,
  type ErrorObject,
} from "ajv/dist/2020.js";
import * as formatsModule from "ajv-formats";
import type { FormatsPlugin } from "ajv-formats";

import type { AvelRecord, ValidationIssue } from "./types.js";

const schemaUrl = new URL("../../schema/avel-0.1.schema.json", import.meta.url);
const schema = JSON.parse(readFileSync(schemaUrl, "utf8")) as object;

const ajv = new Ajv2020({
  allErrors: true,
  strict: true,
  strictRequired: false,
  verbose: false,
});

const addFormats = formatsModule.default as unknown as FormatsPlugin;
addFormats(ajv);

const validateAvel = ajv.compile<AvelRecord>(schema);

function toIssue(error: ErrorObject): ValidationIssue {
  return {
    path: error.instancePath || "/",
    keyword: error.keyword,
    message: error.message ?? "schema validation failed",
  };
}

export interface RecordValidationResult {
  valid: boolean;
  issues: ValidationIssue[];
}

export function validateRecord(value: unknown): RecordValidationResult {
  const valid = validateAvel(value);

  return {
    valid,
    issues: valid ? [] : (validateAvel.errors ?? []).map(toIssue),
  };
}

export function isAvelRecord(value: unknown): value is AvelRecord {
  return validateAvel(value);
}
