export type CoverKind = 'jpeg' | 'png';

const MAX_COVER_BYTES = 6 * 1024 * 1024;

export function coverKind(bytes: Uint8Array): CoverKind | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'jpeg';
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return 'png';
  }
  return null;
}

export function assertCoverImage(bytes: Uint8Array): CoverKind {
  if (bytes.length === 0) {
    throw new Error('A imagem está vazia.');
  }
  if (bytes.length > MAX_COVER_BYTES) {
    throw new Error('A imagem é demasiado grande. Escolha uma capa mais pequena.');
  }
  const kind = coverKind(bytes);
  if (!kind) {
    throw new Error('A capa tem de ser uma imagem JPEG ou PNG.');
  }
  return kind;
}

export function coverFileName(kind: CoverKind): string {
  return kind === 'png' ? 'cover.png' : 'cover.jpg';
}

export function coverDataUri(kind: CoverKind, base64: string): string {
  return `data:image/${kind === 'png' ? 'png' : 'jpeg'};base64,${base64}`;
}
