import { bytesFromBase64, bytesToBase64 } from '../core/sha256';

export type ChunkStore = {
  writeAt(offset: number, data: Uint8Array): Promise<void> | void;
  readAt(offset: number, length: number): Promise<Uint8Array>;
  size(): Promise<number>;
  truncate(length: number): Promise<void> | void;
  sync(): Promise<void> | void;
};

/** First index where the saved bytes differ, or the first missing byte. -1 when they match. */
export function firstMismatch(expected: Uint8Array, actual: Uint8Array): number {
  const shared = Math.min(expected.length, actual.length);
  for (let index = 0; index < shared; index += 1) {
    if (expected[index] !== actual[index]) {
      return index;
    }
  }
  return expected.length === actual.length ? -1 : shared;
}

/**
 * Writes one block, drops any bytes past the end of this block, and reads it back
 * before the caller is allowed to treat the file as complete.
 */
export async function writeVerifiedChunk(store: ChunkStore, offset: number, data: Uint8Array): Promise<void> {
  const decoded = bytesFromBase64(bytesToBase64(data));
  const coded = firstMismatch(data, decoded);
  if (coded >= 0) {
    throw new Error(
      `O bloco não sobreviveu à codificação, aos ${offset + coded} bytes. Esperados ${data.length}, obtidos ${decoded.length}.`,
    );
  }
  await store.writeAt(offset, data);
  const end = offset + data.length;
  const size = await store.size();
  if (size !== end) {
    await store.truncate(end);
  }
  await store.sync();
  const stored = await store.readAt(offset, data.length);
  const at = firstMismatch(data, stored);
  if (at >= 0) {
    throw new Error(`O bloco gravado difere aos ${offset + at} bytes. Esperados ${data.length}, lidos ${stored.length}.`);
  }
}
