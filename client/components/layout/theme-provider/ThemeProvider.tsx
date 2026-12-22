import { useEffect, useLayoutEffect, useState } from 'react';
import type { ReactNode } from 'react';
import type { ThemeSettings } from '@shared/types/theme';
import { accentTokens, resolveTheme } from '../../../theme';
import type { ReadAccent } from '../../../hooks/use-cover-accent';
import type { UseSystemAccent } from '../../../hooks/use-system-accent-type';
import { useCoverAccent } from '../../../hooks/use-cover-accent';
import { autoAccent, systemAccent } from '../../../constants/theme';
import './ThemeProvider.scss';

interface ThemeProviderProps {
  theme: ThemeSettings;
  /** The setting that stops the motion, which the stylesheets and the spectrum read from the root element */
  reduceMotion: boolean;
  /** The cover of what plays, the accent follows it in the automatic setting */
  cover?: string;
  /** The colour of a cover, which the app reads from the image */
  readAccent: ReadAccent;
  /** The accent colour of the operating system while the flag is on, which the container reads from the host */
  useSystemAccent: UseSystemAccent;
  children: ReactNode;
}

const darkQuery = '(prefers-color-scheme: dark)';

/** Whether the system is dark now, and again whenever it changes */
const useSystemDark = () => {
  const [systemDark, setSystemDark] = useState(() => window.matchMedia(darkQuery).matches);

  useEffect(() => {
    const query = window.matchMedia(darkQuery);
    const update = () => setSystemDark(query.matches);

    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);

  return systemDark;
};

/** The colour to show: the one of the cover or of the system where the setting follows it (none for the default accent, as on a desktop without one), else the colour picked */
const accentOf = (picked: string | undefined, fromCover: string | undefined, fromSystem: string | undefined) => {
  if (picked === autoAccent) return fromCover;
  if (picked === systemAccent) return fromSystem;

  return picked;
};

/** Puts the theme on the root element for the stylesheets (data-theme and the accent properties) and the canvases (the computed style), before the page is painted */
const ThemeProvider = ({ theme: { mode, accent: picked }, reduceMotion, cover, readAccent, useSystemAccent, children }: ThemeProviderProps) => {
  const resolved = resolveTheme(mode, useSystemDark());
  const fromCover = useCoverAccent(cover, picked === autoAccent, readAccent);
  const fromSystem = useSystemAccent(picked === systemAccent);
  const accent = accentOf(picked, fromCover, fromSystem);

  useLayoutEffect(() => {
    const root = document.documentElement;

    root.dataset.theme = resolved;
    Object.entries(accentTokens(accent, resolved)).forEach(([name, value]) => root.style.setProperty(name, value));
  }, [resolved, accent]);

  useLayoutEffect(() => {
    document.documentElement.toggleAttribute('data-reduce-motion', reduceMotion);
  }, [reduceMotion]);

  return children;
};

export default ThemeProvider;
