import { createHash } from 'node:crypto';
import { open } from 'node:fs/promises';
import { inflateRawSync } from 'node:zlib';
import { MAX_UPDATE_BYTES } from '../../../mobile/src/distribution/protocol/constants';
import { APPLICATION_ID } from '../../../mobile/src/distribution/updatePolicy';
import type { AppUpdateManifest } from '../../../mobile/src/distribution/protocol/messages';

const EOCD = 0x06054b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;
const SIGNING_MAGIC = Buffer.from('APK Sig Block 42');
const V2_ID = 0x7109871a;
const V3_ID = 0xf05368c0;

export async function inspectApk(filePath: string, notes = ''): Promise<AppUpdateManifest> {
  const handle = await open(filePath, 'r');
  try {
    const size = (await handle.stat()).size;
    if (size < 64 || size > MAX_UPDATE_BYTES) {
      throw new Error('O ficheiro não tem um tamanho aceite para uma atualização.');
    }
    const sha256 = await hashHandle(handle, size);
    const eocd = await findEocd(handle, size);
    const manifestBytes = await readNamedEntry(handle, eocd, 'AndroidManifest.xml');
    if (!manifestBytes) {
      throw new Error('O ficheiro não é um APK: falta o manifesto.');
    }
    const facts = readBinaryManifest(manifestBytes);
    const abis = await listAbis(handle, eocd);
    const signatureSha256 = (await signatureFromBlock(handle, eocd)) ?? (await signatureFromJar(handle, eocd));
    if (!signatureSha256) {
      throw new Error('O APK não tem uma assinatura reconhecida.');
    }
    if (facts.applicationId !== APPLICATION_ID) {
      throw new Error('Este APK não é o Ler sem Barreiras.');
    }
    if (!Number.isInteger(facts.versionCode) || facts.versionCode < 1) {
      throw new Error('O APK não tem um versionCode válido.');
    }
    return {
      applicationName: facts.applicationName || 'Ler sem Barreiras',
      applicationId: facts.applicationId,
      versionCode: facts.versionCode,
      versionName: facts.versionName || String(facts.versionCode),
      sizeBytes: size,
      sha256,
      signatureSha256,
      minSdk: facts.minSdk,
      abis,
      publishedAtEpochMs: Math.trunc((await handle.stat()).mtimeMs),
      notes,
    };
  } finally {
    await handle.close();
  }
}

async function hashHandle(handle: Awaited<ReturnType<typeof open>>, size: number): Promise<string> {
  const hash = createHash('sha256');
  const buffer = Buffer.alloc(1024 * 1024);
  let offset = 0;
  while (offset < size) {
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, offset);
    if (bytesRead <= 0) {
      break;
    }
    hash.update(buffer.subarray(0, bytesRead));
    offset += bytesRead;
  }
  return hash.digest('hex');
}

type Eocd = { count: number; centralSize: number; centralOffset: number };

async function findEocd(handle: Awaited<ReturnType<typeof open>>, size: number): Promise<Eocd> {
  const window = Math.min(size, 64 * 1024 + 22);
  const tail = Buffer.alloc(window);
  await handle.read(tail, 0, window, size - window);
  for (let index = tail.length - 22; index >= 0; index -= 1) {
    if (tail.readUInt32LE(index) !== EOCD) {
      continue;
    }
    return {
      count: tail.readUInt16LE(index + 10),
      centralSize: tail.readUInt32LE(index + 12),
      centralOffset: tail.readUInt32LE(index + 16),
    };
  }
  throw new Error('O ficheiro não é um pacote ZIP.');
}

async function readNamedEntry(
  handle: Awaited<ReturnType<typeof open>>,
  eocd: Eocd,
  name: string,
): Promise<Buffer | null> {
  const central = Buffer.alloc(eocd.centralSize);
  await handle.read(central, 0, central.length, eocd.centralOffset);
  let cursor = 0;
  for (let index = 0; index < eocd.count && cursor + 46 <= central.length; index += 1) {
    if (central.readUInt32LE(cursor) !== CENTRAL) {
      break;
    }
    const method = central.readUInt16LE(cursor + 10);
    const compressed = central.readUInt32LE(cursor + 20);
    const nameLength = central.readUInt16LE(cursor + 28);
    const extra = central.readUInt16LE(cursor + 30);
    const comment = central.readUInt16LE(cursor + 32);
    const localOffset = central.readUInt32LE(cursor + 42);
    const entryName = central.subarray(cursor + 46, cursor + 46 + nameLength).toString('utf8');
    if (entryName === name) {
      return inflateEntry(handle, localOffset, method, compressed);
    }
    cursor += 46 + nameLength + extra + comment;
  }
  return null;
}

async function listAbis(handle: Awaited<ReturnType<typeof open>>, eocd: Eocd): Promise<string[]> {
  const central = Buffer.alloc(eocd.centralSize);
  await handle.read(central, 0, central.length, eocd.centralOffset);
  const found = new Set<string>();
  let cursor = 0;
  for (let index = 0; index < eocd.count && cursor + 46 <= central.length; index += 1) {
    if (central.readUInt32LE(cursor) !== CENTRAL) {
      break;
    }
    const nameLength = central.readUInt16LE(cursor + 28);
    const extra = central.readUInt16LE(cursor + 30);
    const comment = central.readUInt16LE(cursor + 32);
    const entryName = central.subarray(cursor + 46, cursor + 46 + nameLength).toString('utf8');
    const match = /^lib\/([^/]+)\//.exec(entryName);
    if (match) {
      found.add(match[1]);
    }
    cursor += 46 + nameLength + extra + comment;
  }
  return [...found].sort();
}

async function inflateEntry(
  handle: Awaited<ReturnType<typeof open>>,
  localOffset: number,
  method: number,
  compressed: number,
): Promise<Buffer> {
  const header = Buffer.alloc(30);
  await handle.read(header, 0, 30, localOffset);
  if (header.readUInt32LE(0) !== LOCAL) {
    throw new Error('O pacote ZIP está danificado.');
  }
  const nameLength = header.readUInt16LE(26);
  const extra = header.readUInt16LE(28);
  const data = Buffer.alloc(compressed);
  await handle.read(data, 0, compressed, localOffset + 30 + nameLength + extra);
  if (method === 0) {
    return data;
  }
  if (method === 8) {
    return inflateRawSync(data);
  }
  throw new Error('O APK usa uma compressão que este servidor não lê.');
}

async function signatureFromBlock(handle: Awaited<ReturnType<typeof open>>, eocd: Eocd): Promise<string | null> {
  if (eocd.centralOffset < 32) {
    return null;
  }
  const footer = Buffer.alloc(24);
  await handle.read(footer, 0, 24, eocd.centralOffset - 24);
  if (!footer.subarray(8, 24).equals(SIGNING_MAGIC)) {
    return null;
  }
  const size = Number(footer.readBigUInt64LE(0));
  if (!Number.isSafeInteger(size) || size < 32 || size > eocd.centralOffset) {
    return null;
  }
  const block = Buffer.alloc(size - 24);
  await handle.read(block, 0, block.length, eocd.centralOffset - size);
  let cursor = 0;
  while (cursor + 12 <= block.length) {
    const length = Number(block.readBigUInt64LE(cursor));
    const id = block.readUInt32LE(cursor + 8);
    const valueStart = cursor + 12;
    const valueEnd = cursor + 8 + length;
    if (length < 4 || valueEnd > block.length) {
      break;
    }
    if (id === V2_ID || id === V3_ID) {
      const cert = firstCertificate(block.subarray(valueStart, valueEnd));
      if (cert) {
        return createHash('sha256').update(cert).digest('hex');
      }
    }
    cursor = valueEnd;
  }
  return null;
}

function firstCertificate(scheme: Buffer): Buffer | null {
  if (scheme.length < 4) {
    return null;
  }
  const signersSize = scheme.readUInt32LE(0);
  const signers = scheme.subarray(4, 4 + signersSize);
  if (signers.length < 4) {
    return null;
  }
  const signerSize = signers.readUInt32LE(0);
  const signer = signers.subarray(4, 4 + signerSize);
  if (signer.length < 4) {
    return null;
  }
  const signedSize = signer.readUInt32LE(0);
  const signed = signer.subarray(4, 4 + signedSize);
  return certificateFromSignedData(signed);
}

function certificateFromSignedData(signed: Buffer): Buffer | null {
  if (signed.length < 4) {
    return null;
  }
  const digestSize = signed.readUInt32LE(0);
  let cursor = 4 + digestSize;
  if (cursor + 4 > signed.length) {
    return null;
  }
  const certificatesSize = signed.readUInt32LE(cursor);
  cursor += 4;
  const certificates = signed.subarray(cursor, cursor + certificatesSize);
  if (certificates.length < 4) {
    return null;
  }
  const certSize = certificates.readUInt32LE(0);
  const cert = certificates.subarray(4, 4 + certSize);
  return cert.length === certSize ? cert : null;
}

async function signatureFromJar(handle: Awaited<ReturnType<typeof open>>, eocd: Eocd): Promise<string | null> {
  const central = Buffer.alloc(eocd.centralSize);
  await handle.read(central, 0, central.length, eocd.centralOffset);
  let cursor = 0;
  for (let index = 0; index < eocd.count && cursor + 46 <= central.length; index += 1) {
    if (central.readUInt32LE(cursor) !== CENTRAL) {
      break;
    }
    const method = central.readUInt16LE(cursor + 10);
    const compressed = central.readUInt32LE(cursor + 20);
    const nameLength = central.readUInt16LE(cursor + 28);
    const extra = central.readUInt16LE(cursor + 30);
    const comment = central.readUInt16LE(cursor + 32);
    const localOffset = central.readUInt32LE(cursor + 42);
    const entryName = central.subarray(cursor + 46, cursor + 46 + nameLength).toString('utf8');
    if (/^META-INF\/.+\.(RSA|DSA|EC)$/i.test(entryName)) {
      const pkcs7 = await inflateEntry(handle, localOffset, method, compressed);
      const cert = findEmbeddedCertificate(pkcs7);
      if (cert) {
        return createHash('sha256').update(cert).digest('hex');
      }
    }
    cursor += 46 + nameLength + extra + comment;
  }
  return null;
}

function findEmbeddedCertificate(pkcs7: Buffer): Buffer | null {
  const marker = Buffer.from([0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01]);
  let best: Buffer | null = null;
  for (let index = 0; index < pkcs7.length - 4; index += 1) {
    if (pkcs7[index] !== 0x30) {
      continue;
    }
    const parsed = derSequence(pkcs7, index);
    if (!parsed || parsed.value.length < 128 || !parsed.value.includes(marker)) {
      continue;
    }
    if (!best || parsed.value.length > best.length) {
      best = parsed.value;
    }
  }
  return best;
}

function derSequence(buffer: Buffer, offset: number): { value: Buffer } | null {
  if (buffer[offset] !== 0x30) {
    return null;
  }
  const length = derLength(buffer, offset + 1);
  if (!length) {
    return null;
  }
  const end = length.next + length.value;
  if (end > buffer.length) {
    return null;
  }
  return { value: buffer.subarray(offset, end) };
}

function derLength(buffer: Buffer, offset: number): { value: number; next: number } | null {
  const first = buffer[offset];
  if (first < 0x80) {
    return { value: first, next: offset + 1 };
  }
  const count = first & 0x7f;
  if (count === 0 || count > 3 || offset + 1 + count > buffer.length) {
    return null;
  }
  let value = 0;
  for (let index = 0; index < count; index += 1) {
    value = (value << 8) | buffer[offset + 1 + index];
  }
  return { value, next: offset + 1 + count };
}

export function readBinaryManifest(bytes: Buffer): {
  applicationId: string;
  versionCode: number;
  versionName: string;
  minSdk: number;
  applicationName: string;
} {
  if (bytes.readUInt16LE(0) !== 0x0003) {
    throw new Error('O manifesto do APK não é um XML binário.');
  }
  const strings = readStringPool(bytes, 8);
  let cursor = 8 + strings.span;
  const values = new Map<string, string | number>();
  while (cursor + 8 <= bytes.length) {
    const type = bytes.readUInt16LE(cursor);
    const size = bytes.readUInt32LE(cursor + 4);
    if (size < 8 || cursor + size > bytes.length) {
      break;
    }
    if (type === 0x0102) {
      const attributeStart = bytes.readUInt16LE(cursor + 24);
      const attributeSize = bytes.readUInt16LE(cursor + 26);
      const attributeCount = bytes.readUInt16LE(cursor + 28);
      let attribute = cursor + 16 + attributeStart;
      for (let index = 0; index < attributeCount; index += 1) {
        const name = strings.values[bytes.readInt32LE(attribute + 4)] ?? '';
        const dataType = bytes[attribute + 15];
        const data = bytes.readUInt32LE(attribute + 16);
        if (dataType === 0x03) {
          values.set(name, strings.values[data] ?? '');
        } else if (dataType === 0x10 || dataType === 0x11) {
          values.set(name, data);
        }
        attribute += attributeSize;
      }
    }
    cursor += size;
  }
  const applicationId = String(values.get('package') ?? '');
  const versionCode = Number(values.get('versionCode') ?? 0);
  const versionName = String(values.get('versionName') ?? '');
  const minSdk = Number(values.get('minSdkVersion') ?? 1);
  const label = values.get('label');
  return {
    applicationId,
    versionCode,
    versionName,
    minSdk,
    applicationName: typeof label === 'string' && label ? label : 'Ler sem Barreiras',
  };
}

function readStringPool(bytes: Buffer, offset: number): { values: string[]; span: number } {
  if (bytes.readUInt16LE(offset) !== 0x0001) {
    throw new Error('O manifesto não tem a tabela de textos.');
  }
  const span = bytes.readUInt32LE(offset + 4);
  const count = bytes.readUInt32LE(offset + 8);
  const flags = bytes.readUInt32LE(offset + 16);
  const stringsStart = bytes.readUInt32LE(offset + 20);
  const utf8 = (flags & 0x100) !== 0;
  const values: string[] = [];
  for (let index = 0; index < count; index += 1) {
    const start = offset + stringsStart + bytes.readUInt32LE(offset + 28 + index * 4);
    values.push(utf8 ? readUtf8String(bytes, start) : readUtf16String(bytes, start));
  }
  return { values, span };
}

function readUtf16String(bytes: Buffer, offset: number): string {
  let length = bytes.readUInt16LE(offset);
  let cursor = offset + 2;
  if (length & 0x8000) {
    length = ((length & 0x7fff) << 16) | bytes.readUInt16LE(cursor);
    cursor += 2;
  }
  return bytes.subarray(cursor, cursor + length * 2).toString('utf16le');
}

function readUtf8String(bytes: Buffer, offset: number): string {
  let cursor = skipUtf8Length(bytes, offset);
  const decoded = utf8Length(bytes, cursor);
  return bytes.subarray(decoded.next, decoded.next + decoded.value).toString('utf8');
}

function skipUtf8Length(bytes: Buffer, offset: number): number {
  return utf8Length(bytes, offset).next;
}

function utf8Length(bytes: Buffer, offset: number): { value: number; next: number } {
  const first = bytes[offset];
  if (first & 0x80) {
    return { value: ((first & 0x7f) << 8) | bytes[offset + 1], next: offset + 2 };
  }
  return { value: first, next: offset + 1 };
}
