import type { WebContents } from 'electron';
import type { DatabaseSync as Database } from 'node:sqlite';
import { reportOfflineFolders } from '../watch/folder-availability';
import rescanLibrary from './rescan-library';
import { checkLibraryWatching, refreshLibraryWatching } from '../watch/library-watching';

/** Tell the window which library folders are offline, rescan when one of them came back, and watch the folders that can be read */
async function checkFolders(database: Database, sender: WebContents) {
  const { offline, recovered } = await reportOfflineFolders(database, sender);
  await refreshLibraryWatching(offline);
  if (recovered.length > 0) await rescanLibrary(sender);
  await checkLibraryWatching();
}

export default checkFolders;
