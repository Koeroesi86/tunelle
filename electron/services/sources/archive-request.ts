import type { IncomingMessage } from 'node:http';
import { createGate } from './request-gate';
import { openSource } from './source-request';

// the requests to the Internet Archive: paced, and kept on its own hosts. See docs/app/internet-archive.md

// TUNELLE_ARCHIVE_URL names another host for the whole Archive, as the end to end tests do
const base = new URL(process.env.TUNELLE_ARCHIVE_URL || 'https://archive.org');
const redirects = [301, 302, 303, 307, 308];
const maxRedirects = 4;
/** About two requests per second per host, as the Archive names no limit */
const gap = 500;

const inTurn = createGate(1);
const nextStart = new Map<string, number>();

/** Waits until a request to the host may start; a request that is gone meanwhile fails and takes no turn */
const startTurn = (host: string, signal: AbortSignal) =>
  inTurn(host, async () => {
    signal.throwIfAborted();
    await new Promise((resolve) => setTimeout(resolve, Math.max(0, (nextStart.get(host) ?? 0) - Date.now())));
    signal.throwIfAborted();
    nextStart.set(host, Date.now() + gap);
  });

const isArchive = ({ protocol, port, hostname, username, password }: URL) =>
  protocol === base.protocol && port === base.port && !username && !password && (hostname === base.hostname || hostname.endsWith(`.${base.hostname}`));

export const archiveUrl = (path: string) => new URL(path, base);

/** The answer for the address after the redirects it names. Undefined for a host that is not the Archive's, on any hop, and for too many hops */
export const openArchive = async (url: URL, headers: Record<string, string>, signal: AbortSignal, followed = 0): Promise<IncomingMessage | undefined> => {
  if (!isArchive(url)) return undefined;

  await startTurn(url.host, signal);
  const response = await openSource(url, { headers, signal });
  if (!redirects.includes(response.statusCode ?? 0)) return response;

  response.destroy();
  const { location } = response.headers;
  if (!location || followed >= maxRedirects) return undefined;

  return openArchive(new URL(location, url), headers, signal, followed + 1);
};
