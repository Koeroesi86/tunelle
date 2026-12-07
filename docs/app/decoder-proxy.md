# The decoder proxy

Part of [#302](https://github.com/Koeroesi86/tunelle/issues/302). Chromium gets only WAV: a track is decoded by an ffmpeg (the bundled one, [ffmpeg-build.md](../development/ffmpeg-build.md), or [another](custom-ffmpeg.md)) to a WAV, and the `/track` route serves that WAV. The address the renderer asks for does not change, so the `<audio>` elements, the Web Audio graph, gapless playback and the rest stay as they are. Only the codecs in `decodedCodecs` of `electron/utils/is-supported.ts` are served, told apart by the `codec` the scan read ([supported formats](supported-formats.md)).

More: [the windowed decode and its speed](decoder-windowed.md), [the caches of the decoder](decoder-cache.md), [radio stations and server tracks in the decoder](decoder-sources.md), [sample formats of the decoder](decoder-formats.md).

## The route

`/track` looks the path up in the library (`findPlayableTrack`: path, codec, bit depth) and serves it in one of two ways, both with the size and the ranges of the whole WAV, so seeking works as for any other track:

- a codec with an exact length is decoded in **windows in memory** where it is read (`windowedTrack`, `serveWindowed`), and nothing is written to disk;
- any other file goes to `playableFile` (`electron/protocols/decoded-track.ts`), which gives a copy that is decoded whole into the cache, or nothing (404) when no decoder has the codec; the file itself is never served. `serveFile` answers the copy.

A whole decode that fails, or whose request is gone, answers 404, and the player skips the track as for a file it cannot open, after it has tried once more (see [A stream that ends early](https://github.com/Koeroesi86/tunelle/issues/302#a-stream-that-ends-early)). Its first play waits for the whole decode, and the page gets the answer after that.

## The whole decode

`ffmpeg -nostdin -v error -fflags +bitexact -i <file> -map 0:a:0 -map_metadata -1 -c:a <pcm> -rf64 auto -f wav -y <cache>/<key>.wav.<uuid>.part`. The sample rate and the channels stay as in the file (the audio context resamples), the samples as in [Depth and float samples](https://github.com/Koeroesi86/tunelle/issues/302#depth-and-float-samples). The output is written as `.part` and renamed when ffmpeg ends well, so a file of the cache is whole. A failure removes the `.part` file and logs the error of ffmpeg. Every decode has a `.part` name of its own (see [Cancel and retry](#cancel-and-retry)).

- The program is `ffmpeg/ffmpeg` of the resources of the packaged app, and `.cache/ffmpeg/install/bin/ffmpeg` (`npm run ffmpeg`) next to `out/` otherwise.
- Requests for the same track meanwhile share one decode. It is killed when the last request waiting for it is aborted (the page leaves the track, see [tunelle-protocol.md](tunelle-protocol.md#when-the-page-lets-a-request-go)), and not before.
- When the app quits (`will-quit`, `stopDecodes`), the running decodes are killed and the waiting ones are dropped. Node does not end a child with its parent, so an ffmpeg that writes a file went on after the app ([#576](https://github.com/Koeroesi86/tunelle/issues/576)); one that writes to a pipe, as of a window or a station, loses its reader. Not at `before-quit`: the windows still close then, and the playing track may wait for its decode.
- At most two decodes run at the same time, the others wait for a place. A place that gets free goes to the decode of the oldest request of the player that still waits, and to the loudness measurement only when none of the player waits. The player asks for the track that plays and then for the next one, and a skipped request is aborted and no longer counts, so the oldest live one is the current track, also when it was the preload before ([#583](https://github.com/Koeroesi86/tunelle/issues/583): with the newest first, the preload was decoded first and the current track waited for its whole decode). The place of a request is taken when it arrives (`arrivalOf`), before the lookup of the track or the download of a server track, which may end in another order. The measurement marks its requests with `measure` in the address (`client/loudness/measure-track.ts`); a decode that both wait for counts as the player's as long as a request of the player does. A running decode is not stopped for one that waits.

### Cancel and retry

A cancelled decode or download ends later than its cancel (ffmpeg has to close, a stream has to fail), and a new request for the same track can start in between ([#576](https://github.com/Koeroesi86/tunelle/issues/576)). Symptom: the retry answered 404, because both wrote to one `.part` file and the cancelled job removed it when it closed. So:

- Each decode job and each download writes to a `.part` file with a random name of its own.
- A cancelled one never renames its file into the cache, even when ffmpeg or the download ended well, and a decode cancelled while its folder is made does not start ffmpeg.
- A cancelled one leaves the map of the running ones at once, so a new request does not join it, and its late end does not remove the entry of the new one.
- A request that is aborted while the app looks at the file or the cache is checked once more right before it is counted, as a signal that has aborted never calls a listener that is added later.

A `.part` file of a quit or a crash is removed when the app starts next, once nothing has written to it for a minute (a running decode or download of another instance writes all the time); the download folder also removes the ones of no running download after a download. The tests are `decoded-track.test.ts` and `source-download.test.ts`; `request-aborts.test.ts` and `e2e/functional/skip.spec.ts` check that the abort of the page arrives.

## Tests

`windowed-track.test.ts` runs the windows with a fake ffmpeg (the reach of a fast and of a slow source, a seek, a re-read, a paused reader, a second reader, the number and memory limits, a wrong length and a failure), `serve-windowed.test.ts` their ranges, `codec-name.test.ts`, `source-format.test.ts`, `stream-format.test.ts` and the rows of `probe-audio.test.ts` the formats (with the real ffmpeg in `stream-decode.integration.test.ts`), `decode-policy.test.ts` and `source-speed.test.ts` (a fake source that answers late, or opens late) the policy, and `windowed-track.integration.test.ts` compares, with the real ffmpeg, the bytes from several offsets with the whole decode for every progressive codec. `decoded-track.limits.test.ts` covers the cache limit and what it spares, `cache-folder.test.ts` the folder of each system and the removal of the old folders and `.part` files, `held-files.test.ts` the files in use. `decoded-track.test.ts` runs the cache, the sharing, the abort, the limit and the eviction with a fake child process; `tunelle-protocol.test.ts` the route; `e2e/functional/alac.spec.ts` plays the ALAC fixture (`e2e/fixtures/alac/`) with the real ffmpeg and measures the tone that leaves the app, which shows that Chromium plays what the decoder proxy serves; `e2e/functional/wav.spec.ts` plays the WAV fixture the same way; `e2e/functional/vorbis.spec.ts` does the same for Ogg Vorbis; `e2e/functional/dsd.spec.ts` does the same for DSD and also measures the loudness, as it is the one that is 24 bit at 88.2 kHz. The other formats (Monkey's Audio, WavPack, AIFF, WMA) go through the same route and are not played in `e2e/`. `electron/protocols/decoded-track.integration.test.ts` and `decoded-loudness.integration.test.ts` scan the fixtures of all the formats and check the decoded WAV of each: the tone and the length, and the loudness that the code of `client/loudness/` gives it against an ideal sine (docs/development/integration-tests.md).

Decode time of Monkey's Audio, measured on a laptop: a 10 minute 24 bit, 96 kHz stereo file at the insane level took 13.6 s (about 44 times faster than playing). The file was a pure tone, which compresses far better than music, so real albums take longer.
