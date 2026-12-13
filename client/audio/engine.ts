import { enginePlayerEventSchema } from '@shared/schemas/engine';
import type { EnginePlayerCommand, EnginePlayerEvent } from '@shared/schemas/engine';
import { getBackend } from '../backend/backend';
import { onMessage } from '../services/on-message';

let listener: ((event: EnginePlayerEvent) => void) | undefined;
let subscribed = false;

export const sendEngineCommand = (command: EnginePlayerCommand) => getBackend().send('ENGINE_COMMAND', command);

/** Hears the events of the native engine, undefined stops it; the channel is listened to once, as the backend cannot let go of it */
export const listenToEngine = (next: ((event: EnginePlayerEvent) => void) | undefined) => {
  listener = next;
  if (subscribed) return;

  subscribed = true;
  onMessage('ENGINE_EVENT', enginePlayerEventSchema, (event) => listener?.(event));
};
