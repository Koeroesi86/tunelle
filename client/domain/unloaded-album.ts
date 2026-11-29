import type { Album, AlbumSummary } from '@shared/types/library';

/** An album as its page shows it before, or without, an answer with its tracks */
export const unloadedAlbum = ({ trackCount: _trackCount, ...album }: AlbumSummary): Album => ({ ...album, tracks: [] });
