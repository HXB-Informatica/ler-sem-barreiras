export type ReaderTypeface = 'system' | 'opendyslexic' | 'atkinson';

export const TYPEFACE_ORDER: ReaderTypeface[] = ['system', 'opendyslexic', 'atkinson'];

export function typefaceLabel(kind: ReaderTypeface): string {
  switch (kind) {
    case 'opendyslexic':
      return 'OpenDyslexic';
    case 'atkinson':
      return 'Atkinson Hyperlegible';
    default:
      return 'Fonte do tablet';
  }
}

export function typefaceFamily(kind: ReaderTypeface, bold = false): string | undefined {
  if (kind === 'opendyslexic') {
    return bold ? 'OpenDyslexic-Bold' : 'OpenDyslexic-Regular';
  }
  if (kind === 'atkinson') {
    return bold ? 'AtkinsonHyperlegible-Bold' : 'AtkinsonHyperlegible-Regular';
  }
  return undefined;
}

export function nextTypeface(kind: ReaderTypeface): ReaderTypeface {
  const index = TYPEFACE_ORDER.indexOf(kind);
  return TYPEFACE_ORDER[(index + 1) % TYPEFACE_ORDER.length];
}
