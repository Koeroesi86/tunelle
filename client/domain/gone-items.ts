import { archiveItemOf } from '@shared/schemas/sources';

/** Whether the path names a track or an album of an item that the Archive no longer has */
export const isGone = (goneItems: string[], path: string) => goneItems.length > 0 && goneItems.includes(archiveItemOf(path) ?? '');
