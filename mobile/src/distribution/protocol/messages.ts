import { RESOURCE_APP_UPDATE, RESOURCE_STORY } from './constants';

export type ResourceType = typeof RESOURCE_STORY | typeof RESOURCE_APP_UPDATE;

export type HelloMessage = {
  role: 'client';
  deviceId: string;
  deviceName: string;
  protocol: number;
};

export type HelloAckMessage = {
  role: 'server';
  deviceId: string;
  deviceName: string;
  protocol: number;
  fingerprint: string;
};

export type PairRequestMessage = {
  deviceId: string;
  deviceName: string;
  code: string;
};

export type PairPendingMessage = {
  deviceId: string;
  deviceName: string;
};

export type PairStatus = 'authorized' | 'rejected' | 'expired';

export type PairResultMessage = {
  status: PairStatus;
  sessionToken?: string;
  message: string;
};

export type ResumeMessage = {
  deviceId: string;
  deviceName: string;
  token: string;
};

export type AppUpdateManifest = {
  applicationName: string;
  applicationId: string;
  versionCode: number;
  versionName: string;
  sizeBytes: number;
  sha256: string;
  signatureSha256: string;
  minSdk: number;
  abis: string[];
  publishedAtEpochMs: number;
  notes: string;
};

export type CatalogResource = {
  type: ResourceType;
  id: string;
  title: string;
  version: number;
  createdAtEpochMs: number;
  updatedAtEpochMs: number;
  sizeBytes: number;
  sha256: string;
  syncStatus: string;
  published: boolean;
  durationMs: number;
  update?: AppUpdateManifest;
};

export type CatalogMessage = {
  resources: CatalogResource[];
};

export type TransferRequestMessage = {
  transferId: string;
  type: ResourceType;
  id: string;
  offset: number;
};

export type TransferReadyMessage = {
  transferId: string;
  sizeBytes: number;
  sha256: string;
  chunkSize: number;
};

export type TransferDoneMessage = {
  transferId: string;
  sha256: string;
  ok: boolean;
};

export type CancelMessage = {
  transferId: string;
  reason: string;
};

export type ErrorMessage = {
  code: string;
  message: string;
};

export type ChunkHeader = {
  transferId: string;
  offset: number;
  data: Uint8Array;
};

const TRANSFER_ID_BYTES = 36;

export function encodeChunk(transferId: string, offset: number, data: Uint8Array): Uint8Array {
  if (transferId.length !== TRANSFER_ID_BYTES) {
    throw new Error('O identificador da transferência tem de ter 36 caracteres.');
  }
  const payload = new Uint8Array(TRANSFER_ID_BYTES + 4 + data.length);
  for (let i = 0; i < TRANSFER_ID_BYTES; i++) {
    payload[i] = transferId.charCodeAt(i);
  }
  const view = new DataView(payload.buffer);
  view.setUint32(TRANSFER_ID_BYTES, offset, false);
  payload.set(data, TRANSFER_ID_BYTES + 4);
  return payload;
}

export function decodeChunk(payload: Uint8Array): ChunkHeader {
  if (payload.length < TRANSFER_ID_BYTES + 4) {
    throw new Error('O bloco recebido está incompleto.');
  }
  let transferId = '';
  for (let i = 0; i < TRANSFER_ID_BYTES; i++) {
    transferId += String.fromCharCode(payload[i]);
  }
  const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
  const offset = view.getUint32(TRANSFER_ID_BYTES, false);
  return { transferId, offset, data: payload.slice(TRANSFER_ID_BYTES + 4) };
}
