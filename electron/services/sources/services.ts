import { createArchiveClient } from './archive-client';

/** The online sources that need no server of the user: a client each, by the name that stands in their paths where a server has its id. See docs/app/sources.md */
export const createServices = (userAgent: string) => {
  const archive = createArchiveClient(userAgent);

  return { archive, players: new Map([['archive', archive]]) };
};
