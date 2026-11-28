-- The depth and the rate of ALAC are read from the file itself now: a scan skips a file with the time and size it stored, so these are forgotten once (docs/app/decoder-formats.md).
UPDATE library SET fileModified = NULL WHERE codec = 'ALAC';
