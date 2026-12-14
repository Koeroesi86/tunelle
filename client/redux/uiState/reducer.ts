import type { Reducer } from 'redux';
import type { Track } from '@shared/types/library';
import { restoreCoverSize } from '../../utils/cover-size';
import { isGone } from '../../domain/gone-items';
import { knownFolders, parseFolders } from '@shared/types/library-query';
import { parseRadioQuery } from '@shared/types/radio-query';
import { defaultPowerSavingMode } from '@shared/schemas/settings';
import { isAppAction } from '../types';
import type { UiState } from '../types';
import type { NavigationGroup, OnlineGroup, OnlineView } from '../../domain/navigation';
import { radioUuidOf } from '../../domain/radio-track';
import { defaultTheme, parseAccent, restoreTheme } from '../../theme';
import { defaultNormalization } from '../../audio/loudness';
import { restoreOutputDevice } from '../../audio/output-device';
import { clampGain, defaultGains, restoreGains } from '../../audio/equalizer';
import { autoAccent } from '../../constants/theme';
import { coverSizes } from '../../constants/cover-size';

const allSources: OnlineGroup[] = ['archive', 'subsonic', 'jellyfin', 'plex'];

/** Opens or folds a group of the sidebar as an accordion: opening one folds the others of its level, the groups inside the online group being kept in the list of the folded ones */
const setGroupOpen = (state: UiState, group: NavigationGroup, open: boolean): UiState => {
  const topLevel = group === 'library' || group === 'online' || group === 'playlists';
  if (topLevel && open) return { ...state, libraryOpen: group === 'library', onlineOpen: group === 'online', playlistsOpen: group === 'playlists' };
  if (group === 'library') return { ...state, libraryOpen: false };
  if (group === 'online') return { ...state, onlineOpen: false };
  if (group === 'playlists') return { ...state, playlistsOpen: false };

  const closed = open ? allSources.filter((kind) => kind !== group) : [...state.closedSources.filter((kind) => kind !== group), group];
  return { ...state, closedSources: closed };
};

const initialState: UiState = {
  view: 'albums',
  onlineView: 'radio',
  libraryOpen: false,
  onlineOpen: false,
  playlistsOpen: false,
  closedSources: allSources,
  overviewGroup: 'library',
  tab: 'home',
  favouritesSource: undefined,
  favouritesOrder: 'recent',
  showFaders: false,
  selectedTracks: {},
  outputDevices: [],
  playlistId: null,
  nowPlaying: [],
  played: [],
  currentSong: null,
  currentTime: 0,
  volume: 0.5,
  normalization: defaultNormalization,
  outputDevice: undefined,
  nativeEngine: false,
  bitPerfect: false,
  selectedAlbum: null,
  scanningFolder: null,
  progress: 0,
  totalCount: 0,
  maximized: false,
  isPlaying: false,
  upNext: null,
  playNext: [],
  goneItems: [],
  streamTitle: null,
  streamArt: null,
  streamSampleRate: null,
  streamError: null,
  launcher: { available: false, enabled: false, offered: false, external: false },
  remoteHost: undefined,
  remoteListener: undefined,
  remoteNearby: [],
  shuffle: false,
  repeat: false,
  equalizer: defaultGains,
  desktopBlur: false,
  reduceMotion: false,
  language: undefined,
  // a saved theme restores as it was, so the cover colour is only what a theme that was never picked starts with
  theme: { ...defaultTheme, accent: autoAccent },
  trackSort: undefined,
  albumSort: undefined,
  coverSize: coverSizes.default,
  groupSort: undefined,
  artistPhotos: true,
  artistPhotoFailure: undefined,
  artistPhotoCandidates: undefined,
  albumCoverFailure: undefined,
  playlistImport: undefined,
  albumCoverCandidates: undefined,
  artistPhotoRevision: 0,
  watchFolders: true,
  measureLoudness: true,
  powerSaving: defaultPowerSavingMode,
  savingPower: false,
  softwareRendering: false,
  loudnessStatus: undefined,
  loudnessFailed: undefined,
  backgroundTasks: [],
  notifyLibraryChanges: true,
  openGroup: undefined,
  groupFilter: '',
  libraryFolders: [],
  radioQuery: {},
  librarySearch: '',
};

// the Shoutcast page and the Spotify page are gone, any other saved view shows the radio
const restoreOnlineView = (): OnlineView => 'radio';

const byPath = (tracks: Track[]) => Object.fromEntries(tracks.map((track) => [track.path, track]));

const slashes = (path: string) => path.replace(/\\/g, '/');

/**
 * Whether a file is in the folder, a folder with the same start in its name is another one. The library stores the paths of tracks with forward
 * slashes and a folder keeps the ones it was picked with, so the two are compared with the same slash
 */
const isInside = (file: string, folder: string) => slashes(file).startsWith(`${slashes(folder).replace(/\/+$/, '')}/`);

const toNumber = (value: number | string) => parseFloat(`${value || 0}`);

/** Where the song that plays stood in the queue once the track at this index is removed: its own place when it is the one removed, a step less when an earlier track goes */
const removedPlace = ({ nowPlaying, currentSong, removedAt }: UiState, index: number) => {
  if (nowPlaying[index]?.path === currentSong?.path) return index;
  return removedAt !== undefined && index < removedAt ? removedAt - 1 : removedAt;
};

const reducer: Reducer<UiState> = (state = initialState, action) => {
  if (!isAppAction(action)) return state;

  switch (action.type) {
    // another view starts with its list, not the open artist or genre of the previous one, and without the filter of its names
    // a search that is dropped with the view is another list of tracks, which does not keep the selection
    case 'SET_VIEW':
      return {
        ...state,
        view: action.payload.view,
        librarySearch: '',
        openGroup: undefined,
        // the page of an album is over the pages of the library: another view or tab leaves it
        selectedAlbum: null,
        groupFilter: '',
        selectedTracks: state.librarySearch === '' ? state.selectedTracks : {},
      };
    case 'SET_ONLINE_VIEW':
      return { ...state, onlineView: action.payload.view };
    case 'SET_FAVOURITES_SOURCE':
      return { ...state, favouritesSource: action.payload.source };
    case 'SET_FAVOURITES_ORDER':
      return { ...state, favouritesOrder: action.payload.order };
    case 'SET_SHOW_FADERS':
      return { ...state, showFaders: action.payload.show };
    case 'OUTPUT_DEVICES_LOADED':
      return { ...state, outputDevices: action.payload.devices };
    case 'TOGGLE_TRACK_SELECTION': {
      const { [action.payload.track.path]: removed, ...rest } = state.selectedTracks;
      return { ...state, selectedTracks: removed ? rest : { ...state.selectedTracks, [action.payload.track.path]: action.payload.track } };
    }
    case 'SELECT_TRACKS':
      return { ...state, selectedTracks: byPath(action.payload.tracks) };
    case 'CLEAR_TRACK_SELECTION':
      return { ...state, selectedTracks: {} };
    // the tracks of a folder that leave the library are not there to play any more: they leave the selection and the queue, and the song stops
    case 'REMOVE_FOLDER': {
      const kept = ({ path }: Track) => !isInside(path, action.payload.path);
      const stops = state.currentSong !== null && !kept(state.currentSong);
      return {
        ...state,
        selectedTracks: byPath(Object.values(state.selectedTracks).filter(kept)),
        nowPlaying: state.nowPlaying.filter(kept),
        played: state.played.filter(kept),
        playNext: state.playNext.filter((path) => !isInside(path, action.payload.path)),
        ...(stops && { currentSong: null, currentTime: 0, isPlaying: false, streamTitle: null, streamArt: null, streamSampleRate: null, streamError: null }),
      };
    }
    case 'SET_TRACK_SORT':
      return { ...state, trackSort: action.payload.sort, selectedTracks: {} };
    case 'SET_ALBUM_SORT':
      return { ...state, albumSort: action.payload.sort };
    case 'SET_COVER_SIZE':
      return { ...state, coverSize: restoreCoverSize(action.payload.size) };
    case 'SET_LIBRARY_SEARCH':
      return { ...state, librarySearch: action.payload.search, selectedTracks: state.librarySearch === action.payload.search ? state.selectedTracks : {} };
    case 'SET_ARTIST_PHOTOS':
      return { ...state, artistPhotos: action.payload.enabled };
    case 'SET_WATCH_FOLDERS':
      return { ...state, watchFolders: action.payload.enabled };
    case 'SET_MEASURE_LOUDNESS':
      return { ...state, measureLoudness: action.payload.enabled };
    case 'SET_POWER_SAVING':
      return { ...state, powerSaving: action.payload.mode };
    case 'POWER_SAVING':
      return { ...state, savingPower: action.payload.saving };
    case 'SOFTWARE_RENDERING':
      return { ...state, softwareRendering: action.payload.software };
    case 'BACKGROUND_TASKS':
      return { ...state, backgroundTasks: action.payload.tasks };
    case 'SET_NOTIFY_LIBRARY_CHANGES':
      return { ...state, notifyLibraryChanges: action.payload.enabled };
    case 'LOUDNESS_STATUS':
      return { ...state, loudnessStatus: action.payload };
    case 'LOUDNESS_FAILED':
      return { ...state, loudnessFailed: action.payload.tracks };
    case 'CLEAR_MEASURED_LOUDNESS':
      return {
        ...state,
        loudnessFailed: undefined,
        loudnessStatus: state.loudnessStatus ? { ...state.loudnessStatus, measured: 0, failed: 0 } : undefined,
      };
    case 'SET_GROUP_SORT':
      return { ...state, groupSort: action.payload.sort };
    case 'SET_GROUP_FILTER':
      return { ...state, groupFilter: action.payload.filter };
    case 'OPEN_GROUP':
      return { ...state, openGroup: action.payload.group, artistPhotoFailure: undefined, artistPhotoCandidates: undefined };
    case 'CLOSE_GROUP':
      return { ...state, openGroup: undefined, artistPhotoFailure: undefined, artistPhotoCandidates: undefined };
    case 'CHANGE_ARTIST_PHOTO':
    case 'SEARCH_ARTIST_PHOTOS':
      return { ...state, artistPhotoFailure: undefined, artistPhotoCandidates: undefined };
    case 'ARTIST_PHOTO_CANDIDATES':
      return { ...state, artistPhotoCandidates: action.payload };
    case 'ARTIST_PHOTOS_READY':
      return { ...state, artistPhotoRevision: state.artistPhotoRevision + 1 };
    case 'ARTIST_PHOTO_FAILED':
      return { ...state, artistPhotoFailure: action.payload.reason };
    case 'SET_LIBRARY_FOLDERS':
      return { ...state, libraryFolders: parseFolders(action.payload.folders), selectedTracks: {} };
    // a folder that is not in the library any more is dropped from the selection
    case 'STORE_FOLDERS': {
      const libraryFolders = knownFolders(
        state.libraryFolders,
        action.payload.folders.map(({ path }) => path)
      );
      return libraryFolders.length === state.libraryFolders.length ? state : { ...state, libraryFolders, selectedTracks: {} };
    }
    // the page of a search is not part of what is saved
    case 'SEARCH_RADIO':
      return { ...state, radioQuery: parseRadioQuery(action.payload.query) };
    // not saved: the Archive is asked again in the next session
    case 'ARCHIVE_ITEM_GONE':
      return state.goneItems.includes(action.payload.identifier) ? state : { ...state, goneItems: [...state.goneItems, action.payload.identifier] };
    case 'ARCHIVE_ITEM_THERE':
      return state.goneItems.includes(action.payload.identifier)
        ? { ...state, goneItems: state.goneItems.filter((identifier) => identifier !== action.payload.identifier) }
        : state;
    // an empty list, as an item without a file that is played has, leaves the queue
    case 'PLAY_TRACKS':
      return action.payload.tracks.length
        ? {
            ...state,
            // a track once, as the place in the queue is found by its path: a second copy would send Next to what follows the first
            nowPlaying: action.payload.tracks.filter(({ path }, index, all) => all.findIndex((other) => other.path === path) === index),
            played: [],
            playNext: [],
            awaitedAlbum: undefined,
            removedAt: undefined,
          }
        : state;
    case 'PLAY_SOURCE_ALBUM':
      return { ...state, awaitedAlbum: action.payload.album.path };
    // another choice of what is played makes the answer for the awaited album too late
    case 'FORCE_PLAY_TRACK':
    case 'SOURCE_ALBUM_PLAY_ANSWERED':
      return { ...state, awaitedAlbum: undefined };
    // nothing is left to play, so the song stops with the queue
    case 'CLEAR_QUEUE':
      return {
        ...state,
        nowPlaying: [],
        played: [],
        playNext: [],
        currentSong: null,
        currentTime: 0,
        isPlaying: false,
        streamTitle: null,
        streamArt: null,
        streamSampleRate: null,
        streamError: null,
        awaitedAlbum: undefined,
      };
    // the tracks go right after the song that plays and after the ones that were put next before, in the order they come, and
    // a track that is in the queue already moves there; the song that plays is not moved
    case 'PLAY_NEXT': {
      // the handler that starts the first track runs before this, so the song that plays can be one that is not in the queue yet
      const playing = state.nowPlaying.some(({ path }) => path === state.currentSong?.path) ? state.currentSong?.path : undefined;
      const tracks = action.payload.tracks.filter(({ path }, index, all) => path !== playing && all.findIndex((other) => other.path === path) === index);

      const moved = new Set(tracks.map(({ path }) => path));
      const rest = state.nowPlaying.filter(({ path }) => !moved.has(path));
      const waiting = new Set(state.playNext);
      const current = rest.findIndex(({ path }) => path === state.currentSong?.path);
      const following = rest.slice(current + 1);
      const queued = following.findIndex(({ path }) => !waiting.has(path));
      const at = current + 1 + (queued === -1 ? following.length : queued);

      return tracks.length
        ? {
            ...state,
            nowPlaying: [...rest.slice(0, at), ...tracks, ...rest.slice(at)],
            playNext: [
              ...state.playNext.filter((path) => !moved.has(path)),
              ...tracks.map(({ path }) => path).filter((path) => path !== state.currentSong?.path),
            ],
          }
        : state;
    }
    // a track that is in the queue already is not added a second time, the queue finds the song that plays by its path
    case 'ADD_TO_QUEUE': {
      const queued = new Set(state.nowPlaying.map(({ path }) => path));
      const added = action.payload.tracks.filter(({ path }, index, all) => !queued.has(path) && all.findIndex((other) => other.path === path) === index);
      return added.length ? { ...state, nowPlaying: [...state.nowPlaying, ...added] } : state;
    }
    case 'MOVE_QUEUE_TRACK': {
      const { from, to } = action.payload;
      const track = state.nowPlaying[from];
      return from === to || !track || to < 0 || to >= state.nowPlaying.length
        ? state
        : { ...state, nowPlaying: state.nowPlaying.toSpliced(from, 1).toSpliced(to, 0, track) };
    }
    case 'REMOVE_FROM_QUEUE':
      return state.nowPlaying[action.payload.index]
        ? {
            ...state,
            nowPlaying: state.nowPlaying.filter((_, index) => index !== action.payload.index),
            playNext: state.playNext.filter((path) => path !== state.nowPlaying[action.payload.index]?.path),
            removedAt: removedPlace(state, action.payload.index),
          }
        : state;
    case 'PLAY_TRACK':
      // the position of the previous song would seek the new one to its end
      return {
        ...state,
        currentSong: action.payload.track || null,
        removedAt: undefined,
        currentTime: 0,
        isPlaying: true,
        streamTitle: null,
        streamArt: null,
        streamSampleRate: null,
        streamError: null,
        playNext: state.playNext.filter((path) => path !== action.payload.track?.path),
      };
    case 'SET_VOLUME':
      return { ...state, volume: toNumber(action.payload.volume) };
    case 'SET_CURRENT_TIME': {
      const currentTime = toNumber(action.payload.currentTime);
      return currentTime === state.currentTime ? state : { ...state, currentTime };
    }
    case 'SELECT_ALBUM':
      return {
        ...state,
        selectedAlbum: action.payload.album || null,
        selectedAlbumFailed: action.payload.failed,
        selectedAlbumLoading: action.payload.loading,
        albumCoverFailure: undefined,
        albumCoverCandidates: undefined,
      };
    // an answer that comes after the album was closed or another was opened is dropped
    case 'SOURCE_ALBUM_ANSWERED':
      return state.selectedAlbum?.path === action.payload.album.path
        ? { ...state, selectedAlbum: action.payload.album, selectedAlbumFailed: action.payload.failed, selectedAlbumLoading: false }
        : state;
    case 'CHANGE_ALBUM_COVER':
    case 'SEARCH_ALBUM_COVERS':
      return { ...state, albumCoverFailure: undefined, albumCoverCandidates: undefined };
    case 'ALBUM_COVER_CANDIDATES':
      return { ...state, albumCoverCandidates: action.payload };
    case 'ALBUM_COVER_FAILED':
      return { ...state, albumCoverFailure: action.payload.reason };
    case 'ALBUM_COVER_CHANGED': {
      const { path, title, cover } = action.payload;
      const { selectedAlbum } = state;
      // the album that is open shows the new cover, with its tracks (the queue keeps what it has)
      return selectedAlbum?.path === path && selectedAlbum.title === title
        ? { ...state, selectedAlbum: { ...selectedAlbum, cover, tracks: selectedAlbum.tracks.map((track) => ({ ...track, picture: cover })) } }
        : state;
    }
    case 'SET_GAIN': {
      const { value, index } = action.payload;
      return { ...state, equalizer: state.equalizer.map((gain, band) => (band === index ? clampGain(toNumber(value)) : gain)) };
    }
    case 'SET_GAINS':
      return { ...state, equalizer: restoreGains(action.payload.gains) };
    case 'RADIO_STREAM_TITLE': {
      const { uuid, title } = action.payload;
      const isCurrent = state.currentSong && radioUuidOf(state.currentSong.path) === uuid;
      // the art stays until the art of the new song arrives (or the answer that there is none), so the cover is never empty in between
      return isCurrent && title !== state.streamTitle ? { ...state, streamTitle: title, streamError: null } : state;
    }
    case 'RADIO_STREAM_RATE': {
      const { uuid, sampleRate } = action.payload;
      const isCurrent = state.currentSong && radioUuidOf(state.currentSong.path) === uuid;
      return isCurrent && (sampleRate !== state.streamSampleRate || state.streamError) ? { ...state, streamSampleRate: sampleRate, streamError: null } : state;
    }
    case 'RADIO_STREAM_FAILED': {
      const { uuid, error } = action.payload;
      return state.currentSong && radioUuidOf(state.currentSong.path) === uuid ? { ...state, streamError: error } : state;
    }
    case 'RADIO_STREAM_ART': {
      const { uuid, title, art } = action.payload;
      // the art of a song the station has moved on from is dropped, and no art found shows the logo of the station
      return state.currentSong && radioUuidOf(state.currentSong.path) === uuid && title === state.streamTitle ? { ...state, streamArt: art ?? null } : state;
    }
    // a new object with every message, so the same track can be reported again
    case 'TRACK_CUT_SHORT':
      return { ...state, cutShort: action.payload };
    case 'SCANNING_FOLDER':
      return { ...state, scanningFolder: action.payload.folder };
    case 'SCANNING_FILE':
      return { ...state, progress: action.payload.progress, totalCount: action.payload.totalCount };
    case 'RESCAN_COMPLETE':
      return { ...state, scanningFolder: null };
    case 'TRACKS_ADDED_TO_LIBRARY':
      // the added folders are shown as soon as they are scanned, instead of the folder list they were added from
      return { ...state, scanningFolder: null, view: state.view === 'folders' ? 'albums' : state.view };
    case 'MAXIMIZED_APP':
      return { ...state, maximized: action.payload.maximized };
    case 'SET_TAB':
      return { ...state, tab: action.payload.tab, selectedAlbum: null };
    case 'OPEN_GROUP_OVERVIEW':
      return { ...setGroupOpen(state, action.payload.group, true), tab: 'overview', overviewGroup: action.payload.group, selectedAlbum: null };
    case 'SET_NAVIGATION_GROUP':
      return setGroupOpen(state, action.payload.group, action.payload.open);
    case 'PLAYLIST_IMPORT_REPORTED':
      return { ...state, playlistImport: action.payload.reports };
    case 'DISMISS_PLAYLIST_IMPORT':
      return { ...state, playlistImport: undefined };
    case 'OPEN_PLAYLIST':
      return { ...state, tab: 'playlist', playlistId: action.payload.id };
    // the tab of a playlist that is gone shows nothing
    case 'DELETE_PLAYLIST':
      return state.playlistId === action.payload.id ? { ...state, playlistId: null, tab: state.tab === 'playlist' ? 'home' : state.tab } : state;
    case 'LAUNCHER_STATE':
      return { ...state, launcher: action.payload };
    case 'REMOTE_HOST_STATE':
      return { ...state, remoteHost: action.payload };
    case 'REMOTE_LISTENER_STATE':
      return { ...state, remoteListener: action.payload };
    case 'REMOTE_NEARBY':
      return { ...state, remoteNearby: action.payload };
    case 'SET_LANGUAGE':
      return { ...state, language: action.payload.language };
    case 'SET_NORMALIZATION':
      return { ...state, normalization: action.payload.mode };
    case 'SET_OUTPUT_DEVICE':
      return { ...state, outputDevice: action.payload.device };
    case 'SET_THEME_MODE':
      return { ...state, theme: { ...state.theme, mode: action.payload.mode } };
    case 'SET_ACCENT':
      return { ...state, theme: { ...state.theme, accent: parseAccent(action.payload.accent) } };
    case 'SET_PLAYING':
      return { ...state, isPlaying: action.payload.isPlaying };
    case 'SET_UP_NEXT':
      return { ...state, upNext: action.payload.track };
    case 'TOGGLE_REPEAT':
      return { ...state, repeat: !state.repeat };
    case 'TOGGLE_SHUFFLE':
      return { ...state, shuffle: !state.shuffle };
    // the other player holds nothing yet, so the switch pauses
    case 'TOGGLE_NATIVE_ENGINE':
      // each player lists the devices with ids of its own
      return { ...state, nativeEngine: !state.nativeEngine, isPlaying: false, outputDevices: [] };
    case 'TOGGLE_BIT_PERFECT':
      // turning it on sends the track out at full level, so it waits for play
      return { ...state, bitPerfect: !state.bitPerfect, isPlaying: false };
    case 'TOGGLE_REDUCE_MOTION':
      return { ...state, reduceMotion: !state.reduceMotion };
    case 'TOGGLE_DESKTOP_BLUR':
      return { ...state, desktopBlur: !state.desktopBlur };
    case 'CLEAR_PLAYED':
      return { ...state, played: [] };
    // the last track that can be played goes, with the ones that are gone after it
    case 'POP_PLAYED':
      return {
        ...state,
        played: state.played.slice(
          0,
          state.played.findLastIndex(({ path }) => !isGone(state.goneItems, path))
        ),
      };
    case 'ADD_PLAYED':
      return { ...state, played: action.payload.track ? [...state.played, action.payload.track] : state.played };
    case 'RESTORE_SETTINGS': {
      const { settings } = action.payload;
      return {
        ...state,
        ...settings,
        // a value of the wrong type is already left out of the settings (client/redux/persisted-settings.ts)
        // a tab saved by an earlier version does not decide where the app opens
        tab: state.tab,
        ...(settings.onlineView && { onlineView: restoreOnlineView() }),
        ...(settings.equalizer && { equalizer: restoreGains(settings.equalizer) }),
        ...('outputDevice' in settings && { outputDevice: restoreOutputDevice(settings.outputDevice) }),
        ...(settings.theme && { theme: restoreTheme(settings.theme) }),
        ...('coverSize' in settings && { coverSize: restoreCoverSize(settings.coverSize) }),
        // only a saved off turns the photos off
        ...('artistPhotos' in settings && { artistPhotos: settings.artistPhotos !== false }),
        // only a saved off turns the watching off
        ...('watchFolders' in settings && { watchFolders: settings.watchFolders !== false }),
        // only a saved off turns the measurement off
        ...('measureLoudness' in settings && { measureLoudness: settings.measureLoudness !== false }),
        // only a saved off turns the notifications off
        ...('notifyLibraryChanges' in settings && { notifyLibraryChanges: settings.notifyLibraryChanges !== false }),
        ...('libraryFolders' in settings && { libraryFolders: parseFolders(settings.libraryFolders) }),
      };
    }
    default:
      return state;
  }
};

export default reducer;
