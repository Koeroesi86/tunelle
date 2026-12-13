import { app, ipcMain } from 'electron';
import { enginePlayerCommandSchema, enginePlayerEventSchema } from '@shared/schemas/engine';
import type { EngineEvent, EnginePlayerCommand, EnginePlayerEvent } from '@shared/schemas/engine';
import { startEngine } from '../services/engine/engine';
import { createEnginePlayer } from '../services/engine/engine-player';
import { createRadioStreamDeps } from '../services/radio/radio-stream-deps';
import { logError } from '../utils/log-error';
import { sendIfAlive } from '../utils/send-if-alive';
import type { ListenerContext } from './listener-context';

/** The page steers the player of the native engine, which starts with the first command. See docs/app/native-engine.md */
const registerEngineListeners = ({ database, windows, radio, radioArt, sources }: ListenerContext) => {
  let player: ReturnType<typeof createEnginePlayer> | undefined;

  const tell = (event: EnginePlayerEvent | EngineEvent) => {
    if (windows.main) sendIfAlive(windows.main.webContents, 'ENGINE_EVENT', enginePlayerEventSchema.parse(event));
  };

  const stop = () => {
    const closing = player;
    player = undefined;
    closing?.close();
  };

  const start = () => {
    // macOS keeps the app running without a window, where nothing is left to steer the engine
    const window = windows.main;
    window?.once('closed', stop);
    const engine = startEngine();
    const started = createEnginePlayer(engine, { database, sources, radio: createRadioStreamDeps(radio, radioArt, windows) }, tell);
    engine.exited.then(() => {
      window?.off('closed', stop);
      // closed by the app: nobody has to hear of it
      if (player !== started) return;
      player = undefined;
      started.close();
      tell({ event: 'exited' });
    }, logError);
    return started;
  };

  const load = async (path: string, play: boolean, target: ReturnType<typeof createEnginePlayer>) => {
    const loaded = await target.load(path, play).catch((error: unknown) => {
      logError(error);
      return false;
    });
    if (loaded === false) tell({ event: 'loadFailed', path });
  };

  const run = (command: EnginePlayerCommand) => {
    const target = (player ??= start());
    switch (command.cmd) {
      case 'load':
        return load(command.path, command.play, target);
      case 'queue':
        return target.queue(command.path, command.gain).catch(logError);
      case 'unqueue':
        return target.unqueue();
      case 'play':
        return target.play();
      case 'pause':
        return target.pause();
      case 'stop':
        return target.stop();
      default:
        return target.control(command);
    }
  };

  ipcMain.on('ENGINE_COMMAND', (_event, payload: unknown) => {
    const command = enginePlayerCommandSchema.safeParse(payload);
    if (!command.success) return logError(command.error);
    run(command.data);
  });

  app.on('will-quit', stop);
};

export default registerEngineListeners;
