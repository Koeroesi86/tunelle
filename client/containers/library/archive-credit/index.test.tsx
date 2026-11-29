import { describe, expect, it, vi } from 'vitest';
import View from '../../../components/library/archive-credit/ArchiveCredit';
import { fetchArchiveCredit } from '../../../services/library-api';
import { propsOf, renderContainer } from '../../../test/render-container';
import Container from './index';

vi.mock('../../../components/library/archive-credit/ArchiveCredit', () => ({ default: vi.fn(() => null) }));

describe('the container of ArchiveCredit', () => {
  it('loads the credit from the app and asks it to open a page of the Archive', () => {
    const { sent } = renderContainer(<Container path="archive:show" />);

    propsOf(View).openPage('show');

    expect(propsOf(View).loadCredit).toBe(fetchArchiveCredit);
    expect(sent()).toEqual([{ type: 'OPEN_ARCHIVE_PAGE', payload: { identifier: 'show' } }]);
  });
});
