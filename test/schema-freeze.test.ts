import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";

const schemaUrl = new URL(
  "../../schema/avel-0.1.schema.json",
  import.meta.url,
);
const checksumUrl = new URL(
  "../../schema/avel-0.1.schema.sha256",
  import.meta.url,
);

test("the frozen AVEL 0.1 schema matches its recorded digest", () => {
  const schema = readFileSync(schemaUrl);
  const expected = readFileSync(checksumUrl, "utf8").trim().split(/\s+/u)[0];
  const actual = createHash("sha256").update(schema).digest("hex");

  assert.equal(actual, expected);
});

test("the versioned AVEL-Eval 0.1 schema matches its recorded digest", () => {
  const schema = readFileSync(
    new URL(
      "../../evaluation/avel-eval-0.1.schema.json",
      import.meta.url,
    ),
  );
  const expected = readFileSync(
    new URL(
      "../../evaluation/avel-eval-0.1.schema.sha256",
      import.meta.url,
    ),
    "utf8",
  )
    .trim()
    .split(/\s+/u)[0];
  const actual = createHash("sha256").update(schema).digest("hex");

  assert.equal(actual, expected);
});
