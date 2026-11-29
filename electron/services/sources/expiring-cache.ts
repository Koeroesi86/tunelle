interface Limits {
  /** How long a value is fresh after it was set, in milliseconds */
  expiresAfter: number;
  /** How many values are kept; the one that was used the longest ago is removed first */
  limit: number;
}

/** Values by their key, each fresh for a time, and no more of them than the limit */
export const createExpiringCache = <T>({ expiresAfter, limit }: Limits) => {
  // in the order of their last use, the latest at the end
  const entries = new Map<string, { value: T; expires: number }>();
  const put = (key: string, entry: { value: T; expires: number }) => {
    entries.delete(key);
    entries.set(key, entry);
    [...entries.keys()].slice(0, Math.max(entries.size - limit, 0)).forEach((oldest) => entries.delete(oldest));
  };

  return {
    /** The value while it is fresh, which counts as a use of it */
    get: (key: string) => {
      const entry = entries.get(key);
      if (!entry || entry.expires <= Date.now()) return undefined;

      put(key, entry);
      return entry.value;
    },
    /** The value that was set last, also after it expired, until the limit removes it */
    last: (key: string) => entries.get(key)?.value,
    set: (key: string, value: T) => put(key, { value, expires: Date.now() + expiresAfter }),
    /** Removes the key if it still has this value */
    forget: (key: string, value: T) => {
      if (entries.get(key)?.value === value) entries.delete(key);
    },
  };
};

/** Loads a key once while its answer is fresh; the requests that come while it loads share it, and a failed one is not kept */
export const createCachedLoad = <T>(limits: Limits, load: (key: string) => Promise<T>) => {
  const answers = createExpiringCache<Promise<T>>(limits);

  return (key: string) => {
    const known = answers.get(key);
    if (known) return known;

    const loading = load(key);
    answers.set(key, loading);
    loading.catch(() => answers.forget(key, loading));
    return loading;
  };
};
