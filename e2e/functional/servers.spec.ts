// Needs the real app: tracks of a server playing, seeking and following each other in Chromium once the server is gone (the other kinds: media-servers.integration.test.ts)
import { expect, test } from '../support/app';
import { clearProbe, expectSilence, expectTone } from '../support/audio';
import { player } from '../support/player';
import { playSubsonicAlbum, startSubsonic } from '../support/subsonic-server';

// the other kinds of server differ in their calls only, which electron/services/sources/media-servers.integration.test.ts tries
test('adds a Subsonic server and plays an album of it, which goes on with the tracks it holds when the server goes away', async ({ start }) => {
  const server = await startSubsonic();
  const { page } = await start();
  const controls = player(page);

  await playSubsonicAlbum(page, server.url);

  await expect(controls.title()).toHaveText('Remote A');
  await expectTone(page, 440);
  // the next track is loaded while the first one plays
  await expect.poll(() => server.sent).toContain('song-2');

  server.takeAway();

  // the track was downloaded whole, so it plays and seeks without the server
  await controls.seekTo(10);
  await clearProbe(page);
  await expectTone(page, 440);
  await controls.skipToEnd();

  await expect(controls.title()).toHaveText('Remote Octave');
  await expectTone(page, 880);
  await controls.skipToEnd();

  await controls.expectPaused();
  await clearProbe(page);
  await expectSilence(page);
});
