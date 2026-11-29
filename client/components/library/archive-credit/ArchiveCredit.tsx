import { useEffect, useState } from 'react';
import { archiveIdSchema, sourcePathSchema } from '@shared/schemas/sources';
import type { ArchiveCredit as Credit } from '@shared/schemas/sources';
import { useTranslation } from '../../../i18n';
import { toPlainText } from '../../../utils/plain-text';
import style from './ArchiveCredit.scss';

interface ArchiveCreditProps {
  /** The path of the album, which names the item */
  path: string;
  loadCredit: (path: string) => Promise<Credit>;
  /** Opens the page of an item or of a collection on archive.org, in the browser */
  openPage: (identifier: string) => void;
}

/** Where an item of the Internet Archive is from, with a link to its page, and for a live show the rights notice of its band. See docs/app/internet-archive.md */
const ArchiveCredit = ({ path, loadCredit, openPage }: ArchiveCreditProps) => {
  const { t } = useTranslation();
  const [loaded, setLoaded] = useState<{ path: string; credit?: Credit } | undefined>(undefined);
  const identifier = archiveIdSchema.safeParse(sourcePathSchema.safeParse(path).data?.id).data?.identifier;
  const answer = loaded?.path === path ? loaded : undefined;
  const collection = answer?.credit?.collection;

  useEffect(() => {
    loadCredit(path)
      .then((credit) => setLoaded({ path, credit }))
      .catch((error) => {
        console.error(error);
        setLoaded({ path });
      });
  }, [path]);

  if (!identifier) return null;

  return (
    <div className={style.archiveCredit}>
      <p>{t('archive.credit')}</p>
      <button type="button" onClick={() => openPage(identifier)}>
        {t('archive.openItem')}
      </button>
      {answer && !answer.credit && <p role="alert">{t('archive.creditFailed')}</p>}
      {collection?.notice && (
        <>
          <h2>{t('archive.rights', { name: collection.name })}</h2>
          <p className={style.notice}>{toPlainText(collection.notice)}</p>
        </>
      )}
      {collection && (
        <button type="button" onClick={() => openPage(collection.identifier)}>
          {t('archive.openCollection', { name: collection.name })}
        </button>
      )}
    </div>
  );
};

export default ArchiveCredit;
