import { createHash } from 'crypto';
import { connect, type TLSSocket } from 'tls';
import { parseLsbFiles } from '../../core/lsb';
import { unzipStore } from '../content/lsbZip';
import { ClientPeer, type ByteOutput } from '../protocol/peer';

const HOST = process.env.LSB_HOST ?? '192.168.50.208';
const PORT = Number(process.env.LSB_PORT ?? '45661');
const CODE = process.env.LSB_CODE ?? '2HLVBKHR';

function openSocket(): Promise<TLSSocket> {
  return new Promise((resolve, reject) => {
    const socket = connect({ host: HOST, port: PORT, rejectUnauthorized: false }, () => resolve(socket));
    socket.setTimeout(20_000, () => {
      socket.destroy(new Error('O tablet não completou a ligação TLS a tempo.'));
    });
    socket.once('error', reject);
  });
}

const enabled = process.env.LSB_DEVICE === '1';
(enabled ? describe : describe.skip)('HOTWAV local network transfer', () => {
  it('downloads one shared story over the tablet Wi-Fi', async () => {
    const socket = await openSocket();
    const fingerprint = createHash('sha256').update(socket.getPeerCertificate().raw).digest('hex');
    expect(fingerprint).toMatch(/^[0-9a-f]{64}$/);
    if (process.env.LSB_FP_PREFIX) {
      expect(fingerprint.startsWith(process.env.LSB_FP_PREFIX)).toBe(true);
    }
    if (process.env.LSB_FP_SUFFIX) {
      expect(fingerprint.endsWith(process.env.LSB_FP_SUFFIX)).toBe(true);
    }
    const client = new ClientPeer(
      { deviceId: 'pc-verificacao', deviceName: 'Verificação', expectedFingerprint: fingerprint },
      {
        write(bytes) {
          if (!socket.destroyed) {
            socket.write(Buffer.from(bytes));
          }
        },
        close() {
          socket.destroy();
        },
      } satisfies ByteOutput,
    );
    socket.on('data', data => {
      void client.pushBytes(data);
    });
    const started = performance.now();
    await client.hello();
    console.log('hello-ok');
    const pending = client.pair(CODE);
    const decisionPromise = client.waitDecision();
    const first = await pending;
    console.log('pair-response', 'status' in first ? first.status : 'pending');
    if (!('status' in first) || first.status !== 'authorized') {
      await decisionPromise;
    }
    const resources = await client.catalog();
    expect(resources.length).toBeGreaterThan(0);
    const parts: Uint8Array[] = [];
    let received = 0;
    const result = await client.download(resources[0].id, {
      write(_offset, data) {
        parts.push(data.slice());
        received += data.length;
      },
      size: () => received,
    });
    const elapsed = performance.now() - started;
    const file = new Uint8Array(received);
    let cursor = 0;
    parts.forEach(part => {
      file.set(part, cursor);
      cursor += part.length;
    });
    const bundle = parseLsbFiles(unzipStore(file));
    expect(bundle.metadata.title.length).toBeGreaterThan(0);
    expect(bundle.audio.length).toBeGreaterThan(44);
    // eslint-disable-next-line no-console
    console.log(
      JSON.stringify({
        title: bundle.metadata.title,
        bytes: file.length,
        ms: Math.round(elapsed),
        mbPerSec: Number((file.length / (1024 * 1024) / (elapsed / 1000)).toFixed(2)),
        sha256: result.sha256,
        words: bundle.words.length,
        syncStatus: bundle.metadata.syncStatus,
        fingerprint,
      }),
    );
    client.close();
  }, 120_000);
});
