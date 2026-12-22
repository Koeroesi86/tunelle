import { useEffect, useState } from 'react';
import { systemAccentSchema } from '@shared/schemas/system-accent';
import type { SystemAccent } from '@shared/schemas/system-accent';
import { getBackend } from '../backend/backend';

/** The accent colour of the operating system while `enabled`, and again whenever it changes; undefined where the system has none. See docs/app/system-accent.md */
export const useSystemAccent = (enabled: boolean) => {
  const [accent, setAccent] = useState<SystemAccent>(undefined);

  useEffect(() => {
    if (!enabled) return undefined;

    let current = true;

    // the backend has no way to take a listener off, so a stale one ignores what it hears
    getBackend().on('SYSTEM_ACCENT', (payload) => current && setAccent(systemAccentSchema.parse(payload)));
    getBackend().send('SYSTEM_ACCENT_GET');
    return () => {
      current = false;
    };
  }, [enabled]);

  return accent;
};
