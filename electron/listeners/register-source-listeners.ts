import { ipcMain, shell, type IpcMainEvent } from 'electron';
import { z } from 'zod';
import { errorMessage } from '@shared/utils/error-message';
import { archiveItemsSchema, archivePageSchema, sourceBrowseSchema, sourceServerInputSchema, type SourceBrowse } from '@shared/schemas/sources';
import type { ListenerContext } from './listener-context';
import { approvalCode } from '../remote/certificate';
import { readCertificate, SourceError } from '../services/sources/source-request';
import { discoverJellyfin } from '../services/sources/jellyfin-discovery';
import { createGate, Dropped } from '../services/sources/request-gate';
import type { SourceClient, Sources } from '../services/sources/sources';
import { sendIfAlive } from '../utils/send-if-alive';

const certificateRequestSchema = z.object({ url: z.url() });
const keepSchema = z.object({
  request: sourceBrowseSchema,
  pages: z.array(z.number().int().min(0).max(100000)).max(100),
});
const removeSchema = z.object({ id: z.uuid() });

/** A page that scrolls fast asks for many pages at once: few run at a time for a server */
const inTurn = createGate(4);

/** One item is checked at a time, so what the user asks the Archive for meanwhile does not wait behind all of them */
const checkInTurn = createGate(1);

/** The requests that are on their way, the answer of one comes to the page that asked first */
const pending = new Set<string>();

const browseServer = async (client: SourceClient, request: Exclude<SourceBrowse, { what: 'archive' }>) => {
  switch (request.what) {
    case 'artists':
      return client.artists();
    case 'albums':
      return client.albumsOf(request.id);
    case 'search':
      return client.search(request.query);
    case 'library':
      return (
        client.library?.(request.kind, request.sort, request.start, request.size) ?? Promise.reject(new Error('This kind of server has no library to list'))
      );
  }
};

/** What answers a request: the Internet Archive, or the server it names; undefined for a server that is not known */
const browserOf = async (sources: Sources, request: SourceBrowse) => {
  if (request.what === 'archive') return () => sources.archive.search(request.collection, request.query, request.start, request.size);

  const client = await sources.clientOf(request.serverId);
  return client ? () => browseServer(client, request) : undefined;
};

/** The servers of the user: the list, adding one (checked before it is kept), removing one, browsing one and reading the certificate of one for the user to approve. See docs/app/sources.md */
const registerSourceListeners = ({ sources }: ListenerContext) => {
  const sendServers = (event: IpcMainEvent) => sources.list().then((servers) => event.sender.send('SOURCE_SERVERS_LOADED', { servers }));

  ipcMain.on('SOURCE_SERVERS', (event) => {
    sendServers(event).catch((error) => console.warn(`The servers could not be read: ${errorMessage(error)}`));
  });

  ipcMain.on('SOURCE_SERVER_SAVE', (event, payload: unknown) => {
    const input = sourceServerInputSchema.safeParse(payload);
    if (!input.success) return event.sender.send('SOURCE_SERVER_FAILED', { error: 'The server is not valid' });

    const { password, ...server } = input.data;
    sources
      .check(server, password)
      .then(() => sources.save(server, password))
      .then(() => sendServers(event))
      // a code of the server (40 is a wrong user or password) lets the page word it in its language
      .catch((error) =>
        event.sender.send('SOURCE_SERVER_FAILED', { id: server.id, error: errorMessage(error), code: error instanceof SourceError ? error.code : undefined })
      );
  });

  ipcMain.on('SOURCE_SERVER_REMOVE', (event, payload: unknown) => {
    const { id } = removeSchema.catch({ id: '' }).parse(payload);

    sources
      .remove(id)
      .then(() => sendServers(event))
      .catch((error) => console.warn(`The server could not be removed: ${errorMessage(error)}`));
  });

  // the certificate of a server that is not valid, with the code both the page and the user can compare; the page asks to keep it with the server
  ipcMain.on('SOURCE_CERTIFICATE', (event, payload: unknown) => {
    const request = certificateRequestSchema.safeParse(payload);
    if (!request.success) return;

    readCertificate(new URL(request.data.url))
      .then((certificate) => event.sender.send('SOURCE_CERTIFICATE_READ', { url: request.data.url, certificate, code: approvalCode(certificate) }))
      .catch((error) => event.sender.send('SOURCE_SERVER_FAILED', { error: errorMessage(error) }));
  });

  // the Jellyfin servers that answer on the network, for the page to offer; the user still gives the login
  ipcMain.on('SOURCE_DISCOVER', (event) => {
    discoverJellyfin()
      .then((servers) => event.sender.send('SOURCE_DISCOVERED', { servers }))
      .catch((error) => event.sender.send('SOURCE_DISCOVERED', { servers: [], error: errorMessage(error) }));
  });

  ipcMain.on('SOURCE_BROWSE', async (event, payload: unknown) => {
    const request = sourceBrowseSchema.safeParse(payload);
    if (!request.success) return;

    const browse = await browserOf(sources, request.data);
    if (!browse) return event.sender.send('SOURCE_BROWSED', { request: request.data, error: 'The server is not known' });

    const key = JSON.stringify(request.data);
    if (pending.has(key)) return;

    pending.add(key);
    inTurn(request.data.serverId, browse, key)
      .then((result) => event.sender.send('SOURCE_BROWSED', { request: request.data, result }))
      .catch((error) => (error instanceof Dropped ? undefined : event.sender.send('SOURCE_BROWSED', { request: request.data, error: errorMessage(error) })))
      .finally(() => pending.delete(key));
  });

  // the window scrolled: the pages of the list it no longer wants are not fetched if they still wait for their turn
  ipcMain.on('SOURCE_BROWSE_KEEP', (_event, payload: unknown) => {
    const keep = keepSchema.safeParse(payload);
    if (!keep.success || !('start' in keep.data.request)) return;

    const { request, pages } = keep.data;
    const wanted = new Set(pages.map((page) => page * request.size));
    const dropped = inTurn.drop(request.serverId, (tag) => {
      const queued = sourceBrowseSchema.safeParse(JSON.parse(tag)).data;
      if (!queued || !('start' in queued)) return false;

      // the pages of a list differ in their start only
      return JSON.stringify({ ...queued, start: request.start }) === JSON.stringify(request) && !wanted.has(queued.start);
    });
    // a page that is asked for again must not be taken for one that is on its way
    dropped.forEach((tag) => pending.delete(tag));
  });

  // each item is answered as gone or there, one by one as the Archive is asked; nothing is said of one that can not be asked about
  ipcMain.on('ARCHIVE_ITEMS_CHECK', (event, payload: unknown) => {
    const items = archiveItemsSchema.safeParse(payload);
    if (!items.success) return;

    items.data.identifiers.forEach((identifier) => {
      checkInTurn('archive', async () => {
        const isGone = await sources.archive.isGone(identifier);
        sendIfAlive(event.sender, isGone ? 'ARCHIVE_ITEM_GONE' : 'ARCHIVE_ITEM_THERE', { identifier });
      }).catch((error) => console.warn(`The item ${identifier} of the Archive could not be checked: ${errorMessage(error)}`));
    });
  });

  // the page names an item or a collection and never an address, so only pages of the Archive are opened
  ipcMain.on('ARCHIVE_PAGE_OPEN', (_event, payload: unknown) => {
    const page = archivePageSchema.safeParse(payload);
    if (!page.success) return;

    shell
      .openExternal(`https://archive.org/details/${page.data.identifier}`)
      .catch((error) => console.warn(`The page of the Archive could not be opened: ${errorMessage(error)}`));
  });
};

export default registerSourceListeners;
