-- MP4 AAC was stored as the parser names it, which no decoder is looked up by, so it did not play (docs/app/decoder-formats.md).
UPDATE library SET codec = 'AAC' WHERE codec = 'MPEG-4/AAC';
