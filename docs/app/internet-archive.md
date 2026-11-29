# The Internet Archive

Part of [#533](https://github.com/Koeroesi86/tunelle/issues/533): the Live Music Archive and the public-domain audio of [archive.org](https://archive.org), with no account or key. It is a service, not a server of the user ([sources.md](sources.md#a-service)).

## The page

`client/components/pages/archive-library/`. It searches the Archive only while it is shown.

- **Live Music Archive** and **Public domain** are pages of the **Internet Archive** group of the sidebar ([sources.md](sources.md#the-page)), each with its own search field. The items are album tiles, in pages; without a search they are the most downloaded ones. A search answer has no track data, so the format, the length of a track and its like button are on the album page. A spinner shows while a new list or an item's tracks load.
- An item opens the album page of a server, with `ArchiveCredit` under its tracks (`client/components/library/archive-credit/`): the credit, a link that opens the item on archive.org in the browser and, for a live show, the rights notice of its band, whole and as plain text, with a link to its collection.
- The band of a live show is the first collection of the item that is not `etree`, `stream_only` or a `fav-*` list of a user.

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

Read on 2026-11-29:

- The [Terms of Use](https://archive.org/about/terms) are dated 31 December 2014. The page needs JavaScript; its text is also at `https://archive.org/metadata/ia-page-terms`, which is what was read. Access is "provided at no cost to you and is granted for scholarship and research purposes only", use is limited to "noninfringing or fair use under copyright law", use under a declared Creative Commons or other licence is allowed, and research publications are asked to list the Archive. Music, audio, streaming and downloading are not mentioned.
- The [Live Music Archive help](https://help.archive.org/help/live-music-archive-etree-org/): "All material is strictly noncommercial, both for access here and for any further distribution."
- The [audio collection](https://archive.org/details/audio) says "Download or listen to free music and audio", and [netlabels](https://archive.org/details/netlabels) calls its catalogues "freely downloadable/streamable".
- The [automated access page](https://archive.org/developers/bots.html) asks for a descriptive `User-Agent` and for `429` and `Retry-After` to be honoured, and gives no numeric limit.
- Bands set their own rules. The [Grateful Dead](https://archive.org/details/GratefulDead) collection says "No commercial gain may be sought by websites offering digital files of our music" and asks sites to post the notice. Only this band's statement was read.

What follows from it: the app stays free of charge, credits the Archive and links to each item, and a live album shows the band's notice with a link to its collection. "Scholarship and research purposes only" is narrower than listening in a player; it conflicts with the invitation on the music pages and nothing read says which wins. An email to info@archive.org is still worth sending.

## The calls

`electron/services/sources/archive-client.ts`; every one is a GET with the `User-Agent` that servers get (app name, version, project address).

| What | Address |
|---|---|
| Search | `/advancedsearch.php?q=…&fl[]=…&rows=…&page=…&output=json` |
| An item | `/metadata/<identifier>` |
| The collection of a band | `/metadata/<identifier>/metadata` |
| A file | `/download/<identifier>/<file>`, with the `Range` of the player |
| The cover | `/services/img/<identifier>` |

- The search is limited to `collection:etree AND mediatype:etree` (Live Music Archive) or to `mediatype:audio AND licenseurl:*publicdomain*` (public domain mark, CC0 and the older public domain licence). Only the words of what was typed are sent, in lower case, so they can not hold an operator that widens the choice. Without a word the items come by downloads.
- Past 10,000 results the search answers an error (status 507 at page 101 of 100 rows), so the total is cut to the last full page below it.

## Caches

So that the Archive is not asked again for what it answered:

| What, by | Kept in | Expires after | Limit |
|---|---|---|---|
| Covers, by item | Disk, the `archive-covers` [cache folder](decoder-cache.md#folders) | 30 days | 100 MB |
| Item metadata and files, by item | Memory of the main process | 1 hour | 50 items |
| Band collection, by collection | Memory of the main process | 24 hours | 100 collections |
| Gone answer, by item | Memory of the main process | 1 hour | 1,000 items |
| Search and browse lists | Memory of the page (`lists.ts`) | 1 hour | 50 lists |

- Past a limit the entry used the longest ago goes. A failed request is not kept, and requests for the same item, collection or cover at the same time share one.
- The track list, the gone check and the credit read the same item, so an album page asks once for it, and for its band once a day.
- A cover file holds the content type on its first line, then the picture. Its modification time is the download, its access time the last use. It is written to a `.part` file first, which is never served. Expired and excess covers are removed at startup and after a cover is written (`archive-covers.ts`).
- The lists of the servers have the same limit and expiry. Showing a list (`KEEP_SOURCE_PAGES`) is a use of it; an hour after its first page arrived, showing it fetches its pages again, with the old ones shown meanwhile. A list left open waits for a scroll.
- Audio is not one of these: the downloads keep 3 files.

## Formats

An item is an album and plays in one format: 24-bit FLAC, FLAC, MP3 (VBR first, then by bit rate), Ogg Vorbis. Only a FLAC track is marked lossless. Shorten is not played, so an item with nothing but Shorten files has no tracks. The page of an item without tracks says that nothing there can be played, and its play button opens that page and leaves the queue. All formats are downloaded and decoded as the tracks of a server are ([decoder-sources.md](decoder-sources.md)); when the download fails the track plays as the Archive sends it. The downloaded file is a temporary one for playback, nothing is kept for offline use.

## Hosts, pace and limits

`archive-request.ts` follows the redirects itself, at most 4. Every address, the first and each redirect, must have the protocol and port of `https://archive.org` and be `archive.org` or a host below it, with no user name; anything else is not asked and the route answers 404.

Requests to a host start at least 500 ms apart. `openSource` asks again after a 429 or 503 ([sources-limits.md](sources-limits.md)). A search, an item or a cover must be answered whole within 30 s; a search or an item is limited to 16 MB, as is a cover, and a file to 4 GB. A file or cover that is answered with a document is a 404.

## Found while building

Checked against archive.org on 2026-11-29:

- The items of the Live Music Archive have `mediatype:etree`: `collection:etree AND mediatype:audio` finds nothing.
- `collection:etree` alone also matches the collections of the bands (`mediatype:collection`, such as `GratefulDead`), which hold only images and metadata. Their downloads are those of their shows, so they were 49 of the first 50 items by downloads, each with an empty page. The search had 298,192 shows, 9,343 collections and 149 videos (`mediatype:movies`).
- 961 shows had no file in a format that is played, 234 of them with Shorten files. The search still finds them. Check: `NOT format:(…)` with the formats of `archive-client.ts`.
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
