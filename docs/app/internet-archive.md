# The Internet Archive

Part of [#533](https://github.com/Koeroesi86/tunelle/issues/533): the Live Music Archive and the public-domain audio of [archive.org](https://archive.org), with no account or key. It is a service, not a server of the user ([sources.md](sources.md#a-service)).

## The page

`client/components/pages/archive-library/`. It searches the Archive only while it is shown.

- The Live Music Archive and the public-domain audio are the pages **Live music** and **Public domain** of the **Archive.org** group of the sidebar ([sources.md](sources.md#the-page)), each with its own search field, filters and sort ([internet-archive-search.md](internet-archive-search.md); short names, as longer ones are cut off in the sidebar). The items are album tiles, in pages. A search answer has no track data, so the length of a track and its like button are on the album page; a tile has [the format badge](#formats). A spinner shows while a new list or an item's tracks load, and [on the play button of a tile](#play-on-a-tile).
- An item opens the album page of a server, with `ArchiveCredit` under its tracks (`client/components/library/archive-credit/`): the credit, a link that opens the item on archive.org in the browser and, for a live show, the rights notice of its band, whole and as plain text, with a link to its collection.
- The band of a live show is the first collection of the item that is not `etree`, `stream_only` or a `fav-*` list of a user.

## Play on a tile

The play button of a tile of a server or of the Archive spins until the tracks arrive (`client/redux/source-album-play/`). Another press on it does nothing. Playing something else or clearing the queue meanwhile drops the answer. An answer without tracks, or none, opens the album page, unless another page was opened meanwhile; a move within a server's page, such as into an artist, does not count.

## Items that are gone

An item that the Archive no longer has is marked **Not available** in Liked and in the queue, and the queue passes over its tracks. Playlists hold no online track.

- The metadata of an item tells it (`isGone` in `archive-client.ts`). The answer is kept for an hour ([Caches](#caches)); a check after that asks again, and an item that is there again loses its mark.
- The page asks (`ARCHIVE_ITEMS_CHECK`) about the items of Liked when it is shown, and about tracks as they join the queue, those of a restored queue included. One item is asked at a time, so a search or an album does not wait behind a long list; each is answered with `ARCHIVE_ITEM_GONE` or `ARCHIVE_ITEM_THERE`.
- Loading the favourites does not wait for the Archive: `withAvailability` reads the last answer (`wasFoundGone`), also one older than an hour, so a mark stays until the Archive says otherwise. The page loads them again for each item whose mark changes.
- The queue passes over a marked track with Next, Previous, shuffle, repeat and when tracks are added; its row can not be played (`client/domain/gone-items.ts`).
- An item that can not be asked about (no network, an error) is not marked. One that goes after it was found fails like any other file ([playback-failures.md](playback-failures.md)) and is marked by a check an hour or more after that answer.

## Equalizer, position, gapless and loudness

An Archive track is a track of an online source (`isSourcePath`), with nothing of its own:

- The equalizer works on it as on any file.
- The position is kept and taken again after a restart.
- The next track is loaded ahead once the playing one can play, so the change has no gap when its download is done by then ([gapless-measurement.md](../development/gapless-measurement.md#a-track-of-a-server)).
- Its loudness is not measured and it carries no gain, so it plays as it is.

Checked on 2026-11-29 in the built app on Linux against a fake Archive of FLAC tracks, by hand: Bass boost raised a 100 Hz tone 1.37 times; the level was the same (within 0.3 %) with normalization Off, Track and Album; a track paused at 40.0 s was paused there after a restart and played on; one change of track had 0.02 ms of silence and 20 ms of overlap.

## Terms

What was read and what follows from it: [internet-archive-terms.md](internet-archive-terms.md).

## The calls

`electron/services/sources/archive-client.ts`; every one is a GET with the `User-Agent` that servers get (app name, version, project address).

| What | Address |
|---|---|
| Search | `/advancedsearch.php?q=…&fl[]=…&rows=…&page=…&output=json` |
| An item | `/metadata/<identifier>` |
| The collection of a band | `/metadata/<identifier>/metadata` |
| A file | `/download/<identifier>/<file>`, with the `Range` of the player |
| The cover | `/services/img/<identifier>` |

- What a search asks for, in which order, and where its results end: [internet-archive-search.md](internet-archive-search.md).

## Caches

So that the Archive is not asked again for what it answered:

| What, by | Kept in | Expires after | Limit |
|---|---|---|---|
| Covers, by picture | Disk, the `archive-covers` [cache folder](decoder-cache.md#folders) | 30 days | 100 MB |
| Item metadata and files, by item | Memory of the main process | 1 hour | 50 items |
| Band collection, by collection | Memory of the main process | 24 hours | 100 collections |
| Gone answer, by item | Memory of the main process | 1 hour | 1,000 items |
| Search and browse lists | Memory of the page (`lists.ts`) | 1 hour | 50 lists |

- Past a limit the entry used the longest ago goes. A failed request is not kept, and requests for the same item, collection or cover at the same time share one.
- The track list, the gone check and the credit read the same item, so an album page asks once for it, and for its band once a day.
- Which picture a cover is, and how its file is kept: [internet-archive-covers.md](internet-archive-covers.md).
- The lists of the servers have the same limit and expiry. Showing a list (`KEEP_SOURCE_PAGES`) is a use of it; an hour after its first page arrived, showing it fetches its pages again, with the old ones shown meanwhile. A list left open waits for a scroll.
- Audio is not one of these: the downloads keep 3 files.

## Formats

An item is an album and plays in one format: 24-bit FLAC, FLAC, Shorten, MP3 (VBR first, then by bit rate), Ogg Vorbis. FLAC and Shorten tracks are marked lossless. A build whose ffmpeg has no Shorten decoder (`hasDecoder` of `ffmpeg-decoders.ts`, asked only for an item with Shorten files) passes over those files: the item plays its MP3 or Ogg, or has no tracks. The page of an item without tracks says that nothing there can be played, and its play button opens that page and leaves the queue. All formats are downloaded and decoded as the tracks of a server are ([decoder-sources.md](decoder-sources.md)); when the download fails the track plays as the Archive sends it. The downloaded file is a temporary one for playback, nothing is kept for offline use.

A tile of the list has the badge of a library album (`Hi-Res` for 24-bit FLAC), picked from the `format` names of the search in the same order, Shorten only with its decoder. The search does not say which files are private: a `stream_only` show lists lossless files that it does not hand out (seen on 2026-11-29 on three Grateful Dead shows, whose metadata marked every Shorten file `private`), so its badge passes over the lossless formats. The album page, which reads the files, is the exact answer. To check an item, compare `format` of `/advancedsearch.php` with `files` of `/metadata/<identifier>`.

## Hosts, pace and limits

`archive-request.ts` follows the redirects itself, at most 4. Every address, the first and each redirect, must have the protocol and port of `https://archive.org` and be `archive.org` or a host below it, with no user name; anything else is not asked and the route answers 404.

Requests to a host start at least 500 ms apart. `openSource` asks again after a 429 or 503 ([sources-limits.md](sources-limits.md)). A search, an item or a cover must be answered whole within 30 s; a search or an item is limited to 16 MB, as is a cover, and a file to 4 GB. A file or cover that is answered with a document is a 404.

## Found while building

Checked against archive.org on 2026-11-29:

- The items of the Live Music Archive have `mediatype:etree`: `collection:etree AND mediatype:audio` finds nothing.
- `collection:etree` alone also matches the collections of the bands (`mediatype:collection`, such as `GratefulDead`), which hold only images and metadata. Their downloads are those of their shows, so they were 49 of the first 50 items by downloads, each with an empty page. The search had 298,192 shows, 9,343 collections and 149 videos (`mediatype:movies`).
- Before Shorten was played, 961 shows had no file in a format that was played, 234 of them with Shorten files. The search still finds such shows. Check: `NOT format:(…)` with the formats of `archive-client.ts`.
- The format name of those files is `Shorten`: originals named `*.shn`, with `length`, `track` and `title`.
- A download answers 302 to a host such as `ia800609.us.archive.org` or `dn720303.ca.archive.org`, which honours `Range` (206). A cover is answered directly (200).
- A gone item: the metadata answers **200 with `{}`** and a download 503, not 404. Only the metadata tells that it is gone, and only the whole one: `/metadata/<identifier>/metadata` answers 200 with `{"error": "Couldn't locate item …"}`.
- A show that may only be streamed (`access-restricted-item`) has its originals marked `private: "true"` in the file list; the derived MP3 and Ogg are served. Private files are left out.
- `length` is seconds (`96.98`) or `mm:ss`, `track` can be `1/17`, and `title` or `creator` can be a list.
- The track numbers of a show can start again on each disc, so they order an item only when each file has its own; else the names do.

## Testing

`e2e/support/archive-server.ts` is a fake Archive of one live show on `http://127.0.0.1`; `TUNELLE_ARCHIVE_URL` points the app to it ([building.md](../development/building.md)). The host and redirect rule follows that address, so it holds for the fake too. The fake answers no `Range`: a track is downloaded whole before it plays, and the pass-through of the range is a unit test (`source-protocol.test.ts`). `e2e/functional/archive.spec.ts` finds the show, plays and seeks its FLAC track; the labels of the lossy formats are unit tests (`archive-client.test.ts`).

Gone items are unit tests on both sides of the messages, with no end to end test, as nothing in them needs the real app. What they did together was seen once as above: marked in the queue and in Liked after a restart, passed over by Next, Previous and the end of a track, and not downloaded.

## Not verified

- The caches were only run in tests.
- The unit tests run against a mocked `https`, the end to end and accessibility tests against a fake Archive. The client alone was run once against archive.org on 2026-11-29: both searches, a show that may only be streamed, a public-domain item, a ranged download of each (206), a cover and a gone item.
- Nothing from the real Archive was played in the running app, and no FLAC item was read from it.
