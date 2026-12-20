# Radio station health

A station is marked, never blocked: an outage is often over minutes later, and the check of the directory is made from another network.

- **Did not play the last time:** the radio list marks a station after `RADIO_STREAM_FAILED` and clears the mark on `RADIO_STREAM_RATE`, which is read from the audio. It is kept for one run of the app (`failed` of the radio state).
- **Did not answer when checked:** after a search the main process probes the stations of the page, 6 at a time, and sends `RADIO_PROBED` after each batch (`probe-stations.ts`). A station answers when it sends bytes within 8 s and they are not an HTML page. Nothing is decoded, so a station that answers can still fail to play. An answer is kept for 10 minutes; a new search ends the probing, a next page does not.
- **The directory cannot reach it:** `lastcheckok: 0` of the directory, shown on the liked and the recently played stations (`broken` of a `RadioStation`). Searches send `hidebroken=true`, so their results never have it, while a lookup by uuid returns such stations (checked against the public directory on 2026-12-20). The flag is read again with the availability of the items and is not taken from the stored snapshot.

A probe uses `url_resolved` of the search answer, never `/json/url`, which counts a click of the station. A station without that address (a fake directory of the tests) is not probed.

A probe of 60 popular stations of the public directory on 2026-12-20 took 36 s and marked 6. One of them, `stream.regenbogen.de`, sends audio to curl but ends its header lines without a CR, which the parser of Node refuses (`HPE_CR_EXPECTED`), so the app can not play it either: the probe and the player open a stream the same way (`openUpstream`).
