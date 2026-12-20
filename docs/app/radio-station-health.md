# Radio station health

A station is marked, never blocked: an outage is often over minutes later, and the check of the directory is made from another network.

- **Did not play the last time:** the radio list marks a station after `RADIO_STREAM_FAILED` and clears the mark on `RADIO_STREAM_RATE`, which is read from the audio. It is kept for one run of the app (`failed` of the radio state).
- **The directory cannot reach it:** `lastcheckok: 0` of the directory, shown on the liked and the recently played stations (`broken` of a `RadioStation`). Searches send `hidebroken=true`, so their results never have it, while a lookup by uuid returns such stations (checked against the public directory on 2026-12-20). The flag is read again with the availability of the items and is not taken from the stored snapshot.

The app does not probe stations: that opens connections to the servers of others, and `/json/url` counts as a click of the station.
