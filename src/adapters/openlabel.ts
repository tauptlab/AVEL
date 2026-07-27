import {
  avelIdentifierPattern,
  compactIdentifierPart,
  isAbsoluteUri,
  isValidProducer,
  normalizeUtcDateTime,
} from "./shared.js";
import type {
  Attributes,
  AvelRecord,
  Bbox2d,
  EntityRecord,
  EvidenceRecord,
  ObservationRecord,
  Producer,
  StreamRecord,
} from "../types.js";

type JsonObject = Record<string, unknown>;

export interface OpenLabelAdapterOptions {
  streamId: string;
  streamUid?: string;
  sourceUri?: string;
  width?: number;
  height?: number;
  frameRate?: number;
  startTime?: string;
  sequenceStart?: number;
  producer?: Producer;
  evidenceUri?: (context: {
    streamId: string;
    streamUid?: string;
    eventTime: string;
    frameNumber: number;
  }) => string;
}

export interface OpenLabelAdapterDiagnostic {
  severity: "error" | "warning";
  code: string;
  message: string;
  frame_number?: number;
  object_uid?: string;
}

export interface OpenLabelConversionResult {
  records: AvelRecord[];
  diagnostics: OpenLabelAdapterDiagnostic[];
}

interface SelectedStream {
  uid?: string;
  definition?: JsonObject;
}

interface OpenLabelObject {
  uid: string;
  definition: JsonObject;
  entityId: string;
}

const supportedObjectData = new Set([
  "bbox",
  "boolean",
  "num",
  "text",
  "vec",
]);

function isJsonObject(value: unknown): value is JsonObject {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function objectEntries(value: unknown): Array<[string, JsonObject]> {
  if (!isJsonObject(value)) {
    return [];
  }
  return Object.entries(value)
    .filter((entry): entry is [string, JsonObject] =>
      isJsonObject(entry[1]),
    )
    .sort(([left], [right]) => left.localeCompare(right, "en"));
}

function finiteNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value)
    ? value
    : undefined;
}

function positiveInteger(value: unknown): number | undefined {
  return Number.isInteger(value) && Number(value) > 0
    ? Number(value)
    : undefined;
}

function compactVocabulary(value: unknown, fallback: string): string {
  if (typeof value !== "string" || value.length === 0) {
    return fallback;
  }
  if (value.length <= 160) {
    return value;
  }
  return `${value.slice(0, 123)}-${compactIdentifierPart(value)}`;
}

function compactName(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length === 0) {
    return undefined;
  }
  return value.length <= 256
    ? value
    : `${value.slice(0, 219)}-${compactIdentifierPart(value)}`;
}

function compactAttributeName(value: string): string {
  const candidate = `openlabel/${value}`;
  return candidate.length <= 160
    ? candidate
    : `openlabel/${value.slice(0, 113)}-${compactIdentifierPart(value)}`;
}

function scalarArray(value: unknown): Array<string | number | boolean | null> | undefined {
  if (
    !Array.isArray(value) ||
    value.length > 256 ||
    !value.every(
      (item) =>
        item === null ||
        typeof item === "string" ||
        typeof item === "boolean" ||
        (typeof item === "number" && Number.isFinite(item)),
    )
  ) {
    return undefined;
  }
  return value as Array<string | number | boolean | null>;
}

function readElementAttributes(data: unknown): Attributes {
  if (!isJsonObject(data)) {
    return {};
  }

  const attributes: Attributes = {};
  for (const kind of ["boolean", "num", "text"] as const) {
    const items = data[kind];
    if (!Array.isArray(items)) {
      continue;
    }
    items.forEach((item, index) => {
      if (!isJsonObject(item)) {
        return;
      }
      const value = item.val;
      if (
        value !== null &&
        typeof value !== "string" &&
        typeof value !== "boolean" &&
        (typeof value !== "number" || !Number.isFinite(value))
      ) {
        return;
      }
      const name =
        typeof item.name === "string" && item.name.length > 0
          ? item.name
          : `${kind}_${index}`;
      attributes[compactAttributeName(name)] = value;
    });
  }

  const vectors = data.vec;
  if (Array.isArray(vectors)) {
    vectors.forEach((item, index) => {
      if (!isJsonObject(item)) {
        return;
      }
      const value = scalarArray(item.val);
      if (value === undefined) {
        return;
      }
      const name =
        typeof item.name === "string" && item.name.length > 0
          ? item.name
          : `vec_${index}`;
      attributes[compactAttributeName(name)] = value;
    });
  }
  return attributes;
}

function mergeAttributes(
  ...attributeSets: Array<Attributes | undefined>
): Attributes {
  return Object.assign({}, ...attributeSets.filter((value) => value !== undefined));
}

function bboxEntries(data: unknown): JsonObject[] {
  if (!isJsonObject(data) || !Array.isArray(data.bbox)) {
    return [];
  }
  return data.bbox.filter(isJsonObject);
}

function readBbox(bbox: JsonObject): Bbox2d | undefined {
  if (
    !Array.isArray(bbox.val) ||
    bbox.val.length !== 4 ||
    !bbox.val.every(
      (value) => typeof value === "number" && Number.isFinite(value),
    )
  ) {
    return undefined;
  }

  const [centerX, centerY, width, height] = bbox.val as [
    number,
    number,
    number,
    number,
  ];
  if (width < 0 || height < 0) {
    return undefined;
  }
  return {
    type: "bbox_2d",
    coordinate_space: "image",
    xywh: [centerX - width / 2, centerY - height / 2, width, height],
  };
}

function readConfidence(
  bbox: JsonObject | undefined,
): { value?: number; invalid: boolean } {
  if (!isJsonObject(bbox?.attributes)) {
    return { invalid: false };
  }
  const numbers = bbox.attributes.num;
  if (!Array.isArray(numbers)) {
    return { invalid: false };
  }
  const score = numbers.find(
    (item) =>
      isJsonObject(item) &&
      typeof item.name === "string" &&
      ["score", "confidence"].includes(item.name.toLowerCase()),
  );
  if (!isJsonObject(score)) {
    return { invalid: false };
  }
  const value = finiteNumber(score.val);
  if (value === undefined || value < 0 || value > 1) {
    return { invalid: true };
  }
  return { value, invalid: false };
}

function intrinsicDimensions(
  stream: JsonObject | undefined,
): { width?: number; height?: number } {
  const properties = isJsonObject(stream?.stream_properties)
    ? stream.stream_properties
    : undefined;
  if (properties === undefined) {
    return {};
  }

  for (const key of ["intrinsics_pinhole", "intrinsics_fisheye"]) {
    const intrinsics = properties[key];
    if (!isJsonObject(intrinsics)) {
      continue;
    }
    const width = positiveInteger(intrinsics.width_px);
    const height = positiveInteger(intrinsics.height_px);
    return {
      ...(width === undefined ? {} : { width }),
      ...(height === undefined ? {} : { height }),
    };
  }
  return {};
}

function logicalEvidenceUri(
  streamId: string,
  frameNumber: number,
): string {
  return `urn:avel:openlabel-frame:${compactIdentifierPart(streamId)}:${frameNumber}`;
}

export class OpenLabelAvelAdapter {
  private readonly options: OpenLabelAdapterOptions;
  private readonly producer: Producer;
  private sequence: number;

  constructor(options: OpenLabelAdapterOptions) {
    this.options =
      options.producer === undefined
        ? { ...options }
        : { ...options, producer: { ...options.producer } };
    this.producer = this.options.producer ?? {
      name: "avel-openlabel-adapter",
      version: "0.1.0",
    };
    this.sequence = options.sequenceStart ?? 0;
  }

  convert(input: string): OpenLabelConversionResult {
    this.sequence = this.options.sequenceStart ?? 0;
    const diagnostics = this.optionDiagnostics();
    const records: AvelRecord[] = [];
    if (diagnostics.some((issue) => issue.severity === "error")) {
      return { records, diagnostics };
    }

    let document: unknown;
    try {
      document = JSON.parse(input) as unknown;
    } catch (error) {
      diagnostics.push({
        severity: "error",
        code: "invalid_json",
        message:
          error instanceof Error ? error.message : "Input is not valid JSON.",
      });
      return { records, diagnostics };
    }

    const root = isJsonObject(document) && isJsonObject(document.openlabel)
      ? document.openlabel
      : undefined;
    if (root === undefined) {
      diagnostics.push({
        severity: "error",
        code: "missing_openlabel_root",
        message: 'Input must contain an "openlabel" object.',
      });
      return { records, diagnostics };
    }

    const schemaVersion = isJsonObject(root.metadata)
      ? root.metadata.schema_version
      : undefined;
    if (schemaVersion !== "1.0.0") {
      diagnostics.push({
        severity: "error",
        code: "unsupported_schema_version",
        message: 'OpenLABEL metadata.schema_version must be "1.0.0".',
      });
      return { records, diagnostics };
    }

    this.reportUnsupportedRootContent(root, diagnostics);
    const stream = this.selectStream(root.streams, diagnostics);
    if (stream === undefined) {
      return { records, diagnostics };
    }
    if (
      this.options.sourceUri === undefined &&
      typeof stream.definition?.uri === "string" &&
      !isAbsoluteUri(stream.definition.uri)
    ) {
      diagnostics.push({
        severity: "warning",
        code: "relative_stream_uri",
        message:
          "OpenLABEL stream URI is relative; it was omitted from the AVEL stream declaration.",
      });
    }

    const frames = objectEntries(root.frames)
      .map(([key, value]) => ({ number: Number(key), value }))
      .filter((frame) => Number.isSafeInteger(frame.number) && frame.number >= 0)
      .sort((left, right) => left.number - right.number);
    if (frames.length === 0) {
      diagnostics.push({
        severity: "error",
        code: "no_frames",
        message: "OpenLABEL input contains no non-negative integer frames.",
      });
      return { records, diagnostics };
    }

    const objects = new Map<string, OpenLabelObject>();
    for (const [uid, definition] of objectEntries(root.objects)) {
      objects.set(uid, {
        uid,
        definition,
        entityId: this.entityId(uid),
      });
    }

    let streamEmitted = false;
    const emittedEntities = new Set<string>();
    for (const frame of frames) {
      const eventTime = this.resolveFrameTime(frame.number, frame.value);
      if (eventTime === undefined) {
        diagnostics.push({
          severity: "error",
          code: "unresolved_frame_time",
          message:
            "Frame needs an RFC 3339 timestamp or adapter startTime and frameRate.",
          frame_number: frame.number,
        });
        continue;
      }

      if (!streamEmitted) {
        records.push(this.createStreamRecord(eventTime, stream));
        streamEmitted = true;
      }

      const evidenceId =
        `openlabel:evidence:${compactIdentifierPart(this.options.streamId)}:${frame.number}`;
      const evidenceUri = this.resolveEvidenceUri(
        frame.number,
        eventTime,
        stream.uid,
        diagnostics,
      );
      records.push(
        this.createEvidenceRecord(
          eventTime,
          frame.number,
          evidenceId,
          evidenceUri,
        ),
      );

      const frameObjects = isJsonObject(frame.value.objects)
        ? objectEntries(frame.value.objects)
        : [];
      for (const [uid, frameObject] of frameObjects) {
        let object = objects.get(uid);
        if (object === undefined) {
          object = {
            uid,
            definition: {
              name: uid,
              type: "tracked_object",
            },
            entityId: this.entityId(uid),
          };
          objects.set(uid, object);
          diagnostics.push({
            severity: "warning",
            code: "undeclared_object",
            message: `Frame references undeclared object "${uid}"; a fallback entity was created.`,
            frame_number: frame.number,
            object_uid: uid,
          });
        }

        if (!emittedEntities.has(uid)) {
          records.push(this.createEntityRecord(eventTime, object));
          emittedEntities.add(uid);
        }

        const staticData = isJsonObject(object.definition.object_data)
          ? object.definition.object_data
          : undefined;
        const dynamicData = isJsonObject(frameObject.object_data)
          ? frameObject.object_data
          : undefined;
        this.reportUnsupportedObjectData(
          staticData,
          frame.number,
          uid,
          diagnostics,
        );
        this.reportUnsupportedObjectData(
          dynamicData,
          frame.number,
          uid,
          diagnostics,
        );

        const dynamicBboxes = bboxEntries(dynamicData);
        const staticBboxes = bboxEntries(staticData);
        const bboxes =
          dynamicBboxes.length > 0 ? dynamicBboxes : staticBboxes;
        if (bboxes.length > 1) {
          diagnostics.push({
            severity: "warning",
            code: "multiple_bboxes",
            message: "AVEL 0.1 keeps the first OpenLABEL bbox for an object frame.",
            frame_number: frame.number,
            object_uid: uid,
          });
        }
        const sourceBbox = bboxes[0];
        const geometry =
          sourceBbox === undefined ? undefined : readBbox(sourceBbox);
        if (sourceBbox !== undefined && geometry === undefined) {
          diagnostics.push({
            severity: "error",
            code: "invalid_bbox",
            message:
              "OpenLABEL bbox val must contain finite [center_x, center_y, width, height] values with non-negative dimensions.",
            frame_number: frame.number,
            object_uid: uid,
          });
        }

        const confidence = readConfidence(sourceBbox);
        if (confidence.invalid) {
          diagnostics.push({
            severity: "warning",
            code: "invalid_confidence",
            message:
              "OpenLABEL bbox score/confidence must be between zero and one; it was omitted.",
            frame_number: frame.number,
            object_uid: uid,
          });
        }

        const attributes = mergeAttributes(
          {
            "openlabel/object_uid": uid,
            "openlabel/frame_number": frame.number,
          },
          readElementAttributes(staticData),
          readElementAttributes(dynamicData),
          readElementAttributes(sourceBbox?.attributes),
          sourceBbox === undefined
            ? undefined
            : {
                "openlabel/bbox_name":
                  typeof sourceBbox.name === "string"
                    ? sourceBbox.name
                    : "bbox",
              },
        );
        records.push(
          this.createObservationRecord({
            eventTime,
            frameNumber: frame.number,
            object,
            evidenceId,
            attributes,
            geometry,
            confidence: confidence.value,
          }),
        );
      }
    }

    if (!streamEmitted) {
      records.length = 0;
    }
    return { records, diagnostics };
  }

  private optionDiagnostics(): OpenLabelAdapterDiagnostic[] {
    const diagnostics: OpenLabelAdapterDiagnostic[] = [];
    if (!avelIdentifierPattern.test(this.options.streamId)) {
      diagnostics.push({
        severity: "error",
        code: "invalid_stream_id",
        message:
          "streamId must be an AVEL identifier beginning with an ASCII letter.",
      });
    }
    if (!Number.isInteger(this.sequence) || this.sequence < 0) {
      diagnostics.push({
        severity: "error",
        code: "invalid_sequence_start",
        message: "sequenceStart must be a non-negative integer.",
      });
    }
    if (
      this.options.sourceUri !== undefined &&
      !isAbsoluteUri(this.options.sourceUri)
    ) {
      diagnostics.push({
        severity: "error",
        code: "invalid_source_uri",
        message: "sourceUri must be an absolute URI.",
      });
    }
    for (const [name, value] of [
      ["width", this.options.width],
      ["height", this.options.height],
    ] as const) {
      if (
        value !== undefined &&
        (!Number.isInteger(value) || value < 1)
      ) {
        diagnostics.push({
          severity: "error",
          code: `invalid_${name}`,
          message: `${name} must be a positive integer.`,
        });
      }
    }
    if (
      this.options.frameRate !== undefined &&
      (!Number.isFinite(this.options.frameRate) || this.options.frameRate <= 0)
    ) {
      diagnostics.push({
        severity: "error",
        code: "invalid_frame_rate",
        message: "frameRate must be greater than zero.",
      });
    }
    if (
      this.options.startTime !== undefined &&
      normalizeUtcDateTime(this.options.startTime) === undefined
    ) {
      diagnostics.push({
        severity: "error",
        code: "invalid_start_time",
        message: "startTime must be an RFC 3339 timestamp with a UTC offset.",
      });
    }
    if (!isValidProducer(this.producer)) {
      diagnostics.push({
        severity: "error",
        code: "invalid_producer",
        message:
          "producer must satisfy the AVEL 0.1 name, version, and instance limits.",
      });
    }
    return diagnostics;
  }

  private selectStream(
    value: unknown,
    diagnostics: OpenLabelAdapterDiagnostic[],
  ): SelectedStream | undefined {
    const streams = objectEntries(value);
    if (this.options.streamUid !== undefined) {
      const definition = streams.find(
        ([uid]) => uid === this.options.streamUid,
      )?.[1];
      if (definition === undefined) {
        diagnostics.push({
          severity: "error",
          code: "unknown_stream_uid",
          message: `OpenLABEL stream "${this.options.streamUid}" was not found.`,
        });
        return undefined;
      }
      if (definition.type !== "camera") {
        diagnostics.push({
          severity: "error",
          code: "unsupported_stream_type",
          message: "AVEL 0.1 OpenLABEL profile requires a camera stream.",
        });
        return undefined;
      }
      return { uid: this.options.streamUid, definition };
    }

    const cameras = streams.filter(([, stream]) => stream.type === "camera");
    if (cameras.length > 1) {
      diagnostics.push({
        severity: "error",
        code: "ambiguous_camera_stream",
        message:
          "OpenLABEL input has multiple camera streams; select one with streamUid.",
      });
      return undefined;
    }
    const camera = cameras[0];
    if (camera !== undefined) {
      return { uid: camera[0], definition: camera[1] };
    }
    if (streams.length > 0) {
      diagnostics.push({
        severity: "error",
        code: "no_camera_stream",
        message: "OpenLABEL input contains streams but no camera stream.",
      });
      return undefined;
    }
    diagnostics.push({
      severity: "warning",
      code: "missing_stream_definition",
      message:
        "OpenLABEL input has no stream definition; adapter options provide the AVEL stream metadata.",
    });
    return {};
  }

  private reportUnsupportedRootContent(
    root: JsonObject,
    diagnostics: OpenLabelAdapterDiagnostic[],
  ): void {
    for (const key of [
      "actions",
      "contexts",
      "events",
      "relations",
      "tags",
    ]) {
      if (objectEntries(root[key]).length > 0) {
        diagnostics.push({
          severity: "warning",
          code: "unsupported_root_content",
          message: `OpenLABEL ${key} are not converted by the AVEL 0.1 adapter profile.`,
        });
      }
    }
  }

  private reportUnsupportedObjectData(
    data: JsonObject | undefined,
    frameNumber: number,
    objectUid: string,
    diagnostics: OpenLabelAdapterDiagnostic[],
  ): void {
    if (data === undefined) {
      return;
    }
    const unsupported = Object.keys(data).filter(
      (key) =>
        !supportedObjectData.has(key) &&
        Array.isArray(data[key]) &&
        data[key].length > 0,
    );
    if (unsupported.length > 0) {
      diagnostics.push({
        severity: "warning",
        code: "unsupported_object_data",
        message: `OpenLABEL object data not converted: ${unsupported.join(", ")}.`,
        frame_number: frameNumber,
        object_uid: objectUid,
      });
    }
  }

  private resolveFrameTime(
    frameNumber: number,
    frame: JsonObject,
  ): string | undefined {
    const properties = isJsonObject(frame.frame_properties)
      ? frame.frame_properties
      : undefined;
    const timestamp = properties?.timestamp;
    const directTime = normalizeUtcDateTime(timestamp);
    if (directTime !== undefined) {
      return directTime;
    }

    const startTime =
      this.options.startTime === undefined
        ? undefined
        : normalizeUtcDateTime(this.options.startTime);
    if (startTime === undefined || this.options.frameRate === undefined) {
      return undefined;
    }
    const milliseconds = new Date(startTime).valueOf() +
      (frameNumber / this.options.frameRate) * 1_000;
    return new Date(milliseconds).toISOString();
  }

  private resolveEvidenceUri(
    frameNumber: number,
    eventTime: string,
    streamUid: string | undefined,
    diagnostics: OpenLabelAdapterDiagnostic[],
  ): string {
    if (this.options.evidenceUri === undefined) {
      return logicalEvidenceUri(this.options.streamId, frameNumber);
    }
    try {
      const candidate = this.options.evidenceUri({
        streamId: this.options.streamId,
        ...(streamUid === undefined ? {} : { streamUid }),
        eventTime,
        frameNumber,
      });
      if (isAbsoluteUri(candidate)) {
        return candidate;
      }
      diagnostics.push({
        severity: "warning",
        code: "invalid_evidence_uri",
        message:
          "Evidence URI factory returned a non-absolute URI; a logical URI was used.",
        frame_number: frameNumber,
      });
    } catch (error) {
      diagnostics.push({
        severity: "warning",
        code: "evidence_uri_factory_failed",
        message:
          error instanceof Error
            ? error.message
            : "Evidence URI factory failed.",
        frame_number: frameNumber,
      });
    }
    return logicalEvidenceUri(this.options.streamId, frameNumber);
  }

  private nextSequence(): number {
    const value = this.sequence;
    this.sequence += 1;
    return value;
  }

  private baseRecord(
    kind: AvelRecord["kind"],
    recordId: string,
    eventTime: string,
  ) {
    return {
      avel: "0.1" as const,
      kind,
      record_id: recordId,
      stream_id: this.options.streamId,
      sequence: this.nextSequence(),
      event_time: eventTime,
      producer: this.producer,
    };
  }

  private createStreamRecord(
    eventTime: string,
    selected: SelectedStream,
  ): StreamRecord {
    const dimensions = intrinsicDimensions(selected.definition);
    const width = this.options.width ?? dimensions.width;
    const height = this.options.height ?? dimensions.height;
    const candidateSourceUri =
      this.options.sourceUri ??
      (typeof selected.definition?.uri === "string"
        ? selected.definition.uri
        : undefined);
    const sourceUri =
      candidateSourceUri !== undefined && isAbsoluteUri(candidateSourceUri)
        ? candidateSourceUri
        : undefined;
    return {
      ...this.baseRecord(
        "stream",
        `openlabel:record:${compactIdentifierPart(this.options.streamId)}:stream`,
        eventTime,
      ),
      kind: "stream",
      stream: {
        media_type: "video",
        clock: "utc",
        ...(sourceUri === undefined ? {} : { source_uri: sourceUri }),
        ...(width === undefined ? {} : { width }),
        ...(height === undefined ? {} : { height }),
        ...(this.options.frameRate === undefined
          ? {}
          : { frame_rate: this.options.frameRate }),
      },
    };
  }

  private entityId(uid: string): string {
    return `openlabel:${compactIdentifierPart(this.options.streamId)}:object:${compactIdentifierPart(uid)}`;
  }

  private createEntityRecord(
    eventTime: string,
    object: OpenLabelObject,
  ): EntityRecord {
    const name = compactName(object.definition.name);
    return {
      ...this.baseRecord(
        "entity",
        `openlabel:record:${compactIdentifierPart(this.options.streamId)}:entity:${compactIdentifierPart(object.uid)}`,
        eventTime,
      ),
      kind: "entity",
      entity: {
        entity_id: object.entityId,
        type: compactVocabulary(
          object.definition.type,
          "tracked_object",
        ),
        ...(name === undefined ? {} : { name }),
        attributes: {
          "openlabel/object_uid": object.uid,
          ...readElementAttributes(object.definition.object_data),
        },
      },
    };
  }

  private createEvidenceRecord(
    eventTime: string,
    frameNumber: number,
    evidenceId: string,
    uri: string,
  ): EvidenceRecord {
    return {
      ...this.baseRecord(
        "evidence",
        `openlabel:record:${compactIdentifierPart(this.options.streamId)}:evidence:${frameNumber}`,
        eventTime,
      ),
      kind: "evidence",
      evidence: {
        evidence_id: evidenceId,
        media_type: "video_frame",
        uri,
        start_time: eventTime,
        end_time: eventTime,
      },
    };
  }

  private createObservationRecord(input: {
    eventTime: string;
    frameNumber: number;
    object: OpenLabelObject;
    evidenceId: string;
    attributes: Attributes;
    geometry: Bbox2d | undefined;
    confidence: number | undefined;
  }): ObservationRecord {
    return {
      ...this.baseRecord(
        "observe",
        `openlabel:record:${compactIdentifierPart(this.options.streamId)}:observe:${compactIdentifierPart(input.object.uid)}:${input.frameNumber}`,
        input.eventTime,
      ),
      kind: "observe",
      subject: input.object.entityId,
      attributes: input.attributes,
      ...(input.geometry === undefined ? {} : { geometry: input.geometry }),
      ...(input.confidence === undefined
        ? {}
        : { confidence: input.confidence }),
      evidence: [input.evidenceId],
    };
  }
}

export function convertOpenLabel(
  input: string,
  options: OpenLabelAdapterOptions,
): OpenLabelConversionResult {
  return new OpenLabelAvelAdapter(options).convert(input);
}
