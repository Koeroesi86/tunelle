import { decodePercent } from '../files/decode-percent';
import type { ParsedEntry, ParsedPlaylist } from './playlist-types';

const namedEntities: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

const decodeEntities = (text: string) =>
  text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, entity: string) => {
    if (!entity.startsWith('#')) return Object.hasOwn(namedEntities, entity) ? namedEntities[entity] : match;

    const code = entity[1]?.toLowerCase() === 'x' ? parseInt(entity.slice(2), 16) : Number(entity.slice(1));
    return Number.isInteger(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
  });

/** Split at the ends, not matched from the starts: a start that is never closed would be searched to the end of the text, each time */
const unwrapCdata = (value: string) =>
  value
    .split(']]>')
    .map((part, index, parts) => {
      if (index === parts.length - 1) return part;
      const [before, ...cdata] = part.split('<![CDATA[');
      return cdata.length ? before + cdata.join('<![CDATA[').replace(/&/g, '&amp;') : `${part}]]>`;
    })
    .join('');

const textOf = (value: string) => decodeEntities(unwrapCdata(value)).trim();

/** A comment, or a tag of an element that is read. The attributes hold no `<`, so a tag without its `>` is given up at the next one */
const tokenPattern = /<!--|<(\/?)(trackList|track|title|location|creator|album|duration)(?=[\s>])[^<>]*>/gi;

interface Tag {
  name: string;
  closing: boolean;
  start: number;
  end: number;
}

/** Where the comment that starts at a position ends, 0 for one that is never closed, which is none. Asked in the order of the text, and not again after such a one */
const commentEnds = (text: string) => {
  let closes = true;

  return (start: number) => {
    if (!closes) return 0;
    const end = text.indexOf('-->', start + '<!--'.length);
    closes = end >= 0;
    return closes ? end + '-->'.length : 0;
  };
};

/** The tags in one pass, without the ones in a comment */
const readTags = (text: string) => {
  const endOfComment = commentEnds(text);
  let skippedTo = 0;

  return [...text.matchAll(tokenPattern)].flatMap(({ 0: token, 1: slash, 2: name, index }): Tag[] => {
    if (index < skippedTo) return [];
    if (name) return [{ name: name.toLowerCase(), closing: slash === '/', start: index, end: index + token.length }];
    skippedTo = endOfComment(index);
    return [];
  });
};

/** The elements of a name, each from an opening tag to the first closing one, with the tags between. In one pass, however many are never closed */
const elementsOf = (tags: Tag[], name: string) => {
  const elements: { from: number; to: number; tags: Tag[] }[] = [];
  let opened: number | undefined;

  tags.forEach((tag, index) => {
    if (tag.name !== name) return;
    if (!tag.closing) {
      opened ??= index;
      return;
    }
    if (opened === undefined) return;
    elements.push({ from: tags[opened].end, to: tag.start, tags: tags.slice(opened + 1, index) });
    opened = undefined;
  });

  return elements;
};

/** The text of the first element of that name among the tags, undefined when there is none or it is empty */
const childText = (text: string, tags: Tag[], name: string) => {
  const [found] = elementsOf(tags, name);
  return found ? textOf(text.slice(found.from, found.to)) || undefined : undefined;
};

/** An address with a scheme is read as one where it is resolved, which a drive (`C:`) is not: any other location is a relative reference, encoded as one */
const readLocation = (location: string) => (/^[a-z][a-z0-9+.-]+:/i.test(location) ? location : decodePercent(location));

const toEntry = (text: string, tags: Tag[]): ParsedEntry[] => {
  const written = childText(text, tags, 'location');
  const location = written === undefined ? undefined : readLocation(written);
  const milliseconds = Number(childText(text, tags, 'duration'));
  const duration = milliseconds > 0 && Number.isFinite(milliseconds) ? milliseconds / 1000 : undefined;
  const [title, artist, album] = ['title', 'creator', 'album'].map((name) => childText(text, tags, name));

  return location ? [{ location, title, artist, album, duration }] : [];
};

/** XSPF: the title of the playlist is the one before the track list, a track is a `track` element with its `location` (a URI), `title`, `creator`, `album` and `duration` in milliseconds */
export const parseXspf = (text: string): ParsedPlaylist => {
  const tags = readTags(text);
  const trackListAt = tags.findIndex(({ name, closing }) => name === 'tracklist' && !closing);
  const head = trackListAt < 0 ? tags : tags.slice(0, trackListAt);

  return { title: childText(text, head, 'title'), entries: elementsOf(tags, 'track').flatMap((track) => toEntry(text, track.tags)) };
};
