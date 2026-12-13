export const radioPrefix = 'radio:';

/** The station of a track, undefined for any other track */
export const radioUuidOf = (path: string) => (path.startsWith(radioPrefix) ? path.slice(radioPrefix.length) : undefined);
