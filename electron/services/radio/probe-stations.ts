import { openUpstream } from '../../protocols/radio-proxy';

const batchSize = 6;
/** How long a station has to send its first bytes */
const probeTimeout = 8000;
/** How long an answer is believed before the station is asked again */
const probeLifetime = 10 * 60_000;
const maxRemembered = 2000;

export interface ProbeResult {
  reachable: string[];
  unreachable: string[];
}

type Upstream = Awaited<ReturnType<typeof openUpstream>>;

/** Whether the first bytes are audio and not a page in its place; leaving the loop closes the connection */
const sendsAudio = async (response: Upstream) => {
  for await (const chunk of response) return !response.headers['content-type']?.startsWith('text/html') && chunk.length > 0;

  return false;
};

const answers = async (address: string, cancel: AbortSignal) => {
  try {
    return await sendsAudio(await openUpstream(address, AbortSignal.any([cancel, AbortSignal.timeout(probeTimeout)])));
  } catch {
    return false;
  }
};

/** Asks stations whether they send anything, a few at a time, and reports after each batch. See docs/app/radio-station-health.md */
export const createStationProbe = () => {
  const known = new Map<string, { ok: boolean; at: number }>();

  const check = async (uuid: string, address: string, cancel: AbortSignal) => {
    const last = known.get(uuid);
    if (last && Date.now() - last.at < probeLifetime) return { uuid, ok: last.ok };

    const ok = await answers(address, cancel);
    // a probe that was cancelled says nothing about the station
    if (!cancel.aborted) known.set(uuid, { ok, at: Date.now() });
    if (known.size > maxRemembered) known.delete(known.keys().next().value ?? '');

    return { uuid, ok };
  };

  const probe = async (stations: [string, string][], cancel: AbortSignal, report: (result: ProbeResult) => void): Promise<void> => {
    if (!stations.length || cancel.aborted) return;

    const checked = await Promise.all(stations.slice(0, batchSize).map(([uuid, address]) => check(uuid, address, cancel)));
    if (cancel.aborted) return;
    report({
      reachable: checked.filter(({ ok }) => ok).map(({ uuid }) => uuid),
      unreachable: checked.filter(({ ok }) => !ok).map(({ uuid }) => uuid),
    });

    return probe(stations.slice(batchSize), cancel, report);
  };

  return probe;
};
