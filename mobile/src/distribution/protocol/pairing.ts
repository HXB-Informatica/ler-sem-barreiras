import { sha256Utf8 } from '../../core/sha256';
import { PAIRING_TTL_MS } from './constants';

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export type PairingChallenge = {
  code: string;
  expiresAtEpochMs: number;
};

export function generatePairingCode(randomByte: () => number = defaultRandomByte, length = 8): string {
  let code = '';
  for (let i = 0; i < length; i++) {
    code += ALPHABET[randomByte() % ALPHABET.length];
  }
  return code;
}

export function createPairingChallenge(now: number, randomByte?: () => number): PairingChallenge {
  return {
    code: generatePairingCode(randomByte),
    expiresAtEpochMs: now + PAIRING_TTL_MS,
  };
}

export function pairingCodeValid(code: string, expected: string, now: number, expiresAtEpochMs: number): 'ok' | 'expired' | 'rejected' {
  if (now > expiresAtEpochMs) {
    return 'expired';
  }
  if (!constantTimeEqual(code.trim().toUpperCase(), expected.trim().toUpperCase())) {
    return 'rejected';
  }
  return 'ok';
}

export function newSessionToken(randomByte: () => number = defaultRandomByte): string {
  const bytes = new Uint8Array(32);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = randomByte();
  }
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}

export function tokenHash(token: string): string {
  return sha256Utf8(token);
}

export function tokenMatches(token: string, expectedHash: string | null | undefined): boolean {
  if (!expectedHash) {
    return false;
  }
  return constantTimeEqual(tokenHash(token), expectedHash.toLowerCase());
}

export function constantTimeEqual(left: string, right: string): boolean {
  const a = left.toLowerCase();
  const b = right.toLowerCase();
  const length = Math.max(a.length, b.length);
  let diff = a.length === b.length ? 0 : 1;
  for (let i = 0; i < length; i++) {
    diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  }
  return diff === 0;
}

export function fingerprintsMatch(actual: string, expected: string): boolean {
  return constantTimeEqual(actual.replace(/:/g, ''), expected.replace(/:/g, ''));
}

function defaultRandomByte(): number {
  const bytes = new Uint8Array(1);
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
    return bytes[0];
  }
  return Math.floor(Math.random() * 256);
}
