import type { ComponentProps } from 'react';
import { connect } from 'react-redux';
import type { RootState } from '../../../redux/reducers';
import ArchiveLibrary from '../../../components/pages/archive-library/ArchiveLibrary';
import SourceAlbums from '../../library/source-albums';

const renderAlbums: ComponentProps<typeof ArchiveLibrary>['renderAlbums'] = (request) => <SourceAlbums request={request} />;

const mapState = ({ sources }: RootState) => ({ browsed: sources.browsed });

export default connect(mapState, null, (state) => ({ ...state, renderAlbums }))(ArchiveLibrary);
