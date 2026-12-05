/** The libavcodec version that FFmpeg 6.1 has (Ubuntu 24.04): read from the library, so that a nightly build counts */
const minimumLibavcodec = { major: 60, minor: 31 };

export interface FfmpegVersion {
  /** The number that `-version` names, or the first word of a build that has none */
  version: string;
  libavcodec: { major: number; minor: number } | undefined;
}

/** The program version and the libavcodec version of `-version` */
export const parseVersion = (output: string): FfmpegVersion => {
  const version = /^\w+ version (\S+)/m.exec(output)?.[1] ?? '';
  const library = /^libavcodec\s+(\d+)\.\s*(\d+)\./m.exec(output);
  return { version, libavcodec: library ? { major: Number(library[1]), minor: Number(library[2]) } : undefined };
};

export const isNewEnough = ({ libavcodec }: FfmpegVersion) =>
  libavcodec !== undefined &&
  (libavcodec.major > minimumLibavcodec.major || (libavcodec.major === minimumLibavcodec.major && libavcodec.minor >= minimumLibavcodec.minor));

/** The names of a list that has a header, a line of dashes and then a flags column and a name column (`-decoders`, `-encoders`, `-demuxers`, `-muxers`); a name of several (`mov,mp4`) is each of them */
export const parseNames = (output: string): string[] =>
  output
    .split('\n')
    .slice(output.split('\n').findIndex((line) => /^\s*-+\s*$/.test(line)) + 1)
    .map((line) => line.trim().split(/\s+/)[1])
    .filter((name) => name !== undefined && name !== '=')
    .flatMap((name) => name.split(','));

/** The protocols that `-protocols` lists under `Input:` */
export const parseInputProtocols = (output: string): string[] =>
  output
    .split(/Output:/)[0]
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !line.endsWith(':'));
