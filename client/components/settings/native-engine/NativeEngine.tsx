import { useTranslation } from '../../../i18n';
import Switch from '../../ui/switch/Switch';
import style from './NativeEngine.scss';

interface NativeEngineProps {
  enabled: boolean;
  /** There is no engine to start, so it can not be turned on */
  missing: boolean;
  /** The app is in a Flatpak sandbox, where the output is shared */
  flatpak?: boolean;
  toggle: () => void;
  bitPerfect: boolean;
  toggleBitPerfect: () => void;
}

/** Plays with the native engine in place of Web Audio, which is experimental. See docs/app/native-engine.md */
const NativeEngine = ({ enabled, missing, flatpak = false, toggle, bitPerfect, toggleBitPerfect }: NativeEngineProps) => {
  const { t } = useTranslation();

  return (
    <section className={style.nativeEngine}>
      <div className={style.sectionTitle}>
        {t('engine.title')}
        <Switch checked={enabled} label={t('engine.title')} disabled={missing} onChange={toggle} />
      </div>
      <div className={style.hint}>{t(missing ? 'engine.missing' : 'engine.hint')}</div>
      {enabled && (
        <>
          <div className={style.sectionTitle}>
            {t('engine.bitPerfect')}
            <Switch checked={bitPerfect} label={t('engine.bitPerfect')} onChange={toggleBitPerfect} />
          </div>
          <div className={style.hint}>{t('engine.bitPerfectHint')}</div>
          {flatpak && <div className={style.hint}>{t('engine.flatpakHint')}</div>}
        </>
      )}
    </section>
  );
};

export default NativeEngine;
