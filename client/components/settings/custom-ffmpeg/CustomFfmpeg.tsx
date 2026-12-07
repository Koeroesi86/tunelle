import { useEffect, useState } from 'react';
import type { DetectedFfmpeg, FfmpegStatus } from '@shared/ffmpeg/schema';
import Switch from '../../ui/switch/Switch';
import { useTranslation } from '../../../i18n';
import { customFfmpegId } from './custom-ffmpeg-id';
import style from './CustomFfmpeg.scss';

/** The custom ffmpeg: the chosen program and whether it is used, what it adds, and what fell back or failed since it was chosen. See docs/app/custom-ffmpeg.md */
export interface CustomFfmpegProps {
  status: FfmpegStatus | undefined;
  detected: DetectedFfmpeg[] | undefined;
  /** The search could not look at the host: the command that allows it */
  hostCommand?: string;
  detect: () => void;
  chooseDetected: (index: number) => void;
  choose: () => void;
  reset: () => void;
  clearRecords: () => void;
  setRuntime: (enabled: boolean) => void;
  openDownload: () => void;
  /** The main process puts the permission command on the clipboard */
  copyCommand: () => void;
}

/** In a Flatpak the status carries the runtime; a package manager of the host does not help there */
const installKey = (flatpak: boolean) => {
  if (flatpak) return 'ffmpeg.install.flatpak';
  if (navigator.userAgent.includes('Windows')) return 'ffmpeg.install.windows';
  return navigator.userAgent.includes('Macintosh') ? 'ffmpeg.install.mac' : 'ffmpeg.install.linux';
};

/** More decoders than this are folded behind their count */
const inlineDecoders = 8;

const CustomFfmpeg = ({
  status,
  detected,
  hostCommand,
  detect,
  chooseDetected,
  choose,
  reset,
  clearRecords,
  setRuntime,
  openDownload,
  copyCommand,
}: CustomFfmpegProps) => {
  const { t } = useTranslation();
  const [dismissed, setDismissed] = useState(false);
  const [copied, setCopied] = useState(false);
  const searchWanted = status !== undefined && !status.path && detected === undefined;

  useEffect(() => {
    if (searchWanted) detect();
  }, [searchWanted, detect]);

  const copy = () => {
    copyCommand();
    setCopied(true);
  };

  if (!status) return null;

  // the first usable program that adds a decoder is offered, while nothing is chosen
  const suggestedIndex =
    status.path || dismissed ? -1 : (detected ?? []).findIndex(({ usable: foundUsable, added: foundAdded }) => foundUsable && foundAdded.length > 0);
  const suggested = detected?.[suggestedIndex];
  // the list was made before the choice, so the chosen program is still in it; the number of an entry is its place in the list of the main process
  const others = (detected ?? [])
    .map((entry, index) => ({ entry, index }))
    .filter(({ entry, index }) => entry.path !== status.path && index !== suggestedIndex);

  const { path, version, usable, reason, detail, added, records, runtime, fromEnvironment, store } = status;
  const addedText = (decoders: string[]) => (decoders.length > 0 ? t('ffmpeg.added', { decoders: decoders.join(', ') }) : t('ffmpeg.addedNone'));
  const addedBlock = (decoders: string[]) =>
    decoders.length <= inlineDecoders ? (
      <div className={style.line}>{addedText(decoders)}</div>
    ) : (
      <details className={style.decoders}>
        <summary>{t('ffmpeg.addedCount', { count: decoders.length })}</summary>
        <ul className={style.chips}>
          {decoders.map((decoder) => (
            <li key={decoder}>{decoder}</li>
          ))}
        </ul>
      </details>
    );
  const copyButton = () => (
    <div className={style.buttons}>
      <button className={style.action} onClick={copy}>
        {t(copied ? 'ffmpeg.copied' : 'ffmpeg.copy')}
      </button>
    </div>
  );
  const unusableText = (why: NonNullable<FfmpegStatus['reason']>, whyDetail = '') =>
    t('ffmpeg.unusable', { reason: t(`ffmpeg.reason.${why}`, { detail: whyDetail }) });
  const nothingFound = !hostCommand && detected?.length === 0;
  // a chosen program of the host already says it above
  const hostNotSearched = path && reason === 'noHostAccess' ? undefined : hostCommand;

  return (
    <section id={customFfmpegId} className={style.customFfmpeg} aria-label={t('ffmpeg.title')}>
      <div className={style.sectionTitle}>{t('ffmpeg.title')}</div>
      <div className={style.description}>{t('ffmpeg.description')}</div>

      {suggested && (
        <div className={style.suggestion} role="group" aria-label={t('ffmpeg.suggest.title')}>
          <div className={style.rowTitle}>{t('ffmpeg.suggest.title')}</div>
          <div className={style.itemText}>{t('ffmpeg.suggest.body', { path: suggested.path })}</div>
          {addedBlock(suggested.added)}
          <div className={style.buttons}>
            <button className={style.primary} onClick={() => chooseDetected(suggestedIndex)} aria-label={t('ffmpeg.useDetectedFor', { path: suggested.path })}>
              {t('ffmpeg.suggest.use')}
            </button>
            <button className={style.quiet} onClick={() => setDismissed(true)}>
              {t('ffmpeg.suggest.dismiss')}
            </button>
          </div>
        </div>
      )}

      <div className={style.group}>
        {!path && <div className={style.line}>{t('ffmpeg.bundled')}</div>}
        {path && <div className={style.path}>{t('ffmpeg.path', { path })}</div>}
        {version && <div className={style.line}>{t('ffmpeg.version', { version })}</div>}
        {fromEnvironment && <div className={style.line}>{t('ffmpeg.fromEnvironment')}</div>}
        {path && usable && <div className={style.ok}>{t('ffmpeg.usable')}</div>}
        {path && !usable && reason && <div className={style.problem}>{unusableText(reason, detail)}</div>}
        {path && !usable && reason === 'noHostAccess' && detail && copyButton()}
        {path && usable && addedBlock(added)}
      </div>

      <div className={style.buttons}>
        <button className={style.action} onClick={choose}>
          {t('ffmpeg.choose')}
        </button>
        <button className={style.action} onClick={detect}>
          {t('ffmpeg.detect')}
        </button>
        {path && !fromEnvironment && (
          <button className={style.quiet} onClick={reset}>
            {t('ffmpeg.reset')}
          </button>
        )}
      </div>

      {nothingFound && <div className={style.line}>{t('ffmpeg.detectedNone')}</div>}
      {hostNotSearched && (
        <div className={style.group}>
          <div className={style.problem}>{t('ffmpeg.hostNotSearched', { command: hostNotSearched })}</div>
          {copyButton()}
        </div>
      )}
      {nothingFound && !path && !store && (
        <div className={style.suggestion}>
          <div className={style.rowTitle}>{t('ffmpeg.install.title')}</div>
          <div className={style.itemText}>{t(installKey(runtime !== undefined))}</div>
          {runtime && copyButton()}
          <div className={style.itemText}>{t('ffmpeg.install.after')}</div>
          <div className={style.buttons}>
            <button className={style.action} onClick={openDownload}>
              {t('ffmpeg.install.download')}
            </button>
            <button className={style.action} onClick={detect}>
              {t('ffmpeg.detect')}
            </button>
          </div>
        </div>
      )}
      {others.length > 0 && (
        <ul className={style.list}>
          {others.map(({ entry: { path: found, version: foundVersion, usable: foundUsable, reason: foundReason, added: foundAdded }, index }) => (
            <li key={found} className={style.item}>
              <div className={style.itemBody}>
                <div className={style.itemText}>
                  {t('ffmpeg.path', { path: found })}
                  {foundVersion && ` · ${t('ffmpeg.version', { version: foundVersion })}`}
                  {!foundUsable && foundReason && ` · ${unusableText(foundReason)}`}
                </div>
                {foundUsable && addedBlock(foundAdded)}
              </div>
              {foundUsable && (
                <button className={style.action} onClick={() => chooseDetected(index)} aria-label={t('ffmpeg.useDetectedFor', { path: found })}>
                  {t('ffmpeg.useDetected')}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      {runtime && (
        <div className={style.group}>
          <div className={style.row}>
            <div className={style.rowTitle}>{t('ffmpeg.runtime.title')}</div>
            <Switch checked={runtime.enabled} label={t('ffmpeg.runtime.use')} onChange={setRuntime} />
          </div>
          <div className={style.line}>{t('ffmpeg.runtime.use')}</div>
          {runtime.enabled && runtime.version && <div className={style.line}>{t('ffmpeg.version', { version: runtime.version })}</div>}
          {runtime.enabled && !runtime.usable && runtime.reason && <div className={style.problem}>{unusableText(runtime.reason)}</div>}
          {runtime.enabled && runtime.usable && addedBlock(runtime.added)}
        </div>
      )}

      {records.length > 0 && (
        <div className={style.group}>
          <div className={style.row}>
            <div className={style.rowTitle}>{t('ffmpeg.records')}</div>
            <button className={style.quiet} onClick={clearRecords}>
              {t('ffmpeg.clear')}
            </button>
          </div>
          {records.map(({ codec, kind, count, tracks, lastError }) => (
            <div key={`${kind}-${codec}`} className={style.line}>
              {t(`ffmpeg.record.${kind}`, { codec, count, error: lastError ?? '' })} {t('ffmpeg.record.tracks', { tracks: tracks.join(', ') })}
            </div>
          ))}
        </div>
      )}
    </section>
  );
};

export default CustomFfmpeg;
