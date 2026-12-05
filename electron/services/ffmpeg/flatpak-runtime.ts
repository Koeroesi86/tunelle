import { isFlatpak } from './is-flatpak';

/** The ffmpeg of the Flatpak runtime: a fixed path, never from the user or from data. See docs/app/custom-ffmpeg.md */
export const runtimeFfmpeg = (): string | undefined => (isFlatpak() ? '/usr/bin/ffmpeg' : undefined);
