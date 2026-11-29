# Favourites of server tracks and albums

A track of a [server](sources.md) is liked from its row in the Songs list and the search of a server, and from Now playing; an album from the corner of its cover and from its page, whose rows have no like button, as on a local album. The app keeps the favourite, the server is not told of it (a starred item of the server is another thing, which is not read or written).

- The key is the kind of the server as the `source` (`subsonic`, `jellyfin`, `plex`), the kind `track` and the path of the track (`<source>:<serverId>:<id>`) as the id. The snapshot is the track, which is all it takes to play it again.
- An album has the kind `album` and its path as the id (`<source>:<serverId>:<albumId>`), as the album id alone is only one on that server. The snapshot is the summary of its tile.
- The tracks of a liked album are asked of the server when it is played or queued (`/source/album`, four at a time for a server). When a server does not answer, "Play all" leaves its albums out and plays the rest.
- Favourites shows both on the Online side, with the stations.
- It is Not available when its server is no longer set up (`missingServerItems` in `electron/library/watch/favourite-availability.ts`). The page loads the favourites again when a server is removed. A server that is added again gets a new id, so the old favourites stay Not available.
- The server is not asked whether it still has the song, as that is a call for each favourite on every load. A song or album the server removed is listed as available and fails when it is played. A server that does not answer is the same.
- A liked album or track of the [Internet Archive](internet-archive.md#items-that-are-gone) is asked about, and is Not available when the item is gone.
- A server track can not be put in a playlist, and is not recorded in the history.
- A track of a followed host has no like button: its path (`remote://…`) names what plays, not a track that can be asked for again.
- A version before this saved a like from Now playing as a `local` track, which showed as Not available. The migration `023` moves it to the source of its server.

## Not verified

Component, unit and migration tests only: nothing was tried against a real server or seen in the running app.
