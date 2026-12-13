import type { AppWindows } from '@shared/types/global';
import type { RadioStreamDeps } from '../../protocols/radio-proxy';
import type { RadioArt } from './radio-art';
import type { RadioBrowser } from './radio-browser';

/** What a stream of a station needs, whoever plays it: its address, and the page to tell what the stream says */
export const createRadioStreamDeps = (radio: Pick<RadioBrowser, 'resolveStream'>, radioArt: RadioArt, windows: AppWindows) =>
  ({
    resolveStream: radio.resolveStream,
    onSampleRate: (uuid, sampleRate) => windows.main?.webContents.send('RADIO_STREAM_RATE', { uuid, sampleRate }),
    onFailure: (uuid, error) => windows.main?.webContents.send('RADIO_STREAM_FAILED', { uuid, error }),
    onTitle: (uuid, title, streamUrl) => {
      windows.main?.webContents.send('RADIO_STREAM_TITLE', { uuid, title });
      radioArt
        .lookup(title, streamUrl)
        .then((art) => windows.main?.webContents.send('RADIO_STREAM_ART', { uuid, title, art }))
        .catch((error) => console.error(error));
    },
  }) satisfies RadioStreamDeps;
