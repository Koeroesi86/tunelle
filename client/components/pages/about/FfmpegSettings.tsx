import type { FfmpegStatus } from '@shared/ffmpeg/schema';
import { useTranslation } from '../../../i18n';
import style from './About.scss';

/** The custom ffmpeg: the chosen program and whether it is used, what it adds, and what fell back or failed since it was chosen. See docs/app/custom-ffmpeg.md */
export interface FfmpegSettingsProps {
  status: FfmpegStatus | undefined;
  choose: () => void;
  reset: () => void;
  clearRecords: () => void;
  setRuntime: (enabled: boolean) => void;
}

const FfmpegSettings = ({ status, choose, reset, clearRecords, setRuntime }: FfmpegSettingsProps) => {
  const { t } = useTranslation();

  if (!status) return null;

  const { path, version, usable, reason, detail, added, records, runtime, fromEnvironment } = status;

  return (
    <section className={style.ffmpeg} aria-label={t('ffmpeg.title')}>
      <div className={style.automaticTitle}>{t('ffmpeg.title')}</div>
      <div className={style.status}>{t('ffmpeg.description')}</div>
      {!path && <div className={style.status}>{t('ffmpeg.bundled')}</div>}
      {path && <div className={style.status}>{t('ffmpeg.path', { path })}</div>}
      {version && <div className={style.status}>{t('ffmpeg.version', { version })}</div>}
      {fromEnvironment && <div className={style.status}>{t('ffmpeg.fromEnvironment')}</div>}
      {path && usable && <div className={style.status}>{t('ffmpeg.usable')}</div>}
      {path && !usable && reason && (
        <div className={style.status}>{t('ffmpeg.unusable', { reason: t(`ffmpeg.reason.${reason}`, { detail: detail ?? '' }) })}</div>
      )}
      {path && usable && <div className={style.status}>{added.length > 0 ? t('ffmpeg.added', { decoders: added.join(', ') }) : t('ffmpeg.addedNone')}</div>}
      {runtime && (
        <>
          <div className={style.automaticTitle}>{t('ffmpeg.runtime.title')}</div>
          <label className={style.status}>
            <input type="checkbox" checked={runtime.enabled} onChange={(event) => setRuntime(event.target.checked)} /> {t('ffmpeg.runtime.use')}
          </label>
          {runtime.enabled && runtime.version && <div className={style.status}>{t('ffmpeg.version', { version: runtime.version })}</div>}
          {runtime.enabled && !runtime.usable && runtime.reason && (
            <div className={style.status}>{t('ffmpeg.unusable', { reason: t(`ffmpeg.reason.${runtime.reason}`, { detail: '' }) })}</div>
          )}
          {runtime.enabled && runtime.usable && (
            <div className={style.status}>{runtime.added.length > 0 ? t('ffmpeg.added', { decoders: runtime.added.join(', ') }) : t('ffmpeg.addedNone')}</div>
          )}
        </>
      )}
      {records.length > 0 && <div className={style.automaticTitle}>{t('ffmpeg.records')}</div>}
      {records.map(({ codec, kind, count, tracks, lastError }) => (
        <div key={`${kind}-${codec}`} className={style.status}>
          {t(`ffmpeg.record.${kind}`, { codec, count, error: lastError ?? '' })} {t('ffmpeg.record.tracks', { tracks: tracks.join(', ') })}
        </div>
      ))}
      <div className={style.buttons}>
        <button className={style.action} onClick={choose}>
          {t('ffmpeg.choose')}
        </button>
        {path && !fromEnvironment && (
          <button className={style.action} onClick={reset}>
            {t('ffmpeg.reset')}
          </button>
        )}
        {records.length > 0 && (
          <button className={style.action} onClick={clearRecords}>
            {t('ffmpeg.clear')}
          </button>
        )}
      </div>
    </section>
  );
};

export default FfmpegSettings;
