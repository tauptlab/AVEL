import { createHash } from "node:crypto";

import type { Producer } from "../types.js";

export const avelIdentifierPattern =
  /^[A-Za-z][A-Za-z0-9._:-]{0,127}$/u;

const identifierSegmentPattern = /^[A-Za-z0-9._:-]+$/u;

export function compactIdentifierPart(value: string): string {
  if (value.length <= 36 && identifierSegmentPattern.test(value)) {
    return value;
  }

  const readablePrefix =
    value
      .replace(/[^A-Za-z0-9._:-]/gu, "_")
      .replace(/^_+|_+$/gu, "")
      .slice(0, 18) || "value";
  const digest = createHash("sha256")
    .update(value)
    .digest("hex")
    .slice(0, 16);
  return `${readablePrefix}-${digest}`;
}

export function isAbsoluteUri(value: string): boolean {
  return URL.canParse(value);
}

export function normalizeUtcDateTime(value: unknown): string | undefined {
  if (
    typeof value !== "string" ||
    !/(?:Z|[+-]\d{2}:\d{2})$/u.test(value)
  ) {
    return undefined;
  }

  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? undefined : date.toISOString();
}

export function isValidProducer(producer: Producer): boolean {
  return (
    typeof producer.name === "string" &&
    producer.name.length >= 1 &&
    producer.name.length <= 128 &&
    typeof producer.version === "string" &&
    producer.version.length >= 1 &&
    producer.version.length <= 64 &&
    (producer.instance === undefined ||
      (typeof producer.instance === "string" &&
        producer.instance.length >= 1 &&
        producer.instance.length <= 128))
  );
}
