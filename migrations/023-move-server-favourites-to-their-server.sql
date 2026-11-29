-- a track of a server that was liked before server favourites was saved as a local one, and showed as not available
UPDATE favourites
SET source = substr(id, 1, instr(id, ':') - 1)
WHERE source = 'local' AND kind = 'track' AND (id LIKE 'subsonic:%' OR id LIKE 'jellyfin:%' OR id LIKE 'plex:%');
