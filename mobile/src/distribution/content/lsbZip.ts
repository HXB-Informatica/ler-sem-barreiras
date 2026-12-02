import { ALLOWED_LSB_FILES } from '../../core/lsb';
import type { LsbFileMap } from '../../core/lsb';

const LOCAL = 0x04034b50;
const CENTRAL = 0x02014b50;
const EOCD = 0x06054b50;
const UTF8_FLAG = 0x0800;

const allowed = new Set<string>(ALLOWED_LSB_FILES);

export function zipStore(files: LsbFileMap): Uint8Array {
  const names = Object.keys(files);
  if (names.length > 16) {
    throw new Error('O pacote tem demasiadas entradas e foi rejeitado.');
  }
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;
  let total = 0;
  for (const name of names) {
    const data = files[name];
    assertSafeName(name);
    total += data.length;
    if (data.length > 80 * 1024 * 1024 || total > 100 * 1024 * 1024) {
      throw new Error('O pacote é demasiado grande e foi rejeitado.');
    }
    const crc = crc32(data);
    const nameBytes = utf8(name);
    const local = new Uint8Array(30 + nameBytes.length + data.length);
    const view = new DataView(local.buffer);
    view.setUint32(0, LOCAL, true);
    view.setUint16(4, 20, true);
    view.setUint16(6, UTF8_FLAG, true);
    view.setUint16(8, 0, true);
    view.setUint16(10, 0, true);
    view.setUint16(12, 0, true);
    view.setUint32(14, crc, true);
    view.setUint32(18, data.length, true);
    view.setUint32(22, data.length, true);
    view.setUint16(26, nameBytes.length, true);
    view.setUint16(28, 0, true);
    local.set(nameBytes, 30);
    local.set(data, 30 + nameBytes.length);
    locals.push(local);

    const central = new Uint8Array(46 + nameBytes.length);
    const centralView = new DataView(central.buffer);
    centralView.setUint32(0, CENTRAL, true);
    centralView.setUint16(4, 20, true);
    centralView.setUint16(6, 20, true);
    centralView.setUint16(8, UTF8_FLAG, true);
    centralView.setUint16(10, 0, true);
    centralView.setUint16(12, 0, true);
    centralView.setUint16(14, 0, true);
    centralView.setUint32(16, crc, true);
    centralView.setUint32(20, data.length, true);
    centralView.setUint32(24, data.length, true);
    centralView.setUint16(28, nameBytes.length, true);
    centralView.setUint16(30, 0, true);
    centralView.setUint16(32, 0, true);
    centralView.setUint16(34, 0, true);
    centralView.setUint16(36, 0, true);
    centralView.setUint32(38, 0, true);
    centralView.setUint32(42, offset, true);
    central.set(nameBytes, 46);
    centrals.push(central);
    offset += local.length;
  }
  const centralSize = centrals.reduce((sum, item) => sum + item.length, 0);
  const end = new Uint8Array(22);
  const endView = new DataView(end.buffer);
  endView.setUint32(0, EOCD, true);
  endView.setUint16(4, 0, true);
  endView.setUint16(6, 0, true);
  endView.setUint16(8, names.length, true);
  endView.setUint16(10, names.length, true);
  endView.setUint32(12, centralSize, true);
  endView.setUint32(16, offset, true);
  endView.setUint16(20, 0, true);
  return concat([...locals, ...centrals, end]);
}

export function unzipStore(bytes: Uint8Array): LsbFileMap {
  const files: LsbFileMap = {};
  let cursor = 0;
  let count = 0;
  let total = 0;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  while (cursor + 4 <= bytes.length) {
    const signature = view.getUint32(cursor, true);
    if (signature === CENTRAL || signature === EOCD) {
      break;
    }
    if (signature !== LOCAL) {
      throw new Error('O pacote .lsb está danificado.');
    }
    if (cursor + 30 > bytes.length) {
      throw new Error('O pacote .lsb está danificado.');
    }
    count += 1;
    if (count > 16) {
      throw new Error('O pacote tem demasiadas entradas e foi rejeitado.');
    }
    const method = view.getUint16(cursor + 8, true);
    const crc = view.getUint32(cursor + 14, true);
    const size = view.getUint32(cursor + 18, true);
    const nameLen = view.getUint16(cursor + 26, true);
    const extraLen = view.getUint16(cursor + 28, true);
    const nameStart = cursor + 30;
    const dataStart = nameStart + nameLen + extraLen;
    const dataEnd = dataStart + size;
    if (dataEnd > bytes.length) {
      throw new Error('O pacote .lsb está danificado.');
    }
    const name = utf8Decode(bytes.subarray(nameStart, nameStart + nameLen));
    assertSafeName(name);
    if (!allowed.has(name)) {
      throw new Error(`O pacote contém um ficheiro não permitido: ${name}`);
    }
    if (method !== 0) {
      throw new Error('Este leitor só aceita o pacote sem compressão adicional nesta verificação.');
    }
    const data = bytes.slice(dataStart, dataEnd);
    if (data.length > 80 * 1024 * 1024) {
      throw new Error('Um ficheiro do pacote excede o tamanho permitido.');
    }
    if (crc32(data) !== crc) {
      throw new Error('A soma de verificação interna do pacote não coincide.');
    }
    total += data.length;
    if (total > 100 * 1024 * 1024) {
      throw new Error('O pacote é demasiado grande e foi rejeitado.');
    }
    files[name] = data;
    cursor = dataEnd;
  }
  if (count === 0) {
    throw new Error('O pacote .lsb não contém ficheiros.');
  }
  return files;
}

function assertSafeName(name: string): void {
  const cleaned = name.replace(/\\/g, '/').trim();
  if (
    cleaned.length === 0 ||
    cleaned.startsWith('/') ||
    cleaned.includes('..') ||
    cleaned.includes(':') ||
    cleaned.split('/').some(part => part.length === 0 || part === '.' || part === '..')
  ) {
    throw new Error('O pacote tenta escrever fora da pasta de destino e foi rejeitado.');
  }
}

function utf8(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

function utf8Decode(bytes: Uint8Array): string {
  return new TextDecoder().decode(bytes);
}

function concat(parts: Uint8Array[]): Uint8Array {
  const size = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(size);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc ^= bytes[i];
    for (let bit = 0; bit < 8; bit++) {
      const mask = -(crc & 1);
      crc = (crc >>> 1) ^ (0xedb88320 & mask);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}
