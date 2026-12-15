-- A file that the scan read and whose codec does not play, with its stat: a scan does not read it again until it changes, or until its codec plays (docs/app/supported-formats.md).
CREATE TABLE unplayable_files (
  path TEXT PRIMARY KEY NOT NULL,
  fileModified INTEGER NOT NULL,
  fileSize INTEGER NOT NULL,
  codec TEXT NOT NULL
);
