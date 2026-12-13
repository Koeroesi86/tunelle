import { useEffect, useRef } from 'react';
import { silentWav } from '../audio/silent-wav';

/**
 * The media controls of macOS and Windows come with a media element that plays, which the native engine does not have:
 * a silent one plays and pauses with it. Linux has its own MPRIS service. See docs/app/native-engine.md
 */
export const useSilentMediaSession = (isPlaying: boolean, enabled: boolean) => {
  const element = useRef<HTMLAudioElement | undefined>(undefined);
  const length = useRef(Infinity);

  useEffect(() => {
    if (!enabled) return;

    const url = URL.createObjectURL(silentWav());
    const audio = new Audio(url);
    audio.loop = true;
    element.current = audio;
    return () => {
      audio.pause();
      element.current = undefined;
      URL.revokeObjectURL(url);
    };
  }, []);

  useEffect(() => {
    if (!isPlaying) return element.current?.pause();

    element.current?.play().catch((err) => console.error(err));
  }, [isPlaying]);

  return {
    /** The length of the track, none for a station */
    loaded: (duration = Infinity) => {
      length.current = duration;
    },
    /** Without this the controls would show the time of the silent element */
    position: (seconds: number) => {
      if (element.current) navigator.mediaSession?.setPositionState({ duration: length.current, position: Math.min(seconds, length.current) });
    },
  };
};
