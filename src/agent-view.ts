import { AvelRuntime } from "./runtime.js";
import type {
  AttributeValue,
  AvelRecord,
  Bbox2d,
  EntityRecord,
  EvidenceRecord,
  ObservationRecord,
  StreamRecord,
} from "./types.js";

export const AVEL_AGENT_VIEW_VERSION = "0.1" as const;

export interface AgentViewEvidence {
  id: string;
  uri: string;
}

export interface AgentViewObservation {
  id: string;
  type: string;
  bbox_xywh?: [number, number, number, number];
  coordinate_space?: Bbox2d["coordinate_space"];
  confidence?: number;
  attributes?: Record<string, AttributeValue>;
}

export interface AgentViewFrame {
  frame?: number;
  event_time: string;
  evidence: AgentViewEvidence[];
  observations: AgentViewObservation[];
}

export interface TemporalAgentView {
  avel_agent_view: typeof AVEL_AGENT_VIEW_VERSION;
  stream: {
    id: string;
    width?: number;
    height?: number;
    frame_rate?: number;
  };
  frames: AgentViewFrame[];
}

function sourceAttributeName(name: string): string {
  return name.includes("/") ? (name.split("/").at(-1) ?? name) : name;
}

function sourceObjectId(entity: EntityRecord | undefined): string | undefined {
  const attributes = entity?.entity.attributes;
  if (attributes === undefined) {
    return undefined;
  }

  for (const [name, value] of Object.entries(attributes)) {
    if (
      ["object_uid", "object_token"].includes(sourceAttributeName(name)) &&
      typeof value === "string"
    ) {
      return value;
    }
  }
  return undefined;
}

function sourceFrameNumber(
  observation: ObservationRecord,
): number | undefined {
  for (const [name, value] of Object.entries(observation.attributes ?? {})) {
    if (
      sourceAttributeName(name) === "frame_number" &&
      typeof value === "number" &&
      Number.isSafeInteger(value) &&
      value >= 0
    ) {
      return value;
    }
  }
  return undefined;
}

const redundantObservationAttributes = new Set([
  "bbox_name",
  "frame_number",
  "object_token",
  "object_uid",
]);

function compactAttributes(
  attributes: ObservationRecord["attributes"],
): Record<string, AttributeValue> | undefined {
  if (attributes === undefined) {
    return undefined;
  }

  const entries = Object.entries(attributes)
    .map(
      ([originalName, value]) =>
        ({
          originalName,
          compactName: sourceAttributeName(originalName),
          value,
        }) as const,
    )
    .filter(
      ({ compactName }) =>
        !redundantObservationAttributes.has(compactName),
    );
  const compactNameCounts = new Map<string, number>();
  for (const { compactName } of entries) {
    compactNameCounts.set(
      compactName,
      (compactNameCounts.get(compactName) ?? 0) + 1,
    );
  }
  const result = Object.fromEntries(
    entries
      .map(({ originalName, compactName, value }) => [
        compactNameCounts.get(compactName) === 1
          ? compactName
          : originalName,
        value,
      ] as const)
      .sort(([left], [right]) => left.localeCompare(right, "en")),
  );
  return Object.keys(result).length === 0 ? undefined : result;
}

function compareFrames(left: AgentViewFrame, right: AgentViewFrame): number {
  if (left.frame !== undefined && right.frame !== undefined) {
    return left.frame - right.frame;
  }
  if (left.frame !== undefined) {
    return -1;
  }
  if (right.frame !== undefined) {
    return 1;
  }
  return left.event_time.localeCompare(right.event_time, "en");
}

/**
 * Projects effective AVEL observations into a deterministic, temporal prompt
 * surface. This is a non-normative view of the append-only AVEL log, not a
 * replacement serialization for the AVEL 0.1 record schema.
 */
export function createTemporalAgentView(
  records: readonly AvelRecord[],
): TemporalAgentView {
  const streamRecord = records.find(
    (record): record is StreamRecord => record.kind === "stream",
  );
  if (streamRecord === undefined) {
    throw new Error("A temporal agent view requires a stream declaration.");
  }

  const entities = new Map(
    records
      .filter((record): record is EntityRecord => record.kind === "entity")
      .map((record) => [record.entity.entity_id, record]),
  );
  const evidence = new Map(
    records
      .filter((record): record is EvidenceRecord => record.kind === "evidence")
      .map((record) => [record.evidence.evidence_id, record]),
  );

  const runtime = new AvelRuntime();
  runtime.applyAll(records);
  const dispositions = runtime.snapshot().assertions;
  const frames = new Map<string, AgentViewFrame>();

  for (const record of records) {
    if (record.kind !== "observe") {
      continue;
    }
    const disposition = dispositions[record.record_id];
    if (disposition === "retracted" || disposition === "superseded") {
      continue;
    }

    const frameNumber = sourceFrameNumber(record);
    const key =
      frameNumber === undefined
        ? `time:${record.event_time}`
        : `frame:${frameNumber}`;
    let frame = frames.get(key);
    if (frame === undefined) {
      frame = {
        ...(frameNumber === undefined ? {} : { frame: frameNumber }),
        event_time: record.event_time,
        evidence: [],
        observations: [],
      };
      frames.set(key, frame);
    }

    for (const evidenceId of record.evidence) {
      if (frame.evidence.some((item) => item.id === evidenceId)) {
        continue;
      }
      const declaration = evidence.get(evidenceId);
      frame.evidence.push({
        id: evidenceId,
        uri: declaration?.evidence.uri ?? `urn:avel:unresolved:${evidenceId}`,
      });
    }

    const entity = entities.get(record.subject);
    const attributes = compactAttributes(record.attributes);
    frame.observations.push({
      id: sourceObjectId(entity) ?? record.subject,
      type: entity?.entity.type ?? "unknown",
      ...(record.geometry === undefined
        ? {}
        : {
            bbox_xywh: [...record.geometry.xywh] as [
              number,
              number,
              number,
              number,
            ],
            coordinate_space: record.geometry.coordinate_space,
          }),
      ...(record.confidence === undefined
        ? {}
        : { confidence: record.confidence }),
      ...(attributes === undefined ? {} : { attributes }),
    });
  }

  const orderedFrames = [...frames.values()].sort(compareFrames);
  for (const frame of orderedFrames) {
    frame.evidence.sort((left, right) => left.id.localeCompare(right.id, "en"));
    frame.observations.sort((left, right) =>
      left.id.localeCompare(right.id, "en"),
    );
  }

  return {
    avel_agent_view: AVEL_AGENT_VIEW_VERSION,
    stream: {
      id: streamRecord.stream_id,
      ...(streamRecord.stream.width === undefined
        ? {}
        : { width: streamRecord.stream.width }),
      ...(streamRecord.stream.height === undefined
        ? {}
        : { height: streamRecord.stream.height }),
      ...(streamRecord.stream.frame_rate === undefined
        ? {}
        : { frame_rate: streamRecord.stream.frame_rate }),
    },
    frames: orderedFrames,
  };
}

export function serializeTemporalAgentView(
  records: readonly AvelRecord[],
): string {
  return JSON.stringify(createTemporalAgentView(records));
}
