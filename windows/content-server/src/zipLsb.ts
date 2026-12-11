import { createHash } from 'node:crypto';
import { createReadStream, openSync, readSync, closeSync, statSync } from 'node:fs';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createInflateRaw } from 'node:zlib';
import { ALLOWED_LSB_FILES, AUDIO_PATH, LSB_FORMAT_ID, LSB_MAX_SCHEMA, MANIFEST_PATH, METADATA_PATH, TEXT_PATH, WORDS_PATH, validateWords } from '../../../mobile/src/core/lsb';
import type { LsbManifest, LsbMetadata } from '../../../mobile/src/core/lsb';
import type { WordTiming } from '../../../mobile/src/core/models';
import { sha256Bytes } from '../../../mobile/src/core/sha256';
import { wavDurationMs } from '../../../mobile/src/core/wavProbe';
import { MAX_RESOURCE_BYTES } from '../../../mobile/src/distribution/protocol/constants';

const LOCAL = 0x04034b50;
const CENTRAL = 0x02014b50;
const EOCD = 0x06054b50;
const allowed = new Set<string>(ALLOWED_LSB_FILES);

export type InspectedStory = {
  contentId: string;
  title: string;
  packageSha256: string;
  sizeBytes: number;
  durationMs: number;
  syncStatus: string;
  createdAtEpochMs: number;
  updatedAtEpochMs: number;
  published: boolean;
};

type Member = {
  name: string;
  method: number;
  compressedSize: number;
  size: number;
  dataOffset: number;
};

export async function inspectLsbFile(filePath: string): Promise<InspectedStory> {
  const stat = statSync(filePath);
  if (!stat.isFile()) {
    throw new Error('O caminho indicado não é um ficheiro.');
  }
  if (stat.size <= 0) {
    throw new Error('O ficheiro está vazio.');
  }
  if (stat.size > MAX_RESOURCE_BYTES) {
    throw new Error('A história excede o limite de 100 MiB e não pode ser partilhada.');
  }
  const members = listMembers(filePath, stat.size);
  const files = new Map<string, Member>();
  members.forEach(member => {
    if (files.has(member.name)) {
      throw new Error('O pacote repete um ficheiro interno e foi rejeitado.');
    }
    files.set(member.name, member);
  });
  for (const name of ALLOWED_LSB_FILES) {
    if (!files.has(name)) {
      throw new Error(`Falta o ficheiro obrigatório ${name}.`);
    }
  }
  const manifest = JSON.parse(await readText(filePath, files.get(MANIFEST_PATH)!)) as LsbManifest;
  if (manifest.format !== LSB_FORMAT_ID) {
    throw new Error('Este ficheiro não é um pacote Ler sem Barreiras (.lsb).');
  }
  if (manifest.schemaVersion > LSB_MAX_SCHEMA || manifest.schemaVersion < 1) {
    throw new Error('A versão deste pacote não é reconhecida por esta aplicação.');
  }
  if (!manifest.contentId?.trim()) {
    throw new Error('O pacote não tem identificador de história.');
  }
  const metadataBytes = await readMember(filePath, files.get(METADATA_PATH)!);
  const textBytes = await readMember(filePath, files.get(TEXT_PATH)!);
  const wordsBytes = await readMember(filePath, files.get(WORDS_PATH)!);
  assertHash(manifest, METADATA_PATH, metadataBytes);
  assertHash(manifest, TEXT_PATH, textBytes);
  assertHash(manifest, WORDS_PATH, wordsBytes);
  const metadata = JSON.parse(utf8(metadataBytes)) as LsbMetadata;
  const text = utf8(textBytes).replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  if (!text.trim()) {
    throw new Error('O texto do exercício está vazio.');
  }
  if ((metadata.audioFile ?? '').includes('..') || (metadata.textFile ?? '').includes('..')) {
    throw new Error('O pacote contém referências internas inválidas.');
  }
  const words = JSON.parse(utf8(wordsBytes)) as WordTiming[];
  validateWords(text, words, metadata.durationMs);
  const audio = files.get(AUDIO_PATH)!;
  const audioSha = await hashMember(filePath, audio);
  const expectedAudio = manifest.files?.[AUDIO_PATH];
  if (!expectedAudio || expectedAudio.toLowerCase() !== audioSha) {
    throw new Error('A soma de verificação do áudio não coincide. O pacote pode ter sido alterado.');
  }
  const header = await readPrefix(filePath, audio, 4096);
  const audioDuration = wavDurationMs(header);
  if (metadata.durationMs > 0 && Math.abs(audioDuration - metadata.durationMs) > 250) {
    throw new Error('A duração do áudio não corresponde aos metadados do pacote.');
  }
  const title = metadata.title?.trim() || 'Sem título';
  return {
    contentId: manifest.contentId,
    title,
    packageSha256: await hashFile(filePath),
    sizeBytes: stat.size,
    durationMs: metadata.durationMs > 0 ? metadata.durationMs : audioDuration,
    syncStatus: metadata.syncStatus,
    createdAtEpochMs: metadata.createdAtEpochMs,
    updatedAtEpochMs: metadata.updatedAtEpochMs,
    published: metadata.syncStatus === 'COMPLETED',
  };
}

export async function hashFile(filePath: string): Promise<string> {
  const hash = createHash('sha256');
  await pipeline(createReadStream(filePath), hash);
  return hash.digest('hex');
}

function listMembers(filePath: string, fileSize: number): Member[] {
  const tailSize = Math.min(fileSize, 66 * 1024);
  const tail = Buffer.alloc(tailSize);
  const fd = openSync(filePath, 'r');
  try {
    readSync(fd, tail, 0, tailSize, fileSize - tailSize);
    let eocd = -1;
    for (let offset = tail.length - 22; offset >= 0; offset -= 1) {
      if (tail.readUInt32LE(offset) === EOCD) {
        eocd = offset;
        break;
      }
    }
    if (eocd < 0) {
      throw new Error('Este ficheiro não é um pacote .lsb válido.');
    }
    const count = tail.readUInt16LE(eocd + 10);
    const directorySize = tail.readUInt32LE(eocd + 12);
    const directoryOffset = tail.readUInt32LE(eocd + 16);
    if (count > 16 || directorySize > 1024 * 1024) {
      throw new Error('O pacote tem demasiadas entradas e foi rejeitado.');
    }
    const directory = Buffer.alloc(directorySize);
    readSync(fd, directory, 0, directorySize, directoryOffset);
    const members: Member[] = [];
    let cursor = 0;
    while (cursor + 46 <= directory.length) {
      if (directory.readUInt32LE(cursor) !== CENTRAL) {
        throw new Error('O índice do pacote está danificado.');
      }
      const flags = directory.readUInt16LE(cursor + 8);
      const method = directory.readUInt16LE(cursor + 10);
      const compressedSize = directory.readUInt32LE(cursor + 20);
      const size = directory.readUInt32LE(cursor + 24);
      const nameLength = directory.readUInt16LE(cursor + 28);
      const extraLength = directory.readUInt16LE(cursor + 30);
      const commentLength = directory.readUInt16LE(cursor + 32);
      const localOffset = directory.readUInt32LE(cursor + 42);
      const name = directory.subarray(cursor + 46, cursor + 46 + nameLength).toString('utf8');
      if ((flags & 0x1) !== 0) {
        throw new Error('O pacote está cifrado e foi rejeitado.');
      }
      if (method !== 0 && method !== 8) {
        throw new Error('A compressão deste pacote não é aceite.');
      }
      assertSafeName(name);
      if (!allowed.has(name)) {
        throw new Error(`O pacote contém um ficheiro inesperado (${name}) e foi rejeitado.`);
      }
      if (size > MAX_RESOURCE_BYTES || compressedSize > MAX_RESOURCE_BYTES) {
        throw new Error('A história excede o limite de 100 MiB e não pode ser partilhada.');
      }
      const local = Buffer.alloc(30);
      readSync(fd, local, 0, 30, localOffset);
      if (local.readUInt32LE(0) !== LOCAL) {
        throw new Error('O pacote está danificado.');
      }
      const localName = local.readUInt16LE(26);
      const localExtra = local.readUInt16LE(28);
      members.push({
        name,
        method,
        compressedSize,
        size,
        dataOffset: localOffset + 30 + localName + localExtra,
      });
      cursor += 46 + nameLength + extraLength + commentLength;
    }
    if (members.length !== count) {
      throw new Error('O índice do pacote está incompleto.');
    }
    return members;
  } finally {
    closeSync(fd);
  }
}

async function readText(filePath: string, member: Member): Promise<string> {
  return utf8(await readMember(filePath, member));
}

async function readMember(filePath: string, member: Member): Promise<Uint8Array> {
  if (member.size > 2 * 1024 * 1024) {
    throw new Error('Um ficheiro interno do pacote é demasiado grande.');
  }
  const compressed = await readExact(filePath, member.dataOffset, member.compressedSize);
  if (member.method === 0) {
    return compressed;
  }
  return inflate(compressed);
}

async function readPrefix(filePath: string, member: Member, limit: number): Promise<Uint8Array> {
  if (member.method === 0) {
    return readExact(filePath, member.dataOffset, Math.min(limit, member.size));
  }
  const compressed = await readExact(filePath, member.dataOffset, member.compressedSize);
  const inflated = await inflate(compressed);
  return inflated.subarray(0, Math.min(limit, inflated.length));
}

async function hashMember(filePath: string, member: Member): Promise<string> {
  const hash = createHash('sha256');
  const source = createReadStream(filePath, {
    start: member.dataOffset,
    end: member.dataOffset + member.compressedSize - 1,
  });
  if (member.method === 0) {
    await pipeline(source, hash);
  } else {
    await pipeline(source, createInflateRaw(), hash);
  }
  return hash.digest('hex');
}

function inflate(compressed: Uint8Array): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const parts: Buffer[] = [];
    const inflater = createInflateRaw();
    inflater.on('data', (chunk: Buffer) => parts.push(chunk));
    inflater.on('error', () => reject(new Error('Não foi possível ler um ficheiro interno do pacote.')));
    inflater.on('end', () => resolve(Buffer.concat(parts)));
    inflater.end(Buffer.from(compressed));
  });
}

async function readExact(filePath: string, offset: number, length: number): Promise<Uint8Array> {
  if (length === 0) {
    return new Uint8Array();
  }
  const chunks: Buffer[] = [];
  const stream = createReadStream(filePath, { start: offset, end: offset + length - 1 });
  for await (const chunk of stream as AsyncIterable<Buffer>) {
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function assertHash(manifest: LsbManifest, name: string, bytes: Uint8Array): void {
  const expected = manifest.files?.[name];
  if (!expected || expected.toLowerCase() !== sha256Bytes(bytes)) {
    throw new Error(`A soma de verificação de ${name} não coincide. O pacote pode ter sido alterado.`);
  }
}

function assertSafeName(name: string): void {
  if (!name || name.includes('\\') || name.includes('..') || name.startsWith('/') || name.includes('\0')) {
    throw new Error('O pacote contém um caminho interno inválido.');
  }
}

function utf8(bytes: Uint8Array): string {
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}

export function readFileSlice(filePath: string, offset: number, length: number): Promise<Uint8Array> {
  if (length <= 0) {
    return Promise.resolve(new Uint8Array());
  }
  const stream = createReadStream(filePath, { start: offset, end: offset + length - 1 });
  return Readable.toArray ? collect(stream) : collect(stream);
}

async function collect(stream: Readable): Promise<Uint8Array> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream as AsyncIterable<Buffer>) {
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
