import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { connect, type TLSSocket } from 'node:tls';
import { deflateRawSync } from 'node:zlib';
import { test } from 'node:test';
import { ClientPeer } from '../../../mobile/src/distribution/protocol/peer';
import { RESOURCE_APP_UPDATE } from '../../../mobile/src/distribution/protocol/constants';
import { ContentApp } from '../src/app';
import { inspectApk } from '../src/apkInspect';
import { UpdateLibrary } from '../src/updates';

const REAL_APK = process.env.LSB_REFERENCE_APK ?? '';
const DEBUG_KEYSTORE = join(__dirname, '..', '..', '..', 'mobile', 'android', 'app', 'debug.keystore');

test('reads the real release APK without trusting a sidecar manifest', async t => {
  if (!existsSync(REAL_APK)) {
    t.skip('Não há um APK de referência nesta máquina.');
    return;
  }
  const found = await inspectApk(REAL_APK, 'referência');
  if (found.applicationId !== 'pt.lersembarreiras.mobile') {
    throw new Error(`applicationId inesperado: ${found.applicationId}`);
  }
  if (found.versionCode !== 4 || found.versionName !== '0.2.3-experimental') {
    throw new Error(`versão inesperada: ${found.versionCode} ${found.versionName}`);
  }
  if (found.sizeBytes < 700_000_000 || found.sha256.length !== 64 || found.signatureSha256.length !== 64) {
    throw new Error('O APK real não ficou identificado.');
  }
  if (!found.abis.includes('arm64-v8a')) {
    throw new Error(`arquiteturas inesperadas: ${found.abis.join(', ')}`);
  }
  if (found.minSdk > 24) {
    throw new Error(`minSdk inesperado: ${found.minSdk}`);
  }
});

test('transfers one validated update over TLS and does not treat it as a story', async () => {
  process.env.LSB_NO_BROWSER = '1';
  const dir = mkdtempSync(join(tmpdir(), 'lsb-apk-transfer-'));
  const server = new ContentApp({ dataDir: join(dir, 'data'), openBrowser: false, uiPort: 0, distributionPort: 0 });
  await server.start();
  let client: ClientPeer | null = null;
  try {
    const apk = await signedApk(dir, 'served', 'pt.lersembarreiras.mobile', 5, '0.2.4-test', 'debug');
    await server.updates.addPaths([apk]);
    await server.distribution.start(0);
    const snapshot = server.snapshot();
    const socket = await openTls(snapshot.port, snapshot.fingerprint);
    client = clientFor(socket, snapshot.fingerprint);
    await client.hello();
    const waiting = client.pair(snapshot.pairingCode);
    const decision = client.waitDecision();
    await waiting;
    const deviceId = server.distribution.pending[0]?.deviceId;
    if (!deviceId) {
      throw new Error('O pedido de autorização não apareceu.');
    }
    server.distribution.approve(deviceId);
    const authorized = await decision;
    if (authorized.status !== 'authorized') {
      throw new Error('O professor não autorizou a ligação.');
    }
    const resources = await client.catalog();
    const update = resources.find(item => item.type === RESOURCE_APP_UPDATE);
    if (!update) {
      throw new Error(`O catálogo não anunciou a atualização: ${JSON.stringify(resources.map(item => item.type))}`);
    }
    if (resources.some(item => item.type !== RESOURCE_APP_UPDATE && item.type !== 'story')) {
      throw new Error('O catálogo misturou a atualização com outro tipo de recurso.');
    }
    if (resources.some(item => item.type === 'story')) {
      throw new Error('Uma atualização apareceu como história.');
    }
    const sink = new HashSink();
    const received = await client.download(update.id, sink, 0, undefined, RESOURCE_APP_UPDATE);
    if (received.sha256 !== update.sha256 || sink.digest() !== update.sha256 || sink.size() !== update.sizeBytes) {
      throw new Error('A transferência do APK não confirmou o SHA-256.');
    }
  } finally {
    client?.close();
    await server.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('rejects an arbitrary file, a foreign package, and a different signature', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'lsb-apk-'));
  try {
    const text = join(dir, 'nota.apk');
    writeFileSync(text, 'isto não é um pacote');
    const library = new UpdateLibrary(dir);
    await library.addPaths([text]);
    const listed = library.list();
    if (listed.length !== 1 || listed[0].included || library.offered()) {
      throw new Error('Um ficheiro arbitrário foi tratado como atualização.');
    }

    const foreign = await signedApk(dir, 'foreign', 'com.exemplo.outro', 5, '0.0.1', 'debug');
    await library.addPaths([foreign]);
    if (library.list().some(item => item.included)) {
      throw new Error('Um applicationId diferente foi aceite.');
    }

    const older = await signedApk(dir, 'older', 'pt.lersembarreiras.mobile', 4, '0.2.3-experimental', 'debug');
    const newer = await signedApk(dir, 'newer', 'pt.lersembarreiras.mobile', 5, '0.2.4-test', 'debug');
    await library.addPaths([older, newer]);
    const offered = library.offered();
    if (!offered || offered.versionCode !== 5) {
      throw new Error(`A versão mais recente assinada não ficou disponível. ${JSON.stringify(library.list().map(item => ({ name: item.applicationName, code: item.versionCode, included: item.included, message: item.message })))}`);
    }
    const again = await inspectApk(newer);
    if (again.sha256 !== offered.sha256 || again.signatureSha256 !== offered.signatureSha256) {
      throw new Error('O manifesto não foi calculado a partir do APK.');
    }

    const other = await signedApk(dir, 'other', 'pt.lersembarreiras.mobile', 6, '0.2.5-test', 'other');
    const otherInfo = await inspectApk(other);
    if (otherInfo.signatureSha256 === offered.signatureSha256) {
      throw new Error('Duas chaves diferentes produziram a mesma assinatura.');
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

function openTls(port: number, fingerprint: string): Promise<TLSSocket> {
  return new Promise((resolve, reject) => {
    const socket = connect({ host: '127.0.0.1', port, rejectUnauthorized: false });
    socket.once('secureConnect', () => {
      const cert = socket.getPeerCertificate();
      const actual = createHash('sha256').update(cert.raw).digest('hex');
      if (actual !== fingerprint) {
        socket.destroy();
        reject(new Error('A identidade TLS não coincide.'));
        return;
      }
      resolve(socket);
    });
    socket.once('error', reject);
  });
}

function clientFor(socket: TLSSocket, fingerprint: string): ClientPeer {
  const client = new ClientPeer(
    { deviceId: 'tablet-teste', deviceName: 'Tablet de teste', expectedFingerprint: fingerprint },
    {
      write(bytes) {
        if (!socket.destroyed) {
          socket.write(Buffer.from(bytes));
        }
      },
      close() {
        socket.destroy();
      },
    },
  );
  socket.on('data', data => {
    void client.pushBytes(data);
  });
  socket.on('close', () => client.close());
  return client;
}

class HashSink {
  private readonly hash = createHash('sha256');
  private received = 0;
  write(_offset: number, data: Uint8Array): void {
    this.hash.update(data);
    this.received += data.length;
  }
  size(): number {
    return this.received;
  }
  digest(): string {
    return this.hash.digest('hex');
  }
}

async function signedApk(dir: string, label: string, applicationId: string, versionCode: number, versionName: string, key: 'debug' | 'other'): Promise<string> {
  const unsigned = join(dir, `${label}-unsigned.apk`);
  writeFileSync(unsigned, zipStore([
    { name: 'AndroidManifest.xml', data: manifestXml(applicationId, versionCode, versionName) },
    { name: 'classes.dex', data: Buffer.from('dex\n') },
  ]));
  const signed = join(dir, `${label}.apk`);
  const keystore = key === 'debug' ? DEBUG_KEYSTORE : await otherKeystore(dir);
  const alias = key === 'debug' ? 'androiddebugkey' : 'other';
  execFileSync('jarsigner', [
    '-sigalg', 'SHA256withRSA',
    '-digestalg', 'SHA-256',
    '-keystore', keystore,
    '-storepass', 'android',
    '-keypass', 'android',
    '-signedjar', signed,
    unsigned,
    alias,
  ], { stdio: 'pipe' });
  return signed;
}

async function otherKeystore(dir: string): Promise<string> {
  const path = join(dir, 'other.keystore');
  if (!existsSync(path)) {
    execFileSync('keytool', [
      '-genkeypair',
      '-keystore', path,
      '-storepass', 'android',
      '-keypass', 'android',
      '-alias', 'other',
      '-keyalg', 'RSA',
      '-keysize', '2048',
      '-validity', '1',
      '-dname', 'CN=Teste Isolado, O=Ler sem Barreiras, C=PT',
    ], { stdio: 'pipe' });
  }
  return path;
}

function manifestXml(applicationId: string, versionCode: number, versionName: string): Buffer {
  const strings = ['manifest', 'package', applicationId, 'versionCode', 'versionName', versionName, 'minSdkVersion'];
  const pool = stringPool(strings);
  const element = startElement(strings.indexOf('manifest'), [
    { name: strings.indexOf('package'), type: 0x03, data: strings.indexOf(applicationId) },
    { name: strings.indexOf('versionCode'), type: 0x10, data: versionCode },
    { name: strings.indexOf('versionName'), type: 0x03, data: strings.indexOf(versionName) },
    { name: strings.indexOf('minSdkVersion'), type: 0x10, data: 24 },
  ]);
  const body = Buffer.concat([pool, element]);
  const header = Buffer.alloc(8);
  header.writeUInt16LE(0x0003, 0);
  header.writeUInt16LE(8, 2);
  header.writeUInt32LE(8 + body.length, 4);
  return Buffer.concat([header, body]);
}

function stringPool(values: string[]): Buffer {
  const encoded = values.map(value => {
    const bytes = Buffer.from(value, 'utf16le');
    const prefix = Buffer.alloc(2);
    prefix.writeUInt16LE(value.length, 0);
    return Buffer.concat([prefix, bytes, Buffer.alloc(2)]);
  });
  const offsets = Buffer.alloc(values.length * 4);
  let cursor = 0;
  encoded.forEach((item, index) => {
    offsets.writeUInt32LE(cursor, index * 4);
    cursor += item.length;
  });
  const header = Buffer.alloc(28);
  const data = Buffer.concat(encoded);
  header.writeUInt16LE(0x0001, 0);
  header.writeUInt16LE(28, 2);
  header.writeUInt32LE(28 + offsets.length + data.length, 4);
  header.writeUInt32LE(values.length, 8);
  header.writeUInt32LE(0, 12);
  header.writeUInt32LE(0, 16);
  header.writeUInt32LE(28 + offsets.length, 20);
  header.writeUInt32LE(0, 24);
  return Buffer.concat([header, offsets, data]);
}

function startElement(name: number, attributes: Array<{ name: number; type: number; data: number }>): Buffer {
  const attrExt = Buffer.alloc(20);
  attrExt.writeInt32LE(-1, 0);
  attrExt.writeInt32LE(name, 4);
  attrExt.writeUInt16LE(20, 8);
  attrExt.writeUInt16LE(20, 10);
  attrExt.writeUInt16LE(attributes.length, 12);
  const attrs = Buffer.concat(attributes.map(attribute => {
    const row = Buffer.alloc(20);
    row.writeInt32LE(-1, 0);
    row.writeInt32LE(attribute.name, 4);
    row.writeInt32LE(-1, 8);
    row.writeUInt16LE(8, 12);
    row.writeUInt8(0, 14);
    row.writeUInt8(attribute.type, 15);
    row.writeUInt32LE(attribute.data, 16);
    return row;
  }));
  const node = Buffer.alloc(8);
  node.writeUInt32LE(1, 0);
  node.writeInt32LE(-1, 4);
  const chunk = Buffer.alloc(8);
  const size = 8 + node.length + attrExt.length + attrs.length;
  chunk.writeUInt16LE(0x0102, 0);
  chunk.writeUInt16LE(16, 2);
  chunk.writeUInt32LE(size, 4);
  return Buffer.concat([chunk, node, attrExt, attrs]);
}

function zipStore(entries: Array<{ name: string; data: Buffer }>): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  entries.forEach(entry => {
    const name = Buffer.from(entry.name);
    const compressed = deflateRawSync(entry.data);
    const useStore = compressed.length >= entry.data.length;
    const payload = useStore ? entry.data : compressed;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(useStore ? 0 : 8, 8);
    local.writeUInt32LE(entry.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    const crc = crc32(entry.data);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(payload.length, 18);
    locals.push(Buffer.concat([local, name, payload]));
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(useStore ? 0 : 8, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(payload.length, 20);
    central.writeUInt32LE(entry.data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(Buffer.concat([central, name]));
    offset += local.length + name.length + payload.length;
  });
  const central = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(central.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, central, eocd]);
}

function crc32(buffer: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}
