/** The words of what was typed, in lower case: nothing else of it is searched for, so it cannot be read as a part of a query language */
export const searchWords = (typed: string) =>
  typed
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}'’]+/gu, ' ')
    .trim();
