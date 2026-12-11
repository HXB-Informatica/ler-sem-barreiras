export const STORY_LETTERS = [
  'A',
  'B',
  'C',
  'D',
  'E',
  'F',
  'G',
  'H',
  'I',
  'J',
  'K',
  'L',
  'M',
  'N',
  'O',
  'P',
  'Q',
  'R',
  'S',
  'T',
  'U',
  'V',
  'W',
  'X',
  'Y',
  'Z',
] as const;

const SKIP = /[\s\p{P}\p{S}]/u;

/** First A–Z letter of a title. Accents fold into the base letter; a leading number does not. */
export function storyLetter(title: string): string | null {
  const folded = title.normalize('NFD').replace(/\p{M}+/gu, '').toLocaleUpperCase('pt-PT');
  for (const char of folded) {
    if (char >= 'A' && char <= 'Z') {
      return char;
    }
    if (SKIP.test(char)) {
      continue;
    }
    return null;
  }
  return null;
}

export function lettersInUse(items: readonly { title: string }[]): Set<string> {
  const letters = new Set<string>();
  for (const item of items) {
    const letter = storyLetter(item.title);
    if (letter) {
      letters.add(letter);
    }
  }
  return letters;
}

export function storiesForLetter<T extends { title: string }>(items: readonly T[], letter: string | null): T[] {
  if (!letter) {
    return [...items];
  }
  return items.filter(item => storyLetter(item.title) === letter);
}

function foldTitle(title: string): string {
  return title.normalize('NFD').replace(/\p{M}+/gu, '').toLocaleLowerCase('pt-PT');
}

/** Free search: any part of the title, ignoring accents and capitals. */
export function storiesMatchingQuery<T extends { title: string }>(items: readonly T[], query: string): T[] {
  const needle = foldTitle(query).trim();
  if (!needle) {
    return [...items];
  }
  return items.filter(item => foldTitle(item.title).includes(needle));
}
