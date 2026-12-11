import { createHash, createSign, generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { hostname, userInfo } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

export type ServerIdentity = {
  deviceId: string;
  fingerprint: string;
  certificatePem: string;
  privateKeyPem: string;
};

type StoredIdentity = ServerIdentity;

export function loadOrCreateIdentity(dataDir: string): ServerIdentity {
  mkdirSync(dataDir, { recursive: true });
  const file = join(dataDir, 'identity.json');
  try {
    const stored = JSON.parse(readFileSync(file, 'utf8')) as StoredIdentity;
    if (stored.deviceId && stored.fingerprint && stored.certificatePem && stored.privateKeyPem) {
      return stored;
    }
  } catch {
    // First run, or a damaged file. A new identity is created below.
  }
  const created = createIdentity();
  writeFileSync(file, JSON.stringify(created), { encoding: 'utf8', mode: 0o600 });
  restrictToCurrentUser(file);
  return created;
}

export function createIdentity(): ServerIdentity {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = publicKey.export({ format: 'jwk' });
  const modulus = Buffer.from(jwk.n ?? '', 'base64url');
  const exponent = Buffer.from(jwk.e ?? '', 'base64url');
  const now = new Date();
  const until = new Date(now.getTime() + 5 * 365 * 24 * 60 * 60 * 1000);
  const serial = randomBytes(8);
  serial[0] |= 0x01;
  const name = derName('Ler sem Barreiras');
  const spki = derSequence(
    derSequence(derOid(1, 2, 840, 113549, 1, 1, 1), derNull()),
    derBitString(derSequence(derInteger(modulus), derInteger(exponent))),
  );
  const tbs = derSequence(
    derInteger(serial),
    sha256RsaAlgorithm(),
    name,
    derSequence(derUtcTime(now), derUtcTime(until)),
    name,
    spki,
  );
  const signature = createSign('RSA-SHA256').update(tbs).sign(privateKey);
  const certificate = derSequence(tbs, sha256RsaAlgorithm(), derBitString(signature));
  const certificatePem = toPem(certificate, 'CERTIFICATE');
  const privateKeyPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  return {
    deviceId: randomUUID(),
    fingerprint: createHash('sha256').update(certificate).digest('hex'),
    certificatePem,
    privateKeyPem,
  };
}

function restrictToCurrentUser(file: string): void {
  const user = userInfo().username;
  if (!user || process.platform !== 'win32') {
    return;
  }
  spawnSync('icacls', [file, '/inheritance:r', '/grant:r', `${user}:(R,W)`], { windowsHide: true });
}

export function computerLabel(): string {
  const name = hostname().trim();
  return name || 'Computador da sala';
}

function toPem(der: Buffer, label: string): string {
  const body = der.toString('base64').replace(/(.{64})/g, '$1\n');
  return `-----BEGIN ${label}-----\n${body}\n-----END ${label}-----\n`;
}

function derInteger(unsigned: Buffer): Buffer {
  let body = unsigned;
  while (body.length > 1 && body[0] === 0) {
    body = body.subarray(1);
  }
  if ((body[0] & 0x80) !== 0) {
    body = Buffer.concat([Buffer.from([0]), body]);
  }
  return derTag(0x02, body);
}

function derNull(): Buffer {
  return Buffer.from([0x05, 0x00]);
}

function derUtf8(text: string): Buffer {
  return derTag(0x0c, Buffer.from(text, 'utf8'));
}

function derUtcTime(date: Date): Buffer {
  const year = date.getUTCFullYear() % 100;
  const stamp = [year, date.getUTCMonth() + 1, date.getUTCDate(), date.getUTCHours(), date.getUTCMinutes(), date.getUTCSeconds()]
    .map(part => String(part).padStart(2, '0'))
    .join('');
  return derTag(0x17, Buffer.from(`${stamp}Z`, 'ascii'));
}

function derBitString(data: Buffer): Buffer {
  return derTag(0x03, Buffer.concat([Buffer.from([0]), data]));
}

function derSequence(...parts: Buffer[]): Buffer {
  return derTag(0x30, Buffer.concat(parts));
}

function derSet(...parts: Buffer[]): Buffer {
  return derTag(0x31, Buffer.concat(parts));
}

function derName(commonName: string): Buffer {
  return derSequence(derSet(derSequence(derOid(2, 5, 4, 3), derUtf8(commonName))));
}

function sha256RsaAlgorithm(): Buffer {
  return derSequence(derOid(1, 2, 840, 113549, 1, 1, 11), derNull());
}

function derOid(...nodes: number[]): Buffer {
  const body: number[] = [nodes[0] * 40 + nodes[1]];
  nodes.slice(2).forEach(node => {
    const encoded: number[] = [];
    let value = node;
    encoded.push(value & 0x7f);
    value >>= 7;
    while (value > 0) {
      encoded.push((value & 0x7f) | 0x80);
      value >>= 7;
    }
    for (let index = encoded.length - 1; index >= 0; index -= 1) {
      body.push(encoded[index]);
    }
  });
  return derTag(0x06, Buffer.from(body));
}

function derTag(tag: number, content: Buffer): Buffer {
  return Buffer.concat([Buffer.from([tag]), derLength(content.length), content]);
}

function derLength(length: number): Buffer {
  if (length < 128) {
    return Buffer.from([length]);
  }
  const bytes: number[] = [];
  let value = length;
  while (value > 0) {
    bytes.unshift(value & 0xff);
    value >>= 8;
  }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}
