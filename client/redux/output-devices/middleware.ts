import { sendEngineCommand } from '../../audio/engine';
import { playsWithEngine } from '../../audio/native-engine';
import type { OutputDevice } from '../../audio/output-device';
import { actionMiddleware, onAction } from '../on-action';

/** Chromium hides the devices until the page may see them: it gives one placeholder with no id, which is the system default and not a device to pick */
const isPickable = ({ kind, deviceId }: MediaDeviceInfo) =>
  kind === 'audiooutput' && deviceId !== '' && deviceId !== 'default' && deviceId !== 'communications';

const listOutputDevices = async (): Promise<OutputDevice[]> => {
  const devices = (await navigator.mediaDevices?.enumerateDevices()) ?? [];
  return devices.filter(isPickable).map(({ deviceId, label }) => ({ id: deviceId, label }));
};

/** Keeps the output devices that are there in the state; with the native engine they are its own, which it lists when asked. See docs/app/native-engine-device.md */
const middleware = actionMiddleware((store) => {
  const native = () => playsWithEngine(store.getState().uiState.nativeEngine);
  const refreshPage = () =>
    listOutputDevices()
      .then((devices) => {
        // the engine can have been switched on meanwhile, and its devices have other ids
        if (!native()) store.dispatch({ type: 'OUTPUT_DEVICES_LOADED', payload: { devices } });
      })
      .catch((err) => console.error(err));
  // the engine does not hear of a device that was plugged in, the page does
  const refresh = () => (native() ? sendEngineCommand({ cmd: 'devices' }) : refreshPage());

  return [
    onAction('APP_INIT', () => {
      refresh();
      navigator.mediaDevices?.addEventListener('devicechange', refresh);
    }),
    // the state still holds the old value here, and the list of the page is stored only once it is the new one
    onAction('TOGGLE_NATIVE_ENGINE', () => {
      if (native()) refreshPage();
    }),
  ];
});

export default middleware;
