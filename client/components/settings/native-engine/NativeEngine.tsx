import { useTranslation } from '../../../i18n';
import Switch from '../../ui/switch/Switch';
import style from './NativeEngine.scss';

interface NativeEngineProps {
  enabled: boolean;
  toggle: () => void;
  bitPerfect: boolean;
  toggleBitPerfect: () => void;
}

/** Plays with the native engine in place of Web Audio, which is experimental. See docs/app/native-engine.md */
const NativeEngine = ({ enabled, toggle, bitPerfect, toggleBitPerfect }: NativeEngineProps) => {
  const { t } = useTranslation();

  return (
    <section className={style.nativeEngine}>
      <div className={style.sectionTitle}>
        {t('engine.title')}
        <Switch checked={enabled} label={t('engine.title')} onChange={toggle} />
      </div>
      <div className={style.hint}>{t('engine.hint')}</div>
      {enabled && (
        <>
          <div className={style.sectionTitle}>
            {t('engine.bitPerfect')}
            <Switch checked={bitPerfect} label={t('engine.bitPerfect')} onChange={toggleBitPerfect} />
          </div>
          <div className={style.hint}>{t('engine.bitPerfectHint')}</div>
        </>
      )}
    </section>
  );
};

export default NativeEngine;
