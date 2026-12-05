/** Whether the app runs in a Flatpak sandbox: the one test of it (the updater, which passes its environment, and the runtime's ffmpeg use it) */
export const isFlatpak = (env: NodeJS.ProcessEnv = process.env): boolean => Boolean(env.FLATPAK_ID);
