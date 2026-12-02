import { paceWordIndex } from '../readingPace';

describe('paceWordIndex', () => {
  it('avança uma palavra de cada vez ao ritmo escolhido', () => {
    expect(paceWordIndex(0, 60, 4)).toBe(0);
    expect(paceWordIndex(999, 60, 4)).toBe(0);
    expect(paceWordIndex(1000, 60, 4)).toBe(1);
    expect(paceWordIndex(9000, 60, 4)).toBe(3);
  });

  it('não marca palavras quando o guia não tem texto', () => {
    expect(paceWordIndex(500, 100, 0)).toBe(-1);
  });
});
