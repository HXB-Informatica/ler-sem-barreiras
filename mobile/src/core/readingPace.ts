export const READING_PACES = [
  { id: 'slow', label: 'Devagar', wordsPerMinute: 70 },
  { id: 'steady', label: 'Constante', wordsPerMinute: 100 },
  { id: 'fluent', label: 'Fluente', wordsPerMinute: 130 },
] as const;

export type ReadingPaceId = (typeof READING_PACES)[number]['id'];

export function paceWordIndex(elapsedMs: number, wordsPerMinute: number, wordCount: number): number {
  if (wordCount <= 0 || wordsPerMinute <= 0 || elapsedMs < 0) {
    return -1;
  }
  const msPerWord = 60000 / wordsPerMinute;
  return Math.min(wordCount - 1, Math.floor(elapsedMs / msPerWord));
}
