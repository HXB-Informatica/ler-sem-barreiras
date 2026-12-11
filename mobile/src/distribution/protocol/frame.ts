import { FRAME_MAGIC, HEADER_BYTES, MAX_PAYLOAD_BYTES, PROTOCOL_VERSION, type FrameTypeId } from './constants';

export type DecodedFrame = {
  type: number;
  flags: number;
  payload: Uint8Array;
};

export class ProtocolError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ProtocolError';
  }
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function encodeFrame(type: FrameTypeId | number, payload: Uint8Array, flags = 0): Uint8Array {
  if (payload.length > MAX_PAYLOAD_BYTES) {
    throw new ProtocolError('protocol', 'A mensagem excede o tamanho permitido pelo protocolo.');
  }
  const frame = new Uint8Array(HEADER_BYTES + payload.length);
  frame.set(encoder.encode(FRAME_MAGIC), 0);
  frame[4] = PROTOCOL_VERSION;
  frame[5] = type;
  const view = new DataView(frame.buffer);
  view.setUint16(6, flags, false);
  view.setUint32(8, payload.length, false);
  frame.set(payload, HEADER_BYTES);
  return frame;
}

export function encodeJsonFrame(type: FrameTypeId | number, value: unknown): Uint8Array {
  return encodeFrame(type, encoder.encode(JSON.stringify(value)));
}

export function decodeJson<T>(payload: Uint8Array): T {
  try {
    return JSON.parse(decoder.decode(payload)) as T;
  } catch {
    throw new ProtocolError('protocol', 'A mensagem recebida não é JSON válido.');
  }
}

export class FrameParser {
  private buffer = new Uint8Array(0);

  push(chunk: Uint8Array): DecodedFrame[] {
    if (chunk.length === 0) {
      return [];
    }
    this.buffer = concat(this.buffer, chunk) as Uint8Array;
    const frames: DecodedFrame[] = [];
    while (this.buffer.length >= HEADER_BYTES) {
      const magic = decoder.decode(this.buffer.subarray(0, 4));
      if (magic !== FRAME_MAGIC) {
        this.buffer = new Uint8Array(0);
        throw new ProtocolError('protocol', 'Foi recebida uma mensagem que não pertence a este protocolo.');
      }
      const version = this.buffer[4];
      if (version !== PROTOCOL_VERSION) {
        this.buffer = new Uint8Array(0);
        throw new ProtocolError('protocol', `A versão ${version} do protocolo não é suportada nesta aplicação.`);
      }
      const view = new DataView(this.buffer.buffer, this.buffer.byteOffset, this.buffer.byteLength);
      const type = this.buffer[5];
      const flags = view.getUint16(6, false);
      const length = view.getUint32(8, false);
      if (length > MAX_PAYLOAD_BYTES) {
        this.buffer = new Uint8Array(0);
        throw new ProtocolError('protocol', 'A mensagem recebida é demasiado grande.');
      }
      if (this.buffer.length < HEADER_BYTES + length) {
        break;
      }
      const payload = this.buffer.slice(HEADER_BYTES, HEADER_BYTES + length);
      frames.push({ type, flags, payload });
      this.buffer = this.buffer.slice(HEADER_BYTES + length);
    }
    return frames;
  }
}

function concat(left: Uint8Array, right: Uint8Array): Uint8Array {
  const merged = new Uint8Array(left.length + right.length);
  merged.set(left, 0);
  merged.set(right, left.length);
  return merged;
}

export function utf8(text: string): Uint8Array {
  return encoder.encode(text);
}

export function textOf(bytes: Uint8Array): string {
  return decoder.decode(bytes);
}
