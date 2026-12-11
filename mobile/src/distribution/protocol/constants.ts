/** LSBDP/1 — Ler sem Barreiras Distribution Protocol. Platform-neutral wire format. */

export const PROTOCOL_NAME = 'LSBDP';
export const PROTOCOL_VERSION = 1;
export const FRAME_MAGIC = 'LSB1';
export const HEADER_BYTES = 12;
export const DEFAULT_CHUNK_BYTES = 48 * 1024;
export const MAX_PAYLOAD_BYTES = 256 * 1024;
export const MAX_RESOURCE_BYTES = 100 * 1024 * 1024;
/** Independent of story packages. The current standalone APK is about 748 MiB. */
export const MAX_UPDATE_BYTES = 1024 * 1024 * 1024;
export const NSD_SERVICE_TYPE = '_lsb._tcp.';
export const PAIRING_TTL_MS = 10 * 60 * 1000;
export const MAX_CLIENTS = 5;

export const RESOURCE_STORY = 'story';
export const RESOURCE_APP_UPDATE = 'app-update';

export const FrameType = {
  HELLO: 1,
  HELLO_ACK: 2,
  PAIR_REQUEST: 3,
  PAIR_PENDING: 4,
  PAIR_RESULT: 5,
  RESUME: 6,
  CATALOG_REQUEST: 7,
  CATALOG: 8,
  TRANSFER_REQUEST: 9,
  TRANSFER_READY: 10,
  CHUNK: 11,
  TRANSFER_DONE: 12,
  CANCEL: 13,
  ERROR: 14,
  PING: 15,
  PONG: 16,
  BYE: 17,
} as const;

export type FrameTypeId = (typeof FrameType)[keyof typeof FrameType];

export const ErrorCode = {
  UNAUTHORIZED: 'unauthorized',
  REJECTED: 'rejected',
  EXPIRED: 'expired',
  NOT_FOUND: 'not_found',
  UNSUPPORTED: 'unsupported_resource',
  INTEGRITY: 'integrity',
  CANCELLED: 'cancelled',
  PROTOCOL: 'protocol',
  BUSY: 'busy',
  INTERRUPTED: 'interrupted',
} as const;

export type ErrorCodeId = (typeof ErrorCode)[keyof typeof ErrorCode];
