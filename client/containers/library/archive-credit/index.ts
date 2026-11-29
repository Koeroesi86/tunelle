import { connect } from 'react-redux';
import type { Dispatch } from 'redux';
import type { AppAction } from '../../../redux/types';
import { fetchArchiveCredit } from '../../../services/library-api';
import ArchiveCredit from '../../../components/library/archive-credit/ArchiveCredit';

const mapDispatch = (dispatch: Dispatch<AppAction>) => ({
  loadCredit: fetchArchiveCredit,
  openPage: (identifier: string) => dispatch({ type: 'OPEN_ARCHIVE_PAGE', payload: { identifier } }),
});

export default connect(null, mapDispatch)(ArchiveCredit);
