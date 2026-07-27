import { createHash } from "node:crypto";

import { XMLParser, XMLValidator } from "fast-xml-parser";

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

type XmlObject = Record<string, unknown>;

export interface OnvifAdapterOptions {
  streamId: string;
  sourceUri?: string;
  width?: number;
  height?: number;
  frameRate?: number;
  sequenceStart?: number;
  producer?: Producer;
  evidenceUri?: (context: {
    streamId: string;
    eventTime: string;
    frameIndex: number;
  }) => string;
}

export interface OnvifAdapterDiagnostic {
  severity: "error" | "warning";
  code: string;
  message: string;
  frame_index?: number;
  object_id?: string;
}

export interface OnvifConversionResult {
  records: AvelRecord[];
  diagnostics: OnvifAdapterDiagnostic[];
}

interface AxisTransform {
  scaleX: number;
  scaleY: number;
  translateX: number;
  translateY: number;
}

interface ClassCandidate {
  label: string;
  likelihood?: number;
  invalidLikelihood?: boolean;
}

const identityTransform: AxisTransform = {
  scaleX: 1,
  scaleY: 1,
  translateX: 0,
  translateY: 0,
};

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  removeNSPrefix: true,
  parseAttributeValue: true,
  parseTagValue: true,
  trimValues: true,
  processEntities: false,
  maxNestedTags: 128,
});

const avelIdentifierPattern = /^[A-Za-z][A-Za-z0-9._:-]{0,127}$/u;
const identifierSegmentPattern = /^[A-Za-z0-9._:-]+$/u;

function isXmlObject(value: unknown): value is XmlObject {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function asArray(value: unknown): unknown[] {
  if (value === undefined) {
    return [];
  }
  return Array.isArray(value) ? value : [value];
}

function asObjects(value: unknown): XmlObject[] {
  return asArray(value).filter(isXmlObject);
}

function firstObject(value: unknown): XmlObject | undefined {
  return asObjects(value)[0];
}

function textValue(value: unknown): string | undefined {
  if (
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
  ) {
    return String(value);
  }
  if (isXmlObject(value)) {
    return textValue(value["#text"]);
  }
  return undefined;
}

function finiteNumber(value: unknown): number | undefined {
  const parsed =
    typeof value === "number" ? value : Number.parseFloat(String(value));
  return Number.isFinite(parsed) ? parsed : undefined;
}

function hasChild(node: XmlObject | undefined, key: string): boolean {
  return node !== undefined && Object.hasOwn(node, key);
}

function collectFrames(value: unknown, target: XmlObject[]): void {
  if (Array.isArray(value)) {
    for (const child of value) {
      collectFrames(child, target);
    }
    return;
  }

  if (!isXmlObject(value)) {
    return;
  }

  for (const [key, child] of Object.entries(value)) {
    if (key === "Frame") {
      target.push(...asObjects(child));
    } else {
      collectFrames(child, target);
    }
  }
}

function normalizeUtcDateTime(value: unknown): string | undefined {
  const text = textValue(value);
  if (
    text === undefined ||
    !/(?:Z|[+-]\d{2}:\d{2})$/u.test(text)
  ) {
    return undefined;
  }

  const date = new Date(text);
  return Number.isNaN(date.valueOf()) ? undefined : date.toISOString();
}

function safeIdentifierPart(value: string): string {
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

function timeIdentifier(value: string): string {
  return value.replace(/[^0-9A-Za-z]/gu, "");
}

function readTransform(node: unknown): AxisTransform {
  const transform = firstObject(node);
  if (transform === undefined) {
    return identityTransform;
  }

  const scale = firstObject(transform.Scale);
  const translate = firstObject(transform.Translate);

  return {
    scaleX: finiteNumber(scale?.["@_x"]) ?? 1,
    scaleY: finiteNumber(scale?.["@_y"]) ?? 1,
    translateX: finiteNumber(translate?.["@_x"]) ?? 0,
    translateY: finiteNumber(translate?.["@_y"]) ?? 0,
  };
}

function composeTransform(
  parent: AxisTransform,
  child: AxisTransform,
): AxisTransform {
  return {
    scaleX: parent.scaleX * child.scaleX,
    scaleY: parent.scaleY * child.scaleY,
    translateX: parent.translateX + parent.scaleX * child.translateX,
    translateY: parent.translateY + parent.scaleY * child.translateY,
  };
}

function applyX(transform: AxisTransform, x: number): number {
  return transform.translateX + transform.scaleX * x;
}

function applyY(transform: AxisTransform, y: number): number {
  return transform.translateY + transform.scaleY * y;
}

function roundCoordinate(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

function readBoundingBox(
  appearance: XmlObject | undefined,
  frameTransform: AxisTransform,
): Bbox2d | undefined {
  const shape = firstObject(appearance?.Shape);
  const bounds = firstObject(shape?.BoundingBox);
  if (bounds === undefined) {
    return undefined;
  }

  const left = finiteNumber(bounds["@_left"]);
  const right = finiteNumber(bounds["@_right"]);
  const top = finiteNumber(bounds["@_top"]);
  const bottom = finiteNumber(bounds["@_bottom"]);
  if (
    left === undefined ||
    right === undefined ||
    top === undefined ||
    bottom === undefined
  ) {
    return undefined;
  }

  const appearanceTransform = readTransform(appearance?.Transformation);
  const transform = composeTransform(frameTransform, appearanceTransform);
  const x1 = applyX(transform, left);
  const x2 = applyX(transform, right);
  const y1 = applyY(transform, top);
  const y2 = applyY(transform, bottom);
  const xMin = Math.min(x1, x2);
  const xMax = Math.max(x1, x2);
  const yMin = Math.min(y1, y2);
  const yMax = Math.max(y1, y2);

  return {
    type: "bbox_2d",
    coordinate_space: "normalized",
    xywh: [
      roundCoordinate((xMin + 1) / 2),
      roundCoordinate((1 - yMax) / 2),
      roundCoordinate((xMax - xMin) / 2),
      roundCoordinate((yMax - yMin) / 2),
    ],
  };
}

function directClassCandidates(classNode: XmlObject): ClassCandidate[] {
  return asArray(classNode.Type)
    .map((value): ClassCandidate | undefined => {
      const label = textValue(value);
      if (label === undefined || label.length === 0) {
        return undefined;
      }

      const parsedLikelihood = isXmlObject(value)
        ? finiteNumber(value["@_Likelihood"] ?? value["@_likelihood"])
        : undefined;
      if (parsedLikelihood === undefined) {
        return { label };
      }
      if (parsedLikelihood < 0 || parsedLikelihood > 1) {
        return { label, invalidLikelihood: true };
      }
      return { label, likelihood: parsedLikelihood };
    })
    .filter((value): value is ClassCandidate => value !== undefined);
}

function nestedClassCandidates(classNode: XmlObject): ClassCandidate[] {
  return asObjects(classNode.ClassCandidate)
    .map((candidate): ClassCandidate | undefined => {
      const label = textValue(candidate.Type);
      if (label === undefined || label.length === 0) {
        return undefined;
      }

      const parsedLikelihood = finiteNumber(candidate.Likelihood);
      if (parsedLikelihood === undefined) {
        return { label };
      }
      if (parsedLikelihood < 0 || parsedLikelihood > 1) {
        return { label, invalidLikelihood: true };
      }
      return { label, likelihood: parsedLikelihood };
    })
    .filter((value): value is ClassCandidate => value !== undefined);
}

function readClassCandidates(
  appearance: XmlObject | undefined,
): ClassCandidate[] {
  const classNode = firstObject(appearance?.Class);
  if (classNode === undefined) {
    return [];
  }

  return [...directClassCandidates(classNode), ...nestedClassCandidates(classNode)]
    .sort((left, right) => (right.likelihood ?? 0) - (left.likelihood ?? 0));
}

function entityType(label: string | undefined): string {
  switch (label?.toLowerCase()) {
    case "human":
    case "person":
      return "person";
    case "vehicle":
    case "car":
    case "truck":
    case "bus":
    case "motorcycle":
    case "bicycle":
      return "vehicle";
    case "animal":
      return "animal";
    case "face":
      return "face";
    default:
      return "tracked_object";
  }
}

function logicalEvidenceUri(
  streamId: string,
  eventTime: string,
  frameIndex: number,
): string {
  return `urn:avel:onvif-frame:${safeIdentifierPart(streamId)}:${timeIdentifier(eventTime)}:${frameIndex}`;
}

function isUri(value: string): boolean {
  return URL.canParse(value);
}

function outsideNormalizedFrame(geometry: Bbox2d): boolean {
  const [x, y, width, height] = geometry.xywh;
  return (
    x < 0 ||
    y < 0 ||
    width < 0 ||
    height < 0 ||
    x + width > 1 ||
    y + height > 1
  );
}

export class OnvifAvelAdapter {
  private readonly options: OnvifAdapterOptions;
  private readonly producer: Producer;
  private readonly knownEntities = new Set<string>();
  private sequence: number;
  private frameIndex = 0;
  private streamEmitted = false;

  constructor(options: OnvifAdapterOptions) {
    this.options =
      options.producer === undefined
        ? { ...options }
        : { ...options, producer: { ...options.producer } };
    this.sequence = options.sequenceStart ?? 0;
    this.producer = this.options.producer ?? {
      name: "avel-onvif-adapter",
      version: "0.1.0",
    };
  }

  convert(xml: string): OnvifConversionResult {
    const records: AvelRecord[] = [];
    const diagnostics = this.optionDiagnostics();
    if (diagnostics.length > 0) {
      return { records, diagnostics };
    }

    const validation = XMLValidator.validate(xml);

    if (validation !== true) {
      diagnostics.push({
        severity: "error",
        code: "invalid_xml",
        message: `${validation.err.msg} at line ${validation.err.line}, column ${validation.err.col}.`,
      });
      return { records, diagnostics };
    }

    const document = parser.parse(xml) as unknown;
    const frames: XmlObject[] = [];
    collectFrames(document, frames);

    if (frames.length === 0) {
      diagnostics.push({
        severity: "warning",
        code: "no_onvif_frames",
        message: "No ONVIF Frame elements were found.",
      });
      return { records, diagnostics };
    }

    for (const frame of frames) {
      const currentFrameIndex = this.frameIndex;
      this.frameIndex += 1;
      const eventTime = normalizeUtcDateTime(frame["@_UtcTime"]);

      if (eventTime === undefined) {
        diagnostics.push({
          severity: "error",
          code: "invalid_frame_time",
          message: "Frame UtcTime must include a valid UTC offset.",
          frame_index: currentFrameIndex,
        });
        continue;
      }

      if (!this.streamEmitted) {
        records.push(this.createStreamRecord(eventTime));
        this.streamEmitted = true;
      }

      if (hasChild(frame, "AspectRatioTransformation")) {
        diagnostics.push({
          severity: "warning",
          code: "unsupported_aspect_ratio_transformation",
          message:
            "ONVIF 26.06 AspectRatioTransformation is not yet applied by the 0.1 adapter profile.",
          frame_index: currentFrameIndex,
        });
      }

      const frameKey = `${timeIdentifier(eventTime)}:${currentFrameIndex}`;
      const evidenceId = `onvif:evidence:${safeIdentifierPart(this.options.streamId)}:${frameKey}`;
      const sceneImageRef = textValue(frame.SceneImageRef);
      const fallbackUri = logicalEvidenceUri(
        this.options.streamId,
        eventTime,
        currentFrameIndex,
      );
      let candidateUri = sceneImageRef;
      if (candidateUri === undefined && this.options.evidenceUri !== undefined) {
        try {
          candidateUri = this.options.evidenceUri({
            streamId: this.options.streamId,
            eventTime,
            frameIndex: currentFrameIndex,
          });
        } catch (error) {
          diagnostics.push({
            severity: "warning",
            code: "evidence_uri_factory_failed",
            message:
              error instanceof Error
                ? error.message
                : "Evidence URI factory failed.",
            frame_index: currentFrameIndex,
          });
        }
      }
      if (candidateUri !== undefined && !isUri(candidateUri)) {
        diagnostics.push({
          severity: "warning",
          code: "invalid_evidence_uri",
          message: `Evidence URI "${candidateUri}" is invalid; a logical URI was used instead.`,
          frame_index: currentFrameIndex,
        });
        candidateUri = undefined;
      }
      const evidenceUri = candidateUri ?? fallbackUri;

      records.push(
        this.createEvidenceRecord(
          eventTime,
          frameKey,
          evidenceId,
          evidenceUri,
        ),
      );

      const frameTransform = readTransform(frame.Transformation);
      const seenObjectIds = new Set<string>();

      for (const objectNode of asObjects(frame.Object)) {
        const rawObjectId = textValue(objectNode["@_ObjectId"]);
        if (rawObjectId === undefined || rawObjectId.length === 0) {
          diagnostics.push({
            severity: "error",
            code: "missing_object_id",
            message: "ONVIF Object is missing ObjectId.",
            frame_index: currentFrameIndex,
          });
          continue;
        }

        if (seenObjectIds.has(rawObjectId)) {
          diagnostics.push({
            severity: "error",
            code: "duplicate_object_in_frame",
            message: `ObjectId "${rawObjectId}" occurs more than once in the frame.`,
            frame_index: currentFrameIndex,
            object_id: rawObjectId,
          });
          continue;
        }
        seenObjectIds.add(rawObjectId);

        const safeObjectId = safeIdentifierPart(rawObjectId);
        const entityId = `onvif:${safeIdentifierPart(this.options.streamId)}:object:${safeObjectId}`;
        const appearance = firstObject(objectNode.Appearance);
        const candidates = readClassCandidates(appearance);
        const bestClass = candidates[0];
        if (candidates.some((candidate) => candidate.invalidLikelihood)) {
          diagnostics.push({
            severity: "warning",
            code: "invalid_class_likelihood",
            message:
              "Class likelihood must be between zero and one; invalid values were omitted.",
            frame_index: currentFrameIndex,
            object_id: rawObjectId,
          });
        }

        if (!this.knownEntities.has(entityId)) {
          records.push(
            this.createEntityRecord(
              eventTime,
              entityId,
              rawObjectId,
              bestClass?.label,
            ),
          );
          this.knownEntities.add(entityId);
        }

        const geometry = readBoundingBox(appearance, frameTransform);
        if (geometry !== undefined && outsideNormalizedFrame(geometry)) {
          diagnostics.push({
            severity: "warning",
            code: "geometry_outside_frame",
            message: `ObjectId "${rawObjectId}" has geometry outside the normalized frame.`,
            frame_index: currentFrameIndex,
            object_id: rawObjectId,
          });
        }

        const behaviour =
          firstObject(objectNode.Behaviour) ??
          firstObject(objectNode.Behavior);
        const attributes: Attributes = {
          "onvif/object_id": rawObjectId,
          "onvif/present": true,
        };

        if (bestClass !== undefined) {
          attributes["onvif/class_label"] = bestClass.label;
          if (bestClass.likelihood !== undefined) {
            attributes["onvif/class_likelihood"] = bestClass.likelihood;
          }
          attributes["onvif/class_candidates"] = candidates.map(
            (candidate) =>
              candidate.likelihood === undefined
                ? candidate.label
                : `${candidate.label}:${candidate.likelihood}`,
          );
        }
        if (hasChild(behaviour, "Idle")) {
          attributes["onvif/idle"] = true;
        }
        if (hasChild(behaviour, "Removed")) {
          attributes["onvif/removed"] = true;
        }

        records.push(
          this.createObservationRecord({
            eventTime,
            frameKey,
            entityId,
            safeObjectId,
            attributes,
            geometry,
            confidence: bestClass?.likelihood,
            evidenceId,
          }),
        );
      }
    }

    return { records, diagnostics };
  }

  private nextSequence(): number {
    const result = this.sequence;
    this.sequence += 1;
    return result;
  }

  private optionDiagnostics(): OnvifAdapterDiagnostic[] {
    const diagnostics: OnvifAdapterDiagnostic[] = [];

    if (!avelIdentifierPattern.test(this.options.streamId)) {
      diagnostics.push({
        severity: "error",
        code: "invalid_stream_id",
        message:
          "streamId must be an AVEL identifier beginning with an ASCII letter.",
      });
    }
    if (
      !Number.isInteger(this.sequence) ||
      this.sequence < 0
    ) {
      diagnostics.push({
        severity: "error",
        code: "invalid_sequence_start",
        message: "sequenceStart must be a non-negative integer.",
      });
    }
    if (
      this.options.sourceUri !== undefined &&
      !isUri(this.options.sourceUri)
    ) {
      diagnostics.push({
        severity: "error",
        code: "invalid_source_uri",
        message: "sourceUri must be an absolute URI.",
      });
    }
    if (
      this.options.width !== undefined &&
      (!Number.isInteger(this.options.width) || this.options.width < 1)
    ) {
      diagnostics.push({
        severity: "error",
        code: "invalid_width",
        message: "width must be a positive integer.",
      });
    }
    if (
      this.options.height !== undefined &&
      (!Number.isInteger(this.options.height) || this.options.height < 1)
    ) {
      diagnostics.push({
        severity: "error",
        code: "invalid_height",
        message: "height must be a positive integer.",
      });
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
      typeof this.producer.name !== "string" ||
      this.producer.name.length < 1 ||
      this.producer.name.length > 128 ||
      typeof this.producer.version !== "string" ||
      this.producer.version.length < 1 ||
      this.producer.version.length > 64 ||
      (this.producer.instance !== undefined &&
        (typeof this.producer.instance !== "string" ||
          this.producer.instance.length < 1 ||
          this.producer.instance.length > 128))
    ) {
      diagnostics.push({
        severity: "error",
        code: "invalid_producer",
        message:
          "producer must satisfy the AVEL 0.1 name, version, and instance limits.",
      });
    }

    return diagnostics;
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

  private createStreamRecord(eventTime: string): StreamRecord {
    const stream: StreamRecord["stream"] = {
      media_type: "video",
      clock: "utc",
    };
    if (this.options.sourceUri !== undefined) {
      stream.source_uri = this.options.sourceUri;
    }
    if (this.options.width !== undefined) {
      stream.width = this.options.width;
    }
    if (this.options.height !== undefined) {
      stream.height = this.options.height;
    }
    if (this.options.frameRate !== undefined) {
      stream.frame_rate = this.options.frameRate;
    }

    return {
      ...this.baseRecord(
        "stream",
        `onvif:record:${safeIdentifierPart(this.options.streamId)}:stream`,
        eventTime,
      ),
      kind: "stream",
      stream,
    };
  }

  private createEvidenceRecord(
    eventTime: string,
    frameKey: string,
    evidenceId: string,
    uri: string,
  ): EvidenceRecord {
    return {
      ...this.baseRecord(
        "evidence",
        `onvif:record:${safeIdentifierPart(this.options.streamId)}:evidence:${frameKey}`,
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

  private createEntityRecord(
    eventTime: string,
    entityId: string,
    rawObjectId: string,
    classLabel: string | undefined,
  ): EntityRecord {
    return {
      ...this.baseRecord(
        "entity",
        `onvif:record:${safeIdentifierPart(this.options.streamId)}:entity:${safeIdentifierPart(rawObjectId)}`,
        eventTime,
      ),
      kind: "entity",
      entity: {
        entity_id: entityId,
        type: entityType(classLabel),
        attributes: {
          "onvif/object_id": rawObjectId,
        },
      },
    };
  }

  private createObservationRecord(input: {
    eventTime: string;
    frameKey: string;
    entityId: string;
    safeObjectId: string;
    attributes: Attributes;
    geometry: Bbox2d | undefined;
    confidence: number | undefined;
    evidenceId: string;
  }): ObservationRecord {
    const record: ObservationRecord = {
      ...this.baseRecord(
        "observe",
        `onvif:record:${safeIdentifierPart(this.options.streamId)}:observe:${input.safeObjectId}:${input.frameKey}`,
        input.eventTime,
      ),
      kind: "observe",
      subject: input.entityId,
      attributes: input.attributes,
      evidence: [input.evidenceId],
    };

    if (input.geometry !== undefined) {
      record.geometry = input.geometry;
    }
    if (input.confidence !== undefined) {
      record.confidence = input.confidence;
    }
    return record;
  }
}

export function convertOnvifMetadata(
  xml: string,
  options: OnvifAdapterOptions,
): OnvifConversionResult {
  return new OnvifAvelAdapter(options).convert(xml);
}
