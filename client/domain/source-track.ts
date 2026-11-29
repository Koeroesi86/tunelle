import { sourcePathSchema } from '@shared/schemas/sources';

/** Whether a track is one of an online source (`subsonic:<serverId>:<id>`, `archive:<id>`), which plays through the local protocol */
export const isSourcePath = (path: string) => sourcePathSchema.safeParse(path).success;

export const isArchivePath = (path: string | undefined) => sourcePathSchema.safeParse(path).data?.source === 'archive';
