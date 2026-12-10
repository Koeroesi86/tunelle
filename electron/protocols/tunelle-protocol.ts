import path from 'path';
import { protocol, session } from 'electron';
import type { DatabaseSync as Database } from 'node:sqlite';
import { resolveAlbumArt } from '../library/art/album-art';
import { getCoverAccent } from '../library/art/album-art-accents';
import { libraryRoutes } from './library-routes';
import { serveRadio } from './radio-protocol';
import type { RadioStreamDeps } from './radio-proxy';
import type { RadioArtImage } from '../services/radio/radio-art';
import { abortSignalOf, watchRequestAborts, type RouteRequest } from './request-aborts';
import { notFound, serveFile } from './serve-file';
import { serveTrack } from './serve-track';
import { serveSource, serveSourceAlbum, serveSourceCredit } from './source-protocol';
import type { Sources } from '../services/sources/sources';
import { serveRemoteAudio, serveRemoteCover } from '../remote/remote-media';
import { artKeySchema, assetPathSchema, stationUuidSchema, trackPathSchema } from '../schemas/routes';

const scheme = 'tunelle';
const host = 'app';

/** The page and everything it asks for is served from this origin, so no request is cross-origin */
export const tunelleOrigin = `${scheme}://${host}`;

/** Has to run before the app is ready */
export const registerTunelleScheme = () =>
  protocol.registerSchemesAsPrivileged([{ scheme, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } }]);

interface TunelleDeps {
  getDatabase: () => Database | undefined;
  radio: RadioStreamDeps & { getArt?: (key: string) => RadioArtImage | undefined; getLogo?: (uuid: string) => Promise<RadioArtImage | undefined> };
  /** The servers of the user, which the audio and the covers of their tracks come from */
  sources: Pick<Sources, 'playerOf' | 'archive'>;
  /** The folder of the built page */
  appRoot: string;
  /** The origin of the dev server, the page of a development run is not served from here and asks across origins */
  devOrigin?: string;
}

const pageFile = (appRoot: string, pathname: string) => {
  const file = path.resolve(appRoot, `.${pathname === '/' ? '/index.html' : decodeURIComponent(pathname)}`);
  return file.startsWith(appRoot + path.sep) ? file : undefined;
};

const route = async (request: RouteRequest, { getDatabase, radio, sources, appRoot }: TunelleDeps) => {
  const { pathname, searchParams } = new URL(request.url);
  if (Object.hasOwn(libraryRoutes, pathname)) return libraryRoutes[pathname](getDatabase(), searchParams);

  // only files of the library are served, the path comes from the database and not from the request
  if (pathname === '/track') return serveTrack(getDatabase(), trackPathSchema.safeParse(searchParams.get('path')).data, request);

  // the audio of the host that this app listens to, relayed with the range of the request; the page names neither host nor file
  if (pathname === '/remote/audio') return serveRemoteAudio(request);
  if (pathname === '/remote/cover') return serveRemoteCover(request);

  // a track of a server of the user, named by its path (`subsonic:<serverId>:<id>`), never by an address
  if (pathname === '/source/audio') return serveSource('audio', searchParams.get('path'), request, sources);
  if (pathname === '/source/cover') return serveSource('cover', searchParams.get('path'), request, sources);
  if (pathname === '/source/album') return serveSourceAlbum(searchParams.get('path'), sources);
  if (pathname === '/source/credit') return serveSourceCredit(searchParams.get('path'), sources);

  const { kind, key = '' } = assetPathSchema.safeParse(pathname).data ?? {};
  if (kind === 'radio') return serveRadio(key, request.signal, radio);
  if (kind === 'radio-art') {
    const art = artKeySchema.safeParse(key).success ? radio.getArt?.(key) : undefined;
    return art ? new Response(new Uint8Array(art.data), { headers: { 'Content-Type': art.type, 'Cache-Control': 'max-age=3600' } }) : notFound();
  }
  if (kind === 'radio-logo') {
    const logo = stationUuidSchema.safeParse(key).success ? await radio.getLogo?.(key) : undefined;
    return logo ? new Response(new Uint8Array(logo.data), { headers: { 'Content-Type': logo.type, 'Cache-Control': 'max-age=86400' } }) : notFound();
  }
  if (kind === 'albumart') {
    const albumArt = await resolveAlbumArt(path.basename(key));
    const database = getDatabase();
    // the colour of the cover goes with it, so the page does not read the pixels again; the header is left out while it is not picked
    const accent = database ? await getCoverAccent(database, path.basename(key)) : undefined;
    return albumArt ? serveFile(albumArt, request, { 'Cache-Control': 'Public', ...(accent === undefined ? {} : { 'X-Cover-Accent': accent }) }) : notFound();
  }

  const file = pageFile(appRoot, pathname);
  return file ? serveFile(file, request) : notFound();
};

const allowDevOrigin = (request: Request, response: Response, devOrigin?: string) => {
  if (!devOrigin || request.headers.get('origin') !== devOrigin) return response;

  response.headers.set('Access-Control-Allow-Origin', devOrigin);
  response.headers.set('Access-Control-Allow-Headers', 'Range, Content-Type');
  response.headers.set('Access-Control-Expose-Headers', 'Content-Length, Content-Range, Accept-Ranges');
  response.headers.set('Vary', 'Origin');
  return response;
};

export const handleTunelleRequest = (deps: TunelleDeps) => async (request: Request) => {
  if (new URL(request.url).hostname !== host) return notFound();
  if (request.method === 'OPTIONS') return allowDevOrigin(request, new Response(undefined, { status: 204 }), deps.devOrigin);
  if (request.method !== 'GET' && request.method !== 'HEAD') return new Response(undefined, { status: 405 });

  const { url, headers, method } = request;
  const response = await route({ url, headers, method, signal: abortSignalOf(request) }, deps).catch(() => new Response(undefined, { status: 500 }));
  return allowDevOrigin(request, response, deps.devOrigin);
};

/** The policy is set on the response of the page where Electron lets every response be changed, which is also where Electronegativity looks for one */
const watchPageHeaders = () =>
  session.defaultSession.webRequest.onHeadersReceived({ urls: [`${tunelleOrigin}/`, `${tunelleOrigin}/index.html`] }, (details, callback) =>
    callback({
      responseHeaders: {
        ...details.responseHeaders,
        'Content-Security-Policy': [
          "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-src 'none'",
        ],
      },
    })
  );

export const handleTunelleProtocol = (deps: TunelleDeps) => {
  watchPageHeaders();
  watchRequestAborts([`${tunelleOrigin}/*`]);
  protocol.handle(scheme, handleTunelleRequest(deps));
};
