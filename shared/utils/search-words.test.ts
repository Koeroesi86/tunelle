import { describe, expect, it } from 'vitest';
import { searchWords } from './search-words';

describe('searchWords', () => {
  it.each([
    ['Grateful  Dead', 'grateful dead'],
    ['title:(x) OR *', 'title x or'],
    ['Sigur Rós ’99', 'sigur rós ’99'],
    ['!!!', ''],
    ['   ', ''],
  ])('takes the words of %j', (typed, words) => {
    expect(searchWords(typed)).toBe(words);
  });
});
