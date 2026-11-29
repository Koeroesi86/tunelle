# Searching the Internet Archive

Part of [The Internet Archive](internet-archive.md). Each page (`client/components/pages/archive-library/`) has a search field, filters and a sort; `search` of `electron/services/sources/archive-client.ts` builds the query from them.

## The query

- The search is limited to `collection:etree AND mediatype:etree` (Live Music Archive) or to `mediatype:audio AND licenseurl:*publicdomain*` (public domain mark, CC0 and the older public domain licence).
- Only the words of what was typed are sent, in lower case, so they can not hold an operator that widens the choice.
- The words, the collection and the filters are joined with `AND`.
- The page only picks from fixed values (an order, a switch and a decade, all in `shared/schemas/sources.ts`), and each stands for a fixed clause.

| Filter | Pages | Asked as |
|---|---|---|
| Lossless only | Both | `format:("Flac" OR "24bit Flac" OR "Shorten") AND NOT collection:stream_only` |
| A decade, 2020s to 1950s (the earliest show is of 1959) | Live Music Archive | `year:[1990 TO 1999]` |

**Lossless only** asks for `Shorten` only where the bundled ffmpeg has the decoder (`hasDecoder`), as the other builds do not play those files ([internet-archive.md](internet-archive.md#formats)).

## The order

| Choice | Pages | `sort[]` |
|---|---|---|
| Most downloaded: the default without a search | Both | `downloads desc` |
| Best match: the default with a search that has a word (`shared/utils/search-words.ts`) | Both | None, which is the Archive's relevance |
| Popular this week | Both | `week desc` |
| Recently added | Both | `publicdate desc` |
| Newest shows | Live Music Archive | `date desc` |
| Oldest shows | Live Music Archive | `date asc` |

A chosen order applies with and without a search. The choices are kept while the page is shown, as the search is, and each collection starts with its own, so one of the Live Music Archive is not sent for the public domain. Another choice is another list, which starts from its top.

## Where the results end

Past 10,000 results the search answers an error (status 507 at page 101 of 100 rows), so the total is cut to the last full page below it. A sort or a filter therefore changes which items can be reached.

## Found while building

Measured against archive.org on 2026-11-29; `numFound` of the query tells each number.

| Matches | Live Music Archive | Public domain |
|---|---|---|
| FLAC by `format` | 268,394 | 47,653 |
| Lossless only without Shorten | 263,109 | 47,652 |
| Lossless only | 281,777 | 47,662 |
| 1990s | 26,667 | 5,317 |

- The dates of the public domain hold junk: `date asc` starts with the year 0000 and `date desc` with 9999, 2211 and 2207. It has no order by date.
- `avg_rating desc` is topped by items with 1 to 4 reviews, so there is no order by rating.
- `format` alone is not enough for **Lossless only**: it counts files that are marked private, which are not played ([internet-archive.md](internet-archive.md#found-while-building)), so such a show plays as MP3. 5,286 live shows with FLAC were in `stream_only`, 13 of the 100 most downloaded ones; none of the 15 most downloaded of them had a public FLAC file, and the one of the public domain had none either. Without `stream_only`, all of the 15 most downloaded and the 15 newest matches of each page had one. Check: read `/metadata/<identifier>` of results and look for a `Flac` or `24bit Flac` file that is not `private`.
- The matches that only `Shorten` adds had a public Shorten file: the 15 most downloaded and the 15 newest live ones, and all 10 of the public domain. Check: as above, for `format:"Shorten" AND NOT format:("Flac" OR "24bit Flac") AND NOT collection:stream_only`.

## Testing

All of it is unit tests: the query and the order in `archive-client.test.ts`, the controls in `ArchiveLibrary.test.tsx`, and that a choice stays on its page in `OnlineSources.test.tsx`.

## Not verified

The orders and filters were not run in the app against the real Archive.
