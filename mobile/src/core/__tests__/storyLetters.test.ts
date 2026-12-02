import { lettersInUse, storiesForLetter, storiesMatchingQuery, storyLetter } from '../storyLetters';

describe('storyLetter', () => {
  it('uses the first letter and folds Portuguese accents', () => {
    expect(storyLetter('Árvore alta')).toBe('A');
    expect(storyLetter('é uma vez')).toBe('E');
    expect(storyLetter('  «O patinho»')).toBe('O');
    expect(storyLetter('Chapéu')).toBe('C');
    expect(storyLetter('ção')).toBe('C');
  });

  it('leaves titles that start with a number out of the alphabet', () => {
    expect(storyLetter('3 porquinhos')).toBeNull();
    expect(storyLetter('   ')).toBeNull();
  });
});

describe('storiesForLetter', () => {
  const items = [{ title: 'Árvore' }, { title: 'O gato' }, { title: 'Amigos' }, { title: '3 porquinhos' }];

  it('keeps every story when no letter is chosen', () => {
    expect(storiesForLetter(items, null)).toEqual(items);
  });

  it('matches only the chosen letter', () => {
    expect(storiesForLetter(items, 'A').map(item => item.title)).toEqual(['Árvore', 'Amigos']);
    expect(storiesForLetter(items, 'B')).toEqual([]);
  });

  it('records which letters have at least one story', () => {
    expect([...lettersInUse(items)].sort()).toEqual(['A', 'O']);
  });
});

describe('storiesMatchingQuery', () => {
  const items = [{ title: 'Árvore alta' }, { title: 'O gato' }, { title: 'Amigos' }];

  it('returns every story when the query is empty', () => {
    expect(storiesMatchingQuery(items, '   ')).toEqual(items);
  });

  it('finds part of a title without accents or capitals', () => {
    expect(storiesMatchingQuery(items, 'arvore').map(item => item.title)).toEqual(['Árvore alta']);
    expect(storiesMatchingQuery(items, 'GAT')).toEqual([{ title: 'O gato' }]);
    expect(storiesMatchingQuery(items, 'zebra')).toEqual([]);
  });
});
