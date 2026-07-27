export const AVEL_VERSION = "0.1" as const;

export type AvelVersion = typeof AVEL_VERSION;
export type AttributeScalar = string | number | boolean | null;
export type AttributeValue = AttributeScalar | AttributeScalar[];
export type Attributes = Record<string, AttributeValue>;

export interface Producer {
  name: string;
  version: string;
  instance?: string;
}

export interface BaseRecord {
  avel: AvelVersion;
  kind:
    | "stream"
    | "entity"
    | "evidence"
    | "observe"
    | "relation"
    | "event"
    | "revise";
  record_id: string;
  stream_id: string;
  sequence: number;
  event_time: string;
  ingest_time?: string;
  producer: Producer;
}

export interface StreamRecord extends BaseRecord {
  kind: "stream";
  stream: {
    media_type: "video" | "audio_video";
    clock: "utc";
    source_uri?: string;
    width?: number;
    height?: number;
    frame_rate?: number;
  };
}

export interface EntityRecord extends BaseRecord {
  kind: "entity";
  entity: {
    entity_id: string;
    type: string;
    name?: string;
    attributes?: Attributes;
  };
}

export interface EvidenceRecord extends BaseRecord {
  kind: "evidence";
  evidence: {
    evidence_id: string;
    media_type:
      | "video_frame"
      | "video_clip"
      | "image"
      | "audio_clip"
      | "model_output";
    uri: string;
    start_time?: string;
    end_time?: string;
    sha256?: string;
  };
}

export interface Bbox2d {
  type: "bbox_2d";
  coordinate_space: "normalized" | "image";
  xywh: [number, number, number, number];
}

export interface ObservationRecord extends BaseRecord {
  kind: "observe";
  subject: string;
  attributes?: Attributes;
  geometry?: Bbox2d;
  confidence?: number;
  evidence: string[];
}

export interface RelationRecord extends BaseRecord {
  kind: "relation";
  relation: {
    relation_id: string;
    subject: string;
    predicate: string;
    object: string;
    phase: "assert" | "end";
  };
  confidence?: number;
  evidence: string[];
}

export interface EventRecord extends BaseRecord {
  kind: "event";
  event: {
    event_id: string;
    type: string;
    phase: "start" | "update" | "end" | "instant";
    status: "tentative" | "confirmed";
    participants: Record<string, string>;
    attributes?: Attributes;
  };
  confidence?: number;
  evidence: string[];
}

export interface RevisionRecord extends BaseRecord {
  kind: "revise";
  revision: {
    target_record_id: string;
    action: "confirm" | "retract" | "supersede";
    reason: string;
    replacement_record_id?: string;
  };
  evidence?: string[];
}

export type AvelRecord =
  | StreamRecord
  | EntityRecord
  | EvidenceRecord
  | ObservationRecord
  | RelationRecord
  | EventRecord
  | RevisionRecord;

export type AssertionRecord =
  | ObservationRecord
  | RelationRecord
  | EventRecord;

export type AssertionDisposition =
  | "active"
  | "confirmed"
  | "retracted"
  | "superseded";

export interface ValidationIssue {
  path: string;
  keyword: string;
  message: string;
}

export interface JsonlIssue extends ValidationIssue {
  line: number;
}

export interface JsonlParseResult {
  records: AvelRecord[];
  issues: JsonlIssue[];
}
