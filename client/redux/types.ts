import type { Album, AlbumSummary, Folder, GroupSummary, Track } from '@shared/types/library';
import type { ControlCommand } from '@shared/schemas/remote-control';
import type { Favourite, FavouriteKey, HistoryItem, NewFavourite } from '@shared/types/favourites';
import type { RadioOption, RadioOptionKind, RadioQuery, RadioStation, RadioTag } from '@shared/types/radio';
import type { FailedLoudnessTrack, LoudnessProgress } from '@shared/types/loudness';
import type { AlbumCoverCandidates, AlbumCoverChange, AlbumCoverChanged, AlbumCoverFailure } from '@shared/types/album-cover';
import type { ArtistPhotoCandidates, ArtistPhotoChange, ArtistPhotoFailure } from '@shared/types/artist-photo';
import type { BackgroundTask } from '@shared/schemas/background-tasks';
import type { Playlist, PlaylistImportReport } from '@shared/types/playlists';
import type { ThemeMode } from '@shared/types/theme';
import type { NormalizationMode } from '../audio/loudness';
import type { OutputDevice } from '../audio/output-device';
import type { AlbumSort, GroupKind, GroupSort, TrackSort } from '@shared/types/library-query';
import type { UpdateState } from '@shared/types/update';
import type { RemoteHostState } from '@shared/schemas/remote-host';
import type { RemoteListenerState } from '@shared/schemas/remote-listener';
import type { NearbyHost } from '@shared/schemas/remote-nearby';
import type { Control } from '@shared/constants/remote-controls';
import type { PowerSavingMode } from '@shared/schemas/settings';
import type { DiscoveredServer, PlexAccount, SourceBrowse, SourceBrowseResult, SourceServerInfo } from '@shared/schemas/sources';
import type { PersistedSettings } from './persisted-settings';
import type { FavouritesOrder, FavouritesSource, LibraryView, NavigationGroup, OnlineGroup, OnlineView, OpenGroup, Tab } from '../domain/navigation';

export type { PersistedSettings };

/** The lists of the library that are fetched a page at a time: the tracks, the albums, the artists, album artists or genres, and the albums of the open one of those */
export type PageKind = 'tracks' | 'albums' | 'groupAlbums' | GroupKind;

export interface PlaylistItem {
  file: string;
  title?: string;
}

export interface UiState extends PersistedSettings {
  /** The text the albums and the tracks are searched for, it is not saved and starts empty with every view */
  librarySearch: string;
  /** Why the last photo picked for an artist could not be used, undefined when it could or nothing was picked; not saved */
  artistPhotoFailure: ArtistPhotoFailure | undefined;
  /** What the last search of a photo found, undefined until it answers or when nothing was searched; not saved */
  artistPhotoCandidates: ArtistPhotoCandidates | undefined;
  /** The album page that is open could not load its tracks; not saved */
  selectedAlbumFailed?: boolean;
  /** The album page that is open waits for its tracks; not saved */
  selectedAlbumLoading?: boolean;
  /** The place in the queue of the song that was removed while it plays, so Next and Previous go on from there; not saved */
  removedAt?: number;
  /** The path of the album of a server that is to be played once its tracks arrive; not saved */
  awaitedAlbum?: string;
  /** Why the last cover picked for an album could not be used, undefined when it could or nothing was picked; not saved */
  albumCoverFailure: AlbumCoverFailure | undefined;
  /** What the last search of a cover found, undefined until it answers or when nothing was searched; not saved */
  albumCoverCandidates: AlbumCoverCandidates | undefined;
  /** What the last import of playlist files did, undefined until one is done and again once it is closed; not saved */
  playlistImport: PlaylistImportReport[] | undefined;
  /** Counts the changes of the photos, so what shows one fetches it again; not saved */
  artistPhotoRevision: number;
  /** The artist, album artist or genre that is open, and the text the artists, album artists and genres are filtered by; neither is saved */
  openGroup: OpenGroup | undefined;
  groupFilter: string;
  /** Whether the main process lowers the background work (on battery, or as the setting says), as it tells; not saved */
  savingPower: boolean;
  /** Nothing is drawn by a GPU (the main process tells after the window has loaded): the motion and the translucency stop */
  softwareRendering: boolean;
  /** How far the measurement of the loudness of the library is, undefined until the main process tells; not saved */
  loudnessStatus: LoudnessProgress | undefined;
  /** The tracks that could not be measured, undefined until the list is asked for; not saved */
  loudnessFailed: FailedLoudnessTrack[] | undefined;
  /** What the background queue of the main process runs and what waits */
  backgroundTasks: BackgroundTask[];
  notifyLibraryChanges: boolean;
  /** The app opens on the home screen, the tab is not saved */
  tab: Tab;
  /** What the sidebar shows open: every group starts folded and this is not saved */
  libraryOpen: boolean;
  onlineOpen: boolean;
  playlistsOpen: boolean;
  closedSources: OnlineGroup[];
  /** The group of the sidebar whose welcome page the overview tab shows, not saved */
  overviewGroup: NavigationGroup;
  /** The side and the order of the favourites, and whether the equalizer shows its faders; they are kept while the app is open and not saved */
  favouritesSource: FavouritesSource | undefined;
  favouritesOrder: FavouritesOrder;
  showFaders: boolean;
  /** The tracks selected in the track list by their path; a change of the sort, the folders or the search is another list and clears it, not saved */
  selectedTracks: Record<string, Track>;
  /** The outputs that are there, kept up to date as they are plugged and unplugged; not saved */
  outputDevices: OutputDevice[];
  /** Whether the native engine plays in place of Web Audio, which is experimental. See docs/app/native-engine.md */
  nativeEngine: boolean;
  /** The native engine plays without equalizer, normalization gain and software volume */
  bitPerfect: boolean;
  /** The playlist the playlist tab shows */
  playlistId: number | null;
  scanningFolder: string | null;
  progress: number;
  totalCount: number;
  isPlaying: boolean;
  /** The track that plays after the current one, chosen early so the player can load it before the current one ends; it follows the queue, not saved */
  upNext: Track | null;
  /** The paths of the tracks that were put next and did not play yet, so the next one goes after them; not saved */
  playNext: string[];
  /** The items of the Internet Archive that it no longer has, as far as it was asked; not saved */
  goneItems: string[];
  /** The track the current radio station is playing, as the stream announces it */
  streamTitle: string | null;
  /** The key of the art the main process found for the stream title, null while it is looked up or when there is none */
  streamArt: string | null;
  /** The sample rate of the audio of the current radio station, found in its stream; null until it is */
  streamSampleRate: number | null;
  /** Why the current radio station did not start, as the main process found it; null while it plays */
  streamError: string | null;
  cutShort?: { path: string };
  /** Whether the app can add itself to the application menu (from an AppImage on Linux), and whether it did, and whether the user was asked */
  launcher: { available: boolean; enabled: boolean; offered: boolean; external: boolean };
  /** What the host mode of the app reports (settings, who waits for an answer, the approved devices); undefined until the main process answers */
  remoteHost: RemoteHostState | undefined;
  /** What the listener side reports: undefined until the main process answers */
  remoteListener: RemoteListenerState | undefined;
  /** The Tunelles that announce themselves on the network, while the listener tile asks for them */
  remoteNearby: NearbyHost[];
}

type EmptyPayload = Record<string, never>;

type EmptyAction<T extends string> = { type: T; payload?: EmptyPayload };
type PayloadAction<T extends string, P> = { type: T; payload: P };

export type AppAction =
  | { type: 'APP_INIT' }
  | EmptyAction<'APP_LOADED'>
  | EmptyAction<'CLOSE_APP'>
  | EmptyAction<'MINIMIZE_APP'>
  | EmptyAction<'MAXIMIZE_APP'>
  | EmptyAction<'SAVE_SETTINGS'>
  | EmptyAction<'RESCAN_LIBRARY'>
  | EmptyAction<'RESCAN_COMPLETE'>
  | EmptyAction<'TRACKS_ADDED_TO_LIBRARY'>
  | EmptyAction<'LIBRARY_UPDATED'>
  | EmptyAction<'TRACK_ENDED'>
  | EmptyAction<'NEXT_SONG'>
  | EmptyAction<'PREVIOUS_SONG'>
  | EmptyAction<'TOGGLE_REPEAT'>
  | EmptyAction<'TOGGLE_SHUFFLE'>
  | EmptyAction<'TOGGLE_DESKTOP_BLUR'>
  | EmptyAction<'TOGGLE_REDUCE_MOTION'>
  | EmptyAction<'TOGGLE_NATIVE_ENGINE'>
  | EmptyAction<'TOGGLE_BIT_PERFECT'>
  | EmptyAction<'CLEAR_PLAYED'>
  | EmptyAction<'POP_PLAYED'>
  | EmptyAction<'LOAD_RADIO_TAGS'>
  | EmptyAction<'LOAD_RADIO_OPTIONS'>
  | EmptyAction<'LOAD_FAVOURITES'>
  | EmptyAction<'LOAD_HISTORY'>
  | EmptyAction<'LOAD_PLAYLISTS'>
  | EmptyAction<'CLEAR_HISTORY'>
  | EmptyAction<'CLICK_NOTIFICATION'>
  | EmptyAction<'CHECK_FOR_UPDATES'>
  | EmptyAction<'CONFIRM_METERED_UPDATE'>
  | EmptyAction<'CANCEL_METERED_UPDATE'>
  | PayloadAction<'SET_ALLOW_METERED_UPDATES', { enabled: boolean }>
  | EmptyAction<'INSTALL_UPDATE'>
  | EmptyAction<'OPEN_RELEASES'>
  | EmptyAction<'OPEN_FFMPEG_NOTICE'>
  | EmptyAction<'OPEN_SPONSOR_PAGE'>
  | PayloadAction<'SET_AUTOMATIC_UPDATES', { enabled: boolean }>
  | PayloadAction<'UPDATE_STATE', UpdateState>
  | EmptyAction<'LOAD_SOURCE_SERVERS'>
  | PayloadAction<'SOURCE_SERVERS_LOADED', { servers: SourceServerInfo[] }>
  | PayloadAction<'SAVE_SOURCE_SERVER', { server: Record<string, unknown> }>
  | PayloadAction<'REMOVE_SOURCE_SERVER', { id: string }>
  | PayloadAction<'SOURCE_SERVER_FAILED', { id?: string; error: string; code?: number }>
  | PayloadAction<'READ_SOURCE_CERTIFICATE', { url: string }>
  | PayloadAction<'SOURCE_CERTIFICATE_READ', { url: string; certificate: string; code: string }>
  | EmptyAction<'CLEAR_SOURCE_CERTIFICATE'>
  | EmptyAction<'DISCOVER_SOURCE_SERVERS'>
  | PayloadAction<'SOURCE_SERVERS_DISCOVERED', { servers: DiscoveredServer[]; error?: string }>
  | EmptyAction<'SIGN_IN_PLEX'>
  | EmptyAction<'CANCEL_PLEX_SIGN_IN'>
  | PayloadAction<'PLEX_ACCOUNT', PlexAccount>
  | PayloadAction<'ADD_PLEX_SERVER', { id: string }>
  | PayloadAction<'BROWSE_SOURCE', { request: SourceBrowse }>
  | PayloadAction<'KEEP_SOURCE_PAGES', { request: SourceBrowse; pages: number[] }>
  | PayloadAction<'OPEN_ARCHIVE_PAGE', { identifier: string }>
  | PayloadAction<'SOURCE_BROWSED', { request: SourceBrowse; result?: SourceBrowseResult; error?: string }>
  | PayloadAction<'SEARCH_RADIO', { query: RadioQuery }>
  | PayloadAction<'RADIO_STATIONS', { query: RadioQuery; stations: RadioStation[]; hasMore?: boolean; error?: string }>
  | PayloadAction<'RADIO_TAGS_LOADED', { tags: RadioTag[] }>
  | PayloadAction<'RADIO_OPTIONS_LOADED', { kind: RadioOptionKind; options: RadioOption[] }>
  | PayloadAction<'FAVOURITES_LOADED', { favourites: Favourite[] }>
  | PayloadAction<'HISTORY_LOADED', { history: HistoryItem[] }>
  | PayloadAction<'PLAYLISTS_LOADED', { playlists: Playlist[] }>
  | EmptyAction<'IMPORT_PLAYLISTS'>
  | PayloadAction<'PLAYLIST_IMPORT_REPORTED', { reports: PlaylistImportReport[] }>
  | EmptyAction<'DISMISS_PLAYLIST_IMPORT'>
  | PayloadAction<'OPEN_PLAYLIST', { id: number }>
  | PayloadAction<'CREATE_PLAYLIST', { name: string; tracks?: Track[] }>
  | PayloadAction<'RENAME_PLAYLIST', { id: number; name: string }>
  | PayloadAction<'DELETE_PLAYLIST', { id: number; deleteFile?: boolean }>
  | PayloadAction<'EXPORT_PLAYLIST', { id: number }>
  | PayloadAction<'SYNC_PLAYLIST_FILE', { id: number; sync: boolean }>
  | PayloadAction<'SET_PLAYLIST_ENCODING', { id: number; encoding?: string }>
  | PayloadAction<'UNDO_PLAYLIST_IMPORT', { id: number }>
  | PayloadAction<'MOVE_PLAYLIST', { id: number; toIndex: number }>
  | PayloadAction<'ADD_TO_PLAYLIST', { id: number; tracks: Track[] }>
  | PayloadAction<'REMOVE_FROM_PLAYLIST', { id: number; entryId: number }>
  | PayloadAction<'MOVE_PLAYLIST_ENTRY', { id: number; entryId: number; toIndex: number }>
  | PayloadAction<'ADD_FAVOURITE', { favourite: NewFavourite }>
  | PayloadAction<'REMOVE_FAVOURITE', { key: FavouriteKey }>
  | PayloadAction<'PLAY_RADIO_STATION', { station: RadioStation }>
  | PayloadAction<'RADIO_STREAM_TITLE', { uuid: string; title: string }>
  | PayloadAction<'RADIO_STREAM_RATE', { uuid: string; sampleRate: number }>
  | PayloadAction<'RADIO_STREAM_FAILED', { uuid: string; error: string }>
  | PayloadAction<'TRACK_CUT_SHORT', { path: string }>
  /** Asks which of these tracks and albums are gone from their source; only the items of the Internet Archive are asked about */
  | PayloadAction<'CHECK_SOURCE_ITEMS', { paths: string[] }>
  | PayloadAction<'ARCHIVE_ITEM_GONE', { identifier: string }>
  | PayloadAction<'ARCHIVE_ITEM_THERE', { identifier: string }>
  | PayloadAction<'RADIO_STREAM_ART', { uuid: string; title: string; art?: string }>
  | PayloadAction<'FOLDERS_ADDED_TO_LIBRARY', { folders: Folder[] }>
  | PayloadAction<'STORE_FOLDERS', { folders: Folder[] }>
  | PayloadAction<'OFFLINE_FOLDERS', { folders: string[] }>
  | PayloadAction<'MISSING_DECODERS', { codecs: Record<string, string[]> }>
  | EmptyAction<'PICK_FOLDERS'>
  | EmptyAction<'INVALIDATE_LIBRARY'>
  | PayloadAction<'LOAD_LIBRARY_PAGE', { kind: PageKind; page: number }>
  | PayloadAction<'STORE_TRACK_PAGE', { page: number; items: Track[]; total: number }>
  | PayloadAction<'RESET_LIBRARY', { kind: PageKind }>
  | PayloadAction<'STORE_GROUP_PAGE', { kind: GroupKind; page: number; items: GroupSummary[]; total: number }>
  | PayloadAction<'STORE_GROUP_ALBUM_PAGE', { page: number; items: AlbumSummary[]; total: number }>
  | PayloadAction<'SET_ARTIST_PHOTOS', { enabled: boolean }>
  | PayloadAction<'CHANGE_ARTIST_PHOTO', ArtistPhotoChange>
  | PayloadAction<'CHANGE_ALBUM_COVER', AlbumCoverChange>
  | PayloadAction<'SEARCH_ALBUM_COVERS', { query: string }>
  | PayloadAction<'ALBUM_COVER_CANDIDATES', AlbumCoverCandidates>
  | PayloadAction<'ALBUM_COVER_CHANGED', AlbumCoverChanged>
  | PayloadAction<'ALBUM_COVER_FAILED', { reason: AlbumCoverFailure }>
  | PayloadAction<'SEARCH_ARTIST_PHOTOS', { query: string }>
  | PayloadAction<'ARTIST_PHOTO_CANDIDATES', ArtistPhotoCandidates>
  | PayloadAction<'ARTIST_PHOTO_FAILED', { reason: ArtistPhotoFailure }>
  | PayloadAction<'SET_WATCH_FOLDERS', { enabled: boolean }>
  | PayloadAction<'SET_MEASURE_LOUDNESS', { enabled: boolean }>
  | PayloadAction<'SET_POWER_SAVING', { mode: PowerSavingMode }>
  | PayloadAction<'POWER_SAVING', { saving: boolean }>
  | PayloadAction<'SOFTWARE_RENDERING', { software: boolean }>
  | EmptyAction<'LOAD_LOUDNESS_STATUS'>
  | EmptyAction<'LOAD_LOUDNESS_FAILED'>
  | PayloadAction<'LOUDNESS_FAILED', { tracks: FailedLoudnessTrack[] }>
  | PayloadAction<'BACKGROUND_TASKS', { tasks: BackgroundTask[] }>
  | PayloadAction<'SET_NOTIFY_LIBRARY_CHANGES', { enabled: boolean }>
  | PayloadAction<'LOUDNESS_STATUS', LoudnessProgress>
  | EmptyAction<'CLEAR_MEASURED_LOUDNESS'>
  | EmptyAction<'ARTIST_PHOTOS_READY'>
  | PayloadAction<'SET_GROUP_SORT', { sort: GroupSort | undefined }>
  | PayloadAction<'SET_GROUP_FILTER', { filter: string }>
  | PayloadAction<'OPEN_GROUP', { group: OpenGroup }>
  | EmptyAction<'CLOSE_GROUP'>
  | PayloadAction<'SET_FAVOURITES_SOURCE', { source: FavouritesSource }>
  | PayloadAction<'SET_FAVOURITES_ORDER', { order: FavouritesOrder }>
  | PayloadAction<'SET_SHOW_FADERS', { show: boolean }>
  | PayloadAction<'TOGGLE_TRACK_SELECTION', { track: Track }>
  | PayloadAction<'SELECT_TRACKS', { tracks: Track[] }>
  | EmptyAction<'CLEAR_TRACK_SELECTION'>
  | PayloadAction<'OUTPUT_DEVICES_LOADED', { devices: OutputDevice[] }>
  | PayloadAction<'SET_TRACK_SORT', { sort: TrackSort | undefined }>
  | PayloadAction<'SET_ALBUM_SORT', { sort: AlbumSort | undefined }>
  | PayloadAction<'SET_COVER_SIZE', { size: number }>
  | PayloadAction<'SET_LIBRARY_FOLDERS', { folders: string[] }>
  | PayloadAction<'SET_LIBRARY_SEARCH', { search: string }>
  | PayloadAction<'STORE_ALBUM_PAGE', { page: number; items: AlbumSummary[]; total: number }>
  | PayloadAction<'FILES_ADDED', { fileList: FileList }>
  | PayloadAction<'REMOVE_FOLDER', { path: string }>
  | EmptyAction<'FOLDER_REMOVED_FROM_LIBRARY'>
  | PayloadAction<'CLICKED_URL', { playlist: PlaylistItem[]; url: string }>
  | PayloadAction<'RESTORE_SETTINGS', { settings: Partial<PersistedSettings> }>
  | PayloadAction<'SCANNING_FOLDER', { folder: string }>
  | PayloadAction<'SCANNING_FILE', { fileName: string; progress: number; totalCount: number }>
  | PayloadAction<'MAXIMIZED_APP', { maximized: boolean }>
  | PayloadAction<'SET_PLAYING', { isPlaying: boolean }>
  | PayloadAction<'KEEP_POSITION', { currentTime: number }>
  | PayloadAction<'SET_UP_NEXT', { track: Track | null }>
  | PayloadAction<'LAUNCHER_STATE', { available: boolean; enabled: boolean; offered: boolean; external: boolean }>
  | PayloadAction<'SET_LAUNCHER', { enabled: boolean }>
  | PayloadAction<'REMOTE_HOST_STATE', RemoteHostState>
  | PayloadAction<'SET_REMOTE_HOST', { enabled?: boolean; name?: string; loopbackOnly?: boolean; port?: number; maxListeners?: number }>
  | PayloadAction<'DECIDE_REMOTE_DEVICE', { deviceId: string; action: 'approve' | 'deny' | 'revoke' | 'block' | 'disconnect' }>
  | PayloadAction<'SET_REMOTE_DEVICE_CONTROLS', { deviceId: string; controls: Control[] }>
  | PayloadAction<'REMOTE_LISTENER_STATE', RemoteListenerState>
  | PayloadAction<'CONNECT_REMOTE_HOST', { host: string; port: number }>
  | PayloadAction<'CONFIRM_REMOTE_HOST', { note: string }>
  | PayloadAction<'SEND_REMOTE_CONTROL', ControlCommand>
  | EmptyAction<'LEAVE_REMOTE_HOST'>
  | PayloadAction<'REMOTE_NEARBY', NearbyHost[]>
  | PayloadAction<'BROWSE_REMOTE_NEARBY', { active: boolean }>
  | PayloadAction<'SET_LANGUAGE', { language: string | undefined }>
  | PayloadAction<'SET_THEME_MODE', { mode: ThemeMode }>
  | PayloadAction<'SET_ACCENT', { accent: string | undefined }>
  | PayloadAction<'SET_VIEW', { view: LibraryView }>
  | PayloadAction<'SET_ONLINE_VIEW', { view: OnlineView }>
  | PayloadAction<'SET_TAB', { tab: Tab }>
  | PayloadAction<'OPEN_GROUP_OVERVIEW', { group: NavigationGroup }>
  | PayloadAction<'SET_NAVIGATION_GROUP', { group: NavigationGroup; open: boolean }>
  | PayloadAction<'SET_NORMALIZATION', { mode: NormalizationMode }>
  | PayloadAction<'SET_OUTPUT_DEVICE', { device: OutputDevice | undefined }>
  | PayloadAction<'SET_VOLUME', { volume: number | string }>
  | PayloadAction<'SET_CURRENT_TIME', { currentTime: number | string }>
  | PayloadAction<'SET_GAIN', { value: number | string; index: number }>
  | PayloadAction<'SET_GAINS', { gains: number[] }>
  | PayloadAction<'SELECT_ALBUM', { album: Album | null; failed?: boolean; loading?: boolean }>
  | PayloadAction<'SOURCE_ALBUM_ANSWERED', { album: Album; failed?: boolean }>
  | PayloadAction<'PLAY_TRACKS', { tracks: Track[] }>
  | PayloadAction<'PLAY_SOURCE_ALBUM', { album: AlbumSummary }>
  | { type: 'SOURCE_ALBUM_PLAY_ANSWERED' }
  | EmptyAction<'CLEAR_QUEUE'>
  | PayloadAction<'ADD_TO_QUEUE', { tracks: Track[] }>
  | PayloadAction<'PLAY_NEXT', { tracks: Track[] }>
  | PayloadAction<'MOVE_QUEUE_TRACK', { from: number; to: number }>
  | PayloadAction<'REMOVE_FROM_QUEUE', { index: number }>
  | PayloadAction<'PLAY_TRACK', { track: Track | null }>
  | PayloadAction<'FORCE_PLAY_TRACK', { track: Track }>
  | PayloadAction<'ADD_PLAYED', { track: Track | null }>;

export const isAppAction = (action: unknown): action is AppAction =>
  typeof action === 'object' && action !== null && 'type' in action && typeof action.type === 'string';
