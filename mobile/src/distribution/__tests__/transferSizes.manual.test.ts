import { closeSync, mkdtempSync, openSync, rmSync, writeSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { sha256Bytes } from '../../core/sha256';
import { DEFAULT_CHUNK_BYTES } from '../protocol/constants';
import { ClientPeer, ServerPeer, type ByteOutput, type DownloadSink } from '../protocol/peer';

const FINGERPRINT = 'ab'.repeat(32);

function pattern(size: number): Uint8Array {
  const bytes = new Uint8Array(size);
  for (let offset = 0; offset < size; offset += 4096) {
    bytes[offset] = offset & 255;
  }
  return bytes;
}

function couple(bytes: Uint8Array, digest: string) {
  let server!: ServerPeer;
  let client!: ClientPeer;
  const serverOut: ByteOutput = {
    write(data) {
      client.pushBytes(data);
    },
    close() {
      client.close();
    },
  };
  const clientOut: ByteOutput = {
    write(data) {
      server.pushBytes(data);
    },
    close() {
      server.close();
    },
  };
  server = new ServerPeer(
    {
      deviceId: 'server-1',
      deviceName: 'Professor',
      fingerprint: FINGERPRINT,
      now: () => 5_000,
      pairingCode: () => 'AB23K7PQ',
      pairingExpiresAt: () => 5_000 + 10 * 60 * 1000,
      chunkSize: DEFAULT_CHUNK_BYTES,
      trustedTokenHash: () => null,
      rememberTrusted: () => undefined,
      catalog: () => [],
      openResource: () => ({
        sizeBytes: bytes.length,
        sha256: digest,
        read(offset, length) {
          return bytes.subarray(offset, offset + length);
        },
      }),
    },
    serverOut,
  );
  client = new ClientPeer(
    { deviceId: 'tablet-aluno', deviceName: 'Aluno', expectedFingerprint: FINGERPRINT },
    clientOut,
  );
  return { server, client };
}

class FileSink implements DownloadSink {
  private end = 0;
  constructor(private readonly fd: number) {}

  write(offset: number, data: Uint8Array): void {
    const buffer = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
    const written = writeSync(this.fd, buffer, 0, buffer.length, offset);
    if (written !== data.length) {
      throw new Error('A escrita do bloco ficou incompleta.');
    }
    this.end = Math.max(this.end, offset + data.length);
  }

  size(): number {
    return this.end;
  }
}

async function authorize(server: ServerPeer, client: ClientPeer): Promise<void> {
  await client.hello();
  const pending = client.pair('AB23K7PQ');
  const decision = client.waitDecision();
  await pending;
  await server.approve('tablet-aluno');
  await decision;
}

const enabled = process.env.LSB_SIZES === '1';
(enabled ? describe : describe.skip)('transfer size measurements', () => {
  const dir = mkdtempSync(join(tmpdir(), 'lsb-size-'));

  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  const sizes = [1, 10, 50, 90].map(mib => mib * 1024 * 1024);

  it.each(sizes)('streams %i bytes without retaining the file', async size => {
    const bytes = pattern(size);
    const digest = sha256Bytes(bytes);
    const { server, client } = couple(bytes, digest);
    await authorize(server, client);
    const file = join(dir, `${size}.bin`);
    const fd = openSync(file, 'w+');
    const before = process.memoryUsage();
    let peak = before.heapUsed;
    const sink = new FileSink(fd);
    const started = performance.now();
    const original = sink.write.bind(sink);
    sink.write = (offset, data) => {
      original(offset, data);
      const used = process.memoryUsage().heapUsed;
      if (used > peak) {
        peak = used;
      }
    };
    const received = await client.download('story-1', sink);
    const elapsed = performance.now() - started;
    closeSync(fd);
    expect(received.sha256).toBe(digest);
    expect(client.largestChunk()).toBeLessThanOrEqual(DEFAULT_CHUNK_BYTES);
    const mib = size / (1024 * 1024);
    const seconds = elapsed / 1000;
    // eslint-disable-next-line no-console
    console.log(
      JSON.stringify({
        mib,
        ms: Math.round(elapsed),
        mbPerSec: Number((mib / seconds).toFixed(1)),
        peakHeapMb: Number((peak / (1024 * 1024)).toFixed(1)),
        rssMb: Number((process.memoryUsage().rss / (1024 * 1024)).toFixed(1)),
        chunk: client.largestChunk(),
      }),
    );
  }, 180_000);
});
