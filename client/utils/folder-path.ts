export const withForwardSlashes = (path: string) => path.replace(/\\/g, '/');

/** The path with one slash at its end, so a folder with the same start in its name is not taken for it */
export const asFolder = (path: string) => `${withForwardSlashes(path).replace(/\/+$/, '')}/`;
