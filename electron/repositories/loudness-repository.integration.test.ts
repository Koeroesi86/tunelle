// Needs the real database: the SQL that chooses between the gain of the tags and the measured one
import { beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseSync as Database } from 'node:sqlite';
import type { Track } from '@shared/types/library';
import type { LoudnessAnalysis, TrackLoudness } from '@shared/types/loudness';
import { deleteTracks, deleteTracksInside, findTrackFormat, getAlbumTrackList, getTrackList, getTrackPage } from './library-repository';
import {
  findLoudnessAnalysis,
  findTracksToMeasure,
  findTracksToMeasureAmong,
  saveTrackLoudness,
  getFailedLoudnessTracks,
  getLoudnessProgress,
} from './loudness-repository';
import addTrack from '../library/scan/add-track';
import executeQuery from '../database/execute-query';
import { createTestDatabase } from '../test-database';

const unsorted = { sort: undefined, folders: [] };
const versions = { analysisVersion: 1, appVersion: '26.11.30', skippedCodecs: [] };
const newerAnalysis = { ...versions, analysisVersion: 2 };
const newerApp = { ...versions, appVersion: '26.12.31' };

const track = (path: string, extra: Partial<Track> = {}): Track => ({
  path,
  artist: '',
  album: 'Album',
  title: '',
  year: '',
  track: '',
  disk: '',
  genre: '',
  picture: null,
  duration: null,
  fileModified: 100,
  fileSize: 1000,
  ...extra,
});

const analysis: LoudnessAnalysis = {
  v: 1,
  sampleRate: 48000,
  channels: 2,
  integratedLufs: -12,
  loudnessRange: 5,
  samplePeak: 1.2,
  shortTerm: [-120, -118],
  histogram: { bin: 0.1, counts: { '-121': 3 } },
};

const measured = (path: string, extra: Partial<TrackLoudness> = {}): TrackLoudness => ({
  path,
  status: 'measured',
  trackGain: -6,
  trackPeak: 1.2,
  albumGain: -5,
  albumPeak: 1.3,
  albumTracks: null,
  fileModified: 100,
  fileSize: 1000,
  analysisVersion: 1,
  reason: null,
  analysis,
  appVersion: null,
  ...extra,
});

describe('loudnessRepository', () => {
  let database: Database;
  const gains = (paths = ['/music/a.flac']) =>
    Promise.all(
      paths.map(async (path) => {
        const { trackGain, albumGain, trackPeak, albumPeak } = (await findTrackFormat(database, path)) ?? {};
        return { path, trackGain, albumGain, trackPeak, albumPeak };
      })
    );
  const rows = () =>
    executeQuery<{ path: string }>(database, { query: 'SELECT path FROM track_loudness ORDER BY path', variables: [] }).then((found) =>
      found.map((row) => row.path)
    );

  beforeEach(async () => {
    database = await createTestDatabase();
  });

  describe('the loudness of a track in the queries', () => {
    it('is the measured one for a track without tags, for the track and for any query that asks for the columns', async () => {
      await addTrack(database, track('/music/a.flac'));
      await saveTrackLoudness(database, measured('/music/a.flac'));
      const expected = { trackGain: -6, albumGain: -5, trackPeak: 1.2, albumPeak: 1.3 };

      expect(await findTrackFormat(database, '/music/a.flac')).toEqual(expect.objectContaining(expected));
      expect(await gains()).toEqual([{ path: '/music/a.flac', ...expected }]);
    });

    it('is not in the lists of tracks, which the player does not read it from', async () => {
      await addTrack(database, track('/music/a.flac', { trackGain: -3 }));
      await saveTrackLoudness(database, measured('/music/a.flac'));

      expect(Object.keys((await getTrackPage(database, 0, 10, unsorted)).items[0])).not.toContain('trackGain');
      expect(Object.keys((await getAlbumTrackList(database, '/music', 'Album'))[0])).not.toContain('albumGain');
      expect(Object.keys((await getTrackList(database, unsorted))[0])).not.toContain('trackPeak');
    });

    it('is the one of the tags when the tags have it, and the measured one for what they lack', async () => {
      await addTrack(database, track('/music/a.flac', { trackGain: -3, trackPeak: 0.9 }));
      await saveTrackLoudness(database, measured('/music/a.flac'));

      expect(await gains()).toEqual([{ path: '/music/a.flac', trackGain: -3, trackPeak: 0.9, albumGain: -5, albumPeak: 1.3 }]);
      expect(await findTrackFormat(database, '/music/a.flac')).toEqual(expect.objectContaining({ trackGain: -3, trackPeak: 0.9, albumGain: -5 }));
    });

    it('is nothing for a track that was not measured', async () => {
      await addTrack(database, track('/music/a.flac'));

      expect(await gains()).toEqual([{ path: '/music/a.flac', trackGain: null, trackPeak: null, albumGain: null, albumPeak: null }]);
    });

    it('ignores a measurement of a file that has changed since, by the modification time or by the size', async () => {
      await addTrack(database, track('/music/a.flac', { fileModified: 200 }));
      await addTrack(database, track('/music/b.flac', { fileSize: 2000 }));
      await Promise.all(['/music/a.flac', '/music/b.flac'].map((path) => saveTrackLoudness(database, measured(path))));

      expect((await gains(['/music/a.flac', '/music/b.flac'])).map((item) => item.trackGain)).toEqual([null, null]);
    });

    it('keeps the measurement when the scan stores the track again with the same file', async () => {
      await addTrack(database, track('/music/a.flac'));
      await saveTrackLoudness(database, measured('/music/a.flac'));
      await addTrack(database, track('/music/a.flac', { title: 'Renamed' }));

      expect((await gains())[0].trackGain).toBe(-6);
    });

    it('is not a row of a failed measurement either way: it has no gain to give', async () => {
      await addTrack(database, track('/music/a.flac'));
      await saveTrackLoudness(
        database,
        measured('/music/a.flac', {
          status: 'failed',
          trackGain: null,
          trackPeak: null,
          albumGain: null,
          albumPeak: null,
          analysis: null,
          reason: 'unsupported',
        })
      );

      expect((await gains())[0].trackGain).toBeNull();
    });
  });

  describe('the analysis', () => {
    it('is read for a track as it is measured, with the numbers and the JSON kept', async () => {
      await addTrack(database, track('/music/a.flac'));
      await saveTrackLoudness(database, measured('/music/a.flac'));

      expect(await findLoudnessAnalysis(database, '/music/a.flac', 1)).toEqual(analysis);
    });

    it('replaces the row of a track that was measured before', async () => {
      await addTrack(database, track('/music/a.flac'));
      await saveTrackLoudness(database, measured('/music/a.flac'));
      await saveTrackLoudness(database, measured('/music/a.flac', { analysis: { ...analysis, integratedLufs: -9 } }));

      expect((await findLoudnessAnalysis(database, '/music/a.flac', 1))?.integratedLufs).toBe(-9);
      expect(await rows()).toEqual(['/music/a.flac']);
    });

    it('is not found for a failed row, a stale one, an older version or a track that is not in the library', async () => {
      await addTrack(database, track('/music/failed.flac'));
      await addTrack(database, track('/music/stale.flac', { fileSize: 5 }));
      await addTrack(database, track('/music/old.flac'));
      await saveTrackLoudness(database, measured('/music/failed.flac', { status: 'failed', analysis: null }));
      await saveTrackLoudness(database, measured('/music/stale.flac'));
      await saveTrackLoudness(database, measured('/music/old.flac', { analysisVersion: 0 }));
      await saveTrackLoudness(database, measured('/music/gone.flac'));

      const found = await Promise.all(['failed', 'stale', 'old', 'gone'].map((name) => findLoudnessAnalysis(database, `/music/${name}.flac`, 1)));

      expect(found).toEqual([undefined, undefined, undefined, undefined]);
    });
  });

  describe('the tracks to measure among some', () => {
    it('are those of the given paths that have no measurement as the file is now, and none for no paths or paths that are not in the library', async () => {
      await Promise.all(['/music/ok.flac', '/music/new.flac', '/music/other.flac'].map((path) => addTrack(database, track(path))));
      await saveTrackLoudness(database, measured('/music/ok.flac'));

      const among = async (paths: string[]) => (await findTracksToMeasureAmong(database, paths, versions)).map((found) => found.path);

      expect(await among(['/music/ok.flac', '/music/new.flac', '/music/missing.flac'])).toEqual(['/music/new.flac']);
      expect(await among([])).toEqual([]);
    });
  });

  describe('the tracks of a codec that no decoder plays', () => {
    it('are not measured, not counted and not asked for among some, until a decoder is there', async () => {
      await addTrack(database, track('/music/a.flac'));
      await addTrack(database, track('/music/b.m4a', { codec: 'AAC' }));
      const skipping = { ...versions, skippedCodecs: ['AAC'] };

      expect((await findTracksToMeasure(database, '', 10, skipping)).map((found) => found.path)).toEqual(['/music/a.flac']);
      expect((await findTracksToMeasureAmong(database, ['/music/a.flac', '/music/b.m4a'], skipping)).map((found) => found.path)).toEqual(['/music/a.flac']);
      expect((await getLoudnessProgress(database, skipping)).total).toBe(1);
      expect((await findTracksToMeasure(database, '', 10, versions)).map((found) => found.path)).toEqual(['/music/a.flac', '/music/b.m4a']);
    });
  });

  describe('the tracks that could not be measured', () => {
    const failedPaths = async (asked = versions) => (await getFailedLoudnessTracks(database, asked)).map((found) => `${found.path} ${found.reason}`);
    const failure = (path: string, extra: Partial<TrackLoudness> = {}) =>
      measured(path, { status: 'failed', reason: 'silent', analysis: null, appVersion: versions.appVersion, ...extra });

    it('are listed with why, in the order of their paths, and not once the file changed or the version rose', async () => {
      await Promise.all(['/music/c.flac', '/music/a.flac', '/music/b.flac', '/music/d.flac'].map((path) => addTrack(database, track(path))));
      await saveTrackLoudness(database, failure('/music/c.flac'));
      await saveTrackLoudness(database, failure('/music/a.flac', { reason: 'undecodable' }));
      await saveTrackLoudness(database, failure('/music/b.flac', { fileSize: 5 }));
      await saveTrackLoudness(database, measured('/music/d.flac'));

      expect(await failedPaths()).toEqual(['/music/a.flac undecodable', '/music/c.flac silent']);
      expect(await failedPaths(newerAnalysis)).toEqual([]);
    });

    it('count and are listed only for the version of the app that failed, while a measurement counts for any', async () => {
      await Promise.all(['/music/ok.flac', '/music/failed.flac', '/music/earlier.flac'].map((path) => addTrack(database, track(path))));
      await saveTrackLoudness(database, measured('/music/ok.flac'));
      await saveTrackLoudness(database, failure('/music/failed.flac'));
      // as a failure stored before the rows had the version of the app
      await saveTrackLoudness(database, failure('/music/earlier.flac', { appVersion: null }));

      expect(await failedPaths()).toEqual(['/music/failed.flac silent']);
      expect(await getLoudnessProgress(database, versions)).toEqual({ total: 3, measured: 1, failed: 1 });
      expect(await failedPaths(newerApp)).toEqual([]);
      expect(await getLoudnessProgress(database, newerApp)).toEqual({ total: 3, measured: 1, failed: 0 });
    });
  });

  describe('the tracks to measure', () => {
    const toMeasure = async (afterPath = '', limit = 100, asked = versions) =>
      (await findTracksToMeasure(database, afterPath, limit, asked)).map((found) => found.path);
    const failure = (path: string, extra: Partial<TrackLoudness> = {}) =>
      measured(path, { status: 'failed', analysis: null, appVersion: versions.appVersion, ...extra });

    it('are the tracks with no row, in the order of their paths, after a path and up to a limit', async () => {
      await Promise.all(['/music/c.flac', '/music/a.flac', '/music/b.flac'].map((path) => addTrack(database, track(path))));

      expect(await toMeasure()).toEqual(['/music/a.flac', '/music/b.flac', '/music/c.flac']);
      expect(await toMeasure('/music/a.flac')).toEqual(['/music/b.flac', '/music/c.flac']);
      expect(await toMeasure('', 2)).toEqual(['/music/a.flac', '/music/b.flac']);
    });

    it('carry what the measurement needs of the track: its length, its file and the gains of its tags', async () => {
      await addTrack(database, track('/music/a.flac', { duration: 200, trackGain: -3, trackPeak: 0.9 }));

      expect(await findTracksToMeasure(database, '', 10, versions)).toEqual([
        { path: '/music/a.flac', duration: 200, fileModified: 100, fileSize: 1000, trackGain: -3, trackPeak: 0.9 },
      ]);
    });

    it('leave out a track that was measured, and one that failed, as the file is now', async () => {
      await Promise.all(['/music/ok.flac', '/music/failed.flac', '/music/new.flac'].map((path) => addTrack(database, track(path))));
      await saveTrackLoudness(database, measured('/music/ok.flac'));
      await saveTrackLoudness(database, failure('/music/failed.flac'));

      expect(await toMeasure()).toEqual(['/music/new.flac']);
    });

    it('take a track again when its file changed since, by the modification time or by the size, and when the version of the analysis rose', async () => {
      await addTrack(database, track('/music/time.flac', { fileModified: 200 }));
      await addTrack(database, track('/music/size.flac', { fileSize: 2000 }));
      await addTrack(database, track('/music/old.flac'));
      await saveTrackLoudness(database, measured('/music/time.flac'));
      await saveTrackLoudness(database, measured('/music/size.flac'));
      await saveTrackLoudness(database, measured('/music/old.flac'));
      expect(await toMeasure()).toEqual(['/music/size.flac', '/music/time.flac']);

      expect(await toMeasure('', 100, newerAnalysis)).toEqual(['/music/old.flac', '/music/size.flac', '/music/time.flac']);
    });

    it('take a failed track again when its file changed', async () => {
      await addTrack(database, track('/music/a.flac', { fileSize: 2000 }));
      await saveTrackLoudness(database, failure('/music/a.flac'));

      expect(await toMeasure()).toEqual(['/music/a.flac']);
    });

    it('take a failed track again in another version of the app, and one that failed before the version was kept, but no measured one', async () => {
      await Promise.all(['/music/ok.flac', '/music/failed.flac', '/music/earlier.flac'].map((path) => addTrack(database, track(path))));
      await saveTrackLoudness(database, measured('/music/ok.flac'));
      await saveTrackLoudness(database, failure('/music/failed.flac'));
      await saveTrackLoudness(database, failure('/music/earlier.flac', { appVersion: null }));
      const all = ['/music/earlier.flac', '/music/failed.flac', '/music/ok.flac'];
      const among = async (asked: typeof versions) => (await findTracksToMeasureAmong(database, all, asked)).map((found) => found.path).sort();

      expect(await toMeasure()).toEqual(['/music/earlier.flac']);
      expect(await among(versions)).toEqual(['/music/earlier.flac']);
      expect(await toMeasure('', 100, newerApp)).toEqual(['/music/earlier.flac', '/music/failed.flac']);
      expect(await among(newerApp)).toEqual(['/music/earlier.flac', '/music/failed.flac']);
    });
  });

  describe('removing tracks', () => {
    it('removes the rows with the tracks, by path and by folder', async () => {
      await Promise.all(['/music/a/1.flac', '/music/a/2.flac', '/music/b/1.flac'].map((path) => addTrack(database, track(path))));
      await Promise.all(['/music/a/1.flac', '/music/a/2.flac', '/music/b/1.flac'].map((path) => saveTrackLoudness(database, measured(path))));

      await deleteTracks(database, [{ path: '/music/a/1.flac' }]);
      expect(await rows()).toEqual(['/music/a/2.flac', '/music/b/1.flac']);

      await deleteTracksInside(database, '/music/a');
      expect(await rows()).toEqual(['/music/b/1.flac']);
    });
  });
});
