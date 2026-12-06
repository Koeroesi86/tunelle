import { useState } from 'react';
import { useTranslation } from '../../../i18n';
import style from './MissingDecodersNotice.scss';

interface MissingDecodersNoticeProps {
  /** The codecs of the library that no decoder plays */
  codecs: string[];
  openSettings: () => void;
}

/** Tells outside the settings that tracks of the library cannot be played for want of an ffmpeg, and goes to where one is set up. It comes back at the next start. See docs/app/custom-ffmpeg.md */
const MissingDecodersNotice = ({ codecs, openSettings }: MissingDecodersNoticeProps) => {
  const { t } = useTranslation();
  const [dismissed, setDismissed] = useState(false);

  if (codecs.length === 0 || dismissed) return null;

  return (
    <div className={style.notice} role="status">
      <span className={style.message}>{t('ffmpeg.notice.message', { codecs: codecs.join(', ') })}</span>
      <button className={style.action} onClick={openSettings}>
        {t('ffmpeg.notice.action')}
      </button>
      <button className={style.quiet} onClick={() => setDismissed(true)}>
        {t('ffmpeg.notice.dismiss')}
      </button>
    </div>
  );
};

export default MissingDecodersNotice;
