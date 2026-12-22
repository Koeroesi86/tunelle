import type { SystemAccent } from '@shared/schemas/system-accent';

/** Reads the accent colour of the operating system while `enabled`, undefined where the system has none */
export type UseSystemAccent = (enabled: boolean) => SystemAccent;
