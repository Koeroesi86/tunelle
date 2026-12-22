import type { DatabaseSync as Database } from 'node:sqlite';
import type { AppWindows } from '@shared/types/global';
import type { RadioArt } from '../services/radio/radio-art';
import type { RadioBrowser } from '../services/radio/radio-browser';
import type { Sources } from '../services/sources/sources';
import type { UpdateManager } from '../services/updates/update-manager';
import type { ListenerContext } from './listener-context';
import registerWindowListeners from './register-window-listeners';
import registerStateListeners from './register-state-listeners';
import registerLibraryListeners from './register-library-listeners';
import registerRadioListeners from './register-radio-listeners';
import registerFavouriteListeners from './register-favourite-listeners';
import registerHistoryListeners from './register-history-listeners';
import registerPlaylistListeners from './register-playlist-listeners';
import registerLauncherListeners from './register-launcher-listeners';
import registerUpdateListeners from './register-update-listeners';
import registerArtistPhotoListeners from './register-artist-photo-listeners';
import registerArtistPhotoChoiceListeners from './register-artist-photo-choice-listeners';
import registerAlbumCoverListeners from './register-album-cover-listeners';
import registerLoudnessListeners from './register-loudness-listeners';
import registerBackgroundTaskListeners from './register-background-task-listeners';
import registerMprisListeners from './register-mpris-listeners';
import registerSystemAccentListeners from './register-system-accent-listeners';
import registerRemoteListeners from './register-remote-listeners';
import registerSourceListeners from './register-source-listeners';
import registerPlexListeners from './register-plex-listeners';
import registerMediaPermission from '../windows/media-permission';
import registerFfmpegListeners from './register-ffmpeg-listeners';
import registerEngineListeners from './register-engine-listeners';

const registrars: ((context: ListenerContext) => void)[] = [
  registerWindowListeners,
  registerStateListeners,
  registerLibraryListeners,
  registerRadioListeners,
  registerFavouriteListeners,
  registerHistoryListeners,
  registerPlaylistListeners,
  registerLauncherListeners,
  registerUpdateListeners,
  registerArtistPhotoListeners,
  registerArtistPhotoChoiceListeners,
  registerAlbumCoverListeners,
  registerLoudnessListeners,
  registerBackgroundTaskListeners,
  registerMprisListeners,
  registerSystemAccentListeners,
  registerRemoteListeners,
  registerSourceListeners,
  registerPlexListeners,
  registerMediaPermission,
  registerFfmpegListeners,
  registerEngineListeners,
];

function setupListeners(
  database: Database,
  windows: AppWindows,
  radio: RadioBrowser,
  radioArt: RadioArt,
  sources: Sources,
  updates: UpdateManager,
  loudness: ListenerContext['loudness']
) {
  registrars.forEach((register) => register({ database, windows, radio, radioArt, sources, updates, loudness }));
}

export default setupListeners;
