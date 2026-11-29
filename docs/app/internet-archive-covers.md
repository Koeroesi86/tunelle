# Covers of the Internet Archive

The covers of [the Internet Archive](internet-archive.md). Every one is `/services/img/<identifier>`, of an item or of a collection.

## Which picture an item gets

Most live shows have no uploaded picture. The Archive then draws the waveform of a track, which tells nothing about the show.

The search asks for the `format` and `collection` of each item, so no further request is needed (`coverOf` in `electron/services/sources/archive-client.ts`):

1. An item with a `JPEG`, `Item Image`, `GIF` or `Animated GIF` file keeps its own picture.
2. Else a live show gets the picture of its band: the collection that its [credit](internet-archive.md#the-page) names.
3. Else (public domain, or a show of no band) the item keeps what the Archive has for it.

- `PNG` does not count as uploaded art: the waveforms and spectrograms are PNG files.
- `JPEG Thumb` (`__ia_thumb.jpg`) and `Item Tile` do not count either: shows with drawn pictures alone have them.
- So a show whose uploaded art is a PNG gets the picture of its band. The search can not tell it from a drawn one; only `/metadata/<identifier>/files` says `source: original`.
- A band without a picture is answered with a picture too, a logo of the Archive or of the Live Music Archive.
- The cover of an album is what its search gave, so one that was liked or queued before the band pictures keeps the item's.

## The files on disk

The limits are in [the table of the caches](internet-archive.md#caches). The shows of a band share its picture, which is downloaded and kept once.

A cover file holds the content type on its first line, then the picture. Its modification time is the download, its access time the last use. It is written to a `.part` file first, which is never served. Expired and excess covers are removed at startup and after a cover is written (`archive-covers.ts`).

## Measured

On archive.org on 2026-11-29, the 500 most downloaded items of each choice:

| Item has | Live Music Archive | Public domain |
|---|---|---|
| An uploaded picture, as above | 47 | 464 |
| None | 453 | 36 |

- Of 30 live shows with PNG pictures and no other, 1 had an uploaded PNG.
- The live items named 104 bands. 100 collections sent a picture that no other one sent, 3 the same logo of the Live Music Archive and 1 the logo of the Archive. Only a few were looked at.

Check: `/advancedsearch.php` with `fl[]=format` and `sort[]=downloads desc`, then `/services/img/<BandCollection>`.

## Cover Art Archive

Not used. It was measured for live shows without a picture, by a MusicBrainz release search for the artist with the date in the title (`artist:"…" AND (release:"YYYY-MM-DD" OR release:"M/D/YY")`):

| Shows, 20 of each | Searches answered | With a front cover |
|---|---|---|
| Grateful Dead | 19 | 6 |
| Other bands | 19 | 0 |

- The matches seen were official releases of that date, whose recording can differ from the item's.
- MusicBrainz takes about one request per second and answered 503 during the measurement, so it can not fill a page of tiles. A lookup when an album is opened would fit, and would send the band and the date to MusicBrainz, which the website's privacy text would have to say.

## Testing

The choice of the picture is unit tests (`archive-client.test.ts`). The fake Archive of the end to end tests sends no formats.

Seen once in the built app against archive.org on 2026-11-29, through a local forwarder named by `TUNELLE_ARCHIVE_URL`: the first tiles of the Live Music Archive showed uploaded pictures and band pictures. The most downloaded shows are mostly of one band, so many tiles there look alike.

## Not verified

Against the real Archive: the covers of an album page, of Liked and of the queue, and the public domain page.
