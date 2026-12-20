# When something does not play

`AudioComponent` decides what follows an `error` of the element that plays, and the player stays playing meanwhile:

- A file is loaded once more at the same position, as a stream can break midway. When that fails too, the player moves on to the next track.
- After more than 10 files in a row that fail, the player stops, instead of going through the whole queue.
- A station is asked again, with a growing pause between the attempts. A station that drops is also asked again when its stream ends, and one that sends nothing for 15 s after the player ran out of audio. A station that plays again while the next attempt still waits is not asked again, as that would replay the burst a station sends on connect.

The element only sees that `tunelle://app/radio/<uuid>` failed (a `DOMException` from `play()`), never why. `serveRadio` therefore logs the reason (`The stream answered 404`, `The stream sent nothing`, an error of ffmpeg) and sends it as `RADIO_STREAM_FAILED`; the state keeps it as `streamError` for the station that plays, the player bar shows it under the artist and the alert says it. It goes when the stream plays (`RADIO_STREAM_RATE`, `RADIO_STREAM_TITLE`) or another track starts. A player that left the station is not reported. A stream that breaks after it started is not reported, it is asked again.

`client/audio/context.ts` only announces the failure (`addPlayFailureListener`); it does not report "not playing".

## What Chromium raises

Seen on Linux with the built app (2026-11-27):

| What happens | What the element does |
| --- | --- |
| The file is gone, or holds no audio | `error` |
| A FLAC file is cut short | nothing: `waiting` where the data ends (below) |
| The connection of a station breaks | `ended` for a decoded station, as its decoder is killed; it is asked again |

## A file that is cut short

- **Symptom:** a cut FLAC played up to where its data ends and was silent for the rest of its length, until the gapless hand-off, timed by the length, started the next track. As the last track of a queue it never ended.
- **Cause:** the [decode windows](decoder-windowed.md) announce the length that the file says. The answer fails where the decode ends, Chromium asks for the rest, gets the end of the shorter whole decode and takes that as all there is, without `error` or `ended`. Answering that request with 404 changed nothing.
- **Fix:** a window whose decode gave fewer bytes than the file said, with ffmpeg ended, sends `TRACK_CUT_SHORT` to the page. The player loads the file again, in the element that plays (at the same position) or the one that waits, and gets the whole decode with the length that there is. The address gets `renewed=<n>`: with the old one, Chromium kept the old length. A track of a server is named by its own path, not by the file of the cache (`trackPathOf`), and its address gets `renewed` too. A slow drive does not end ffmpeg, so it is not reported.
- **Check:** `e2e/functional/broken-files.spec.ts` (a cut file in the middle of the queue); the reload is in `AudioComponent.test.tsx` and the stop after the last track in `client/redux/uiState/middleware.test.ts`. Seen on Linux only; a remote host that relays a cut file does not report it to the listener.

## A decoder that stayed after its station

- **Symptom:** on Linux, a broken connection raised nothing in the page, so only the 15 s stall watch brought the station back. The old ffmpeg stayed beside the new one. A station that was left while it sent nothing kept its ffmpeg too.
- **Cause:** `child.kill()` sends SIGTERM, which does not end an ffmpeg that waits for input on `pipe:0` (measured with ffmpeg 9.0.2: the process ended only at the fourth one). On Windows the same call ends the process at once.
- **Fix:** `stream-decode.ts` kills it with SIGKILL. It writes to a pipe only, so no file is left half written; audio that it had not written yet is dropped. Not measured on macOS.
- **Check:** the two decoder tests of `stream-decode.integration.test.ts` fail with `child.kill()`.

## A station that dropped and did not come back

- **Symptom:** `radio-failures.spec.ts` failed on Windows in CI: after a drop the new tone was never heard, with the player showing a station at 00:00:01.
- **Cause:** the stream had ended, and Chromium played it again from its cache when the same address was set, `Cache-Control: no-store` or not. The station was not asked: the element replayed the last seconds, with a growing pause in between.
- **Fix:** each connection of a station has an address of its own (`loadAddressOf` in `client/audio/track-source.ts`). The query is ignored by the route.
- **Check:** `e2e/functional/radio-failures.spec.ts` fails without the fix. A replay shows as `loadedmetadata` right after `loadstart`, with the length of the ended stream.

## A silence that the test did not hear

- **Symptom:** `radio-failures.spec.ts` failed on macOS arm64 in CI with `Error: silence` after a drop, while the page showed the station playing at 00:00:10.
- **Cause:** a race in the test, as read from its trace (the gap was not measured). A dropped station is asked again after 1 s, and `expectSilence` only passes when a check lands while the last half second is silent. The checks were over a second apart, so they can miss the gap, and once the new tone plays the silence does not come back.
- **Fix:** the test waits for silence only for a station that stalls, which stays silent for the 15 s of the stall watch. After a drop, the tone of the second connection shows that the station was asked again.
- **Check:** in the `test.trace` of the Playwright report, compare the times of the `silence` checks after the drop.

## A queue that stopped on a broken file

- **Symptom:** a deleted or garbled file in a queue stayed in the player bar, paused, while the unit tests of `AudioComponent` passed.
- **Cause:** `context.ts` reported "not playing" for the `error` event, so the second failure found a paused player and did not skip. By the code, the same report also cancelled the reconnect of a station after an `error`; that was not seen in the app.
- **Check:** `e2e/functional/broken-files.spec.ts` after `npm run build`. To see the events, add capturing listeners for `error`, `pause` and `play` on `document` from the test and print `element.error.message`.

## The gapless hand-off that does not complete

- **Symptom:** the track ended and nothing followed, or the next track overlapped the end of one that had stalled.
- **Cause:** the standby element's `play()` can stay pending (re-buffering, a throttled hidden window) without rejecting, and while the hand-off is marked as started the end of the playing track waits for the standby `playing` event. The start was also timed once from `currentTime`, so a stall of the playing element made it too early.
- **What the code does:** `use-gapless-audio.ts` gives up a hand-off whose `play()` has not played after 2 s (the standby is paused and its source dropped, the usual end of the track follows), and a `waiting` event of the playing element cancels the timed start, which `playing` sets again.
- **How to check:** the two tests of the hand-off in `AudioComponent.test.tsx` (a pending play, a stall before the start). Found by reading the code, not seen in the app.

## A window that was dropped while it looked for the decoders

- **Symptom:** after a quit, or when a seventh window pushed one out, an ffmpeg kept running for a window that was gone, and the window came back as `resting` as if it was still open.
- **Cause:** `decode()` of `decode-window.ts` waits for `decoders()` before it spawns; a `drop()` or `rest()` in that wait stopped nothing, as there was no process yet, and the spawn went on after it.
- **What the code does:** after the wait, a decode whose run is no longer the current one, or whose window is not `running`, returns without a spawn.
- **How to check:** the test of `windowed-track.test.ts` that holds the look for the decoders (`lookup.held`) and drops the windows meanwhile. Found by reading the code, not seen in the app.

## The tests of the real app

| What | Test |
| --- | --- |
| A file of the queue that is deleted, cut short or no audio | `e2e/functional/broken-files.spec.ts` |
| A server that goes away in the middle of a track | `e2e/functional/servers.spec.ts` |
| The output device switched and unplugged | `e2e/functional/output-device.spec.ts` |
| A station that drops or goes silent | `e2e/functional/radio-failures.spec.ts` |
