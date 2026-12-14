import { getBackend } from '../backend/backend';

/** Whether the native engine plays: the setting is on and there is an engine to start; without one the stored setting stays */
export const playsWithEngine = (nativeEngine: boolean) => nativeEngine && !getBackend().capabilities.engineMissing;
