import { app } from 'electron';
import { appendFileSync, closeSync, fstatSync, mkdirSync, openSync, readdirSync, rmSync } from 'fs';
import { join } from 'path';
import { format } from 'util';

const keptDays = 3;
const maxFileSize = 2 * 1024 * 1024;
const maxEntryLength = 8000;
const millisecondsOfDay = 24 * 60 * 60 * 1000;
const fileDay = /^errors-(\d{4}-\d{2}-\d{2})\.log$/;
const secrets = /((?:plex-token|emby-token|api_?key|token|password)["']?\s*[=:]\s*["']?)[^&\s"',}]+/gi;
const urlCredentials = /(\/\/)[^/\s:@]+:[^/\s@]+@/g;

const dayOf = (time: number) => new Date(time).toISOString().slice(0, 10);

const redact = (text: string) => text.replace(secrets, '$1***').replace(urlCredentials, '$1***@');

const removeOldFiles = (folder: string) => {
  const oldest = dayOf(Date.now() - (keptDays - 1) * millisecondsOfDay);
  readdirSync(folder)
    .filter((name) => (fileDay.exec(name)?.[1] ?? oldest) < oldest)
    .forEach((name) => rmSync(join(folder, name), { force: true }));
};

const appendTo = (file: number, folder: string, entry: string) => {
  const { size } = fstatSync(file);
  if (size >= maxFileSize) return;

  appendFileSync(file, entry);
  // the app can run for days, so old files also go when a new one starts
  if (size === 0) removeOldFiles(folder);
};

const append = (folder: string, entry: string) => {
  mkdirSync(folder, { recursive: true });
  // one handle for the size and the write, so the file can not change in between
  const file = openSync(join(folder, `errors-${dayOf(Date.now())}.log`), 'a');
  try {
    appendTo(file, folder, entry);
  } finally {
    closeSync(file);
  }
};

/** Keeps the errors and warnings of the main process and of the pages in daily files. See docs/app/error-logs.md */
export const startErrorLog = (appDataPath: string) => {
  const folder = join(appDataPath, 'logs');
  const write = (source: 'main' | 'page', level: string, message: string) => {
    const entry = `${new Date().toISOString()} [${source}] ${level}: ${redact(message).slice(0, maxEntryLength)}\n`;
    // a log that cannot be written must not stop the app, nor log that about itself
    try {
      append(folder, entry);
    } catch {
      return;
    }
  };
  const keep = (level: 'error' | 'warn') => {
    const print = console[level].bind(console);
    console[level] = (...values: unknown[]) => {
      print(...values);
      write('main', level, format(...values));
    };
  };

  keep('error');
  keep('warn');
  // the monitor leaves what Electron does with an uncaught exception as it is
  process.on('uncaughtExceptionMonitor', (error) => write('main', 'uncaught', format(error)));
  process.on('unhandledRejection', (reason) => console.error('Unhandled rejection', reason));
  app.on('child-process-gone', (_, { type, name, reason, exitCode }) => {
    if (reason === 'clean-exit') return;

    console.error(`The ${type} process ${name ?? ''} is gone: ${reason} (${exitCode})`);
  });
  app.on('web-contents-created', (_, contents) => {
    contents.on('preload-error', (_event, path, error) => console.error(`The preload ${path} failed`, error));
    // Chromium writes uncaught errors and rejections of a page to its console too
    contents.on('console-message', ({ level, message, sourceId, lineNumber }) => {
      if (level !== 'error' && level !== 'warning') return;

      write('page', level, `${message} (${sourceId}:${lineNumber})`);
    });
  });
};
