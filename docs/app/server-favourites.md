# Favourites of server tracks

A track of a [server](sources.md) is liked from its row in the Songs and track lists of a server, and from Now playing. The app keeps the favourite, the server is not told of it (a starred item of the server is another thing, which is not read or written).

- The key is the kind of the server as the `source` (`subsonic`, `jellyfin`, `plex`), the kind `track` and the path of the track (`<source>:<serverId>:<id>`) as the id. The snapshot is the track, which is all it takes to play it again.
- Favourites shows it on the Online side, with the stations.
- It is Not available when its server is no longer set up (`missingServerTracks` in `electron/library/watch/favourite-availability.ts`). The page loads the favourites again when a server is removed. A server that is added again gets a new id, so the old favourites stay Not available.
- The server is not asked whether it still has the song, as that is a call for each favourite on every load. A song the server removed is listed as available and fails when it is played. A server that does not answer is the same.
- A server track can not be put in a playlist, and is not recorded in the history.
- A track of a followed host has no like button: its path (`remote://…`) names what plays, not a track that can be asked for again.
- A version before this saved a like from Now playing as a `local` track, which showed as Not available. The migration `023` moves it to the source of its server.

## Not verified

Component, unit and migration tests only: nothing was tried against a real server or seen in the running app.
