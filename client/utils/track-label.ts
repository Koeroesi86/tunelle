import type { Track } from '@shared/types/library';

export const fileNameOf = (path: string) => path.split(/[\\/]/).pop() ?? path;

/** What names a track in the buttons of its row: its title, or the name of its file when it has none */
export const trackLabel = ({ title, path }: Pick<Track, 'title' | 'path'>) => title || fileNameOf(path);
