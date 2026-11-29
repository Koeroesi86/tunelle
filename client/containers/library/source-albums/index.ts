import type { ReactNode } from 'react';
import { connect } from 'react-redux';
import type { Dispatch } from 'redux';
import type { SourceBrowse } from '@shared/schemas/sources';
import type { RootState } from '../../../redux/reducers';
import type { AppAction } from '../../../redux/types';
import { listKey } from '../../../redux/sources/lists';
import AlbumView from '../../../components/library/album-view/AlbumView';
import { serverAlbumActions } from '../item-actions';
import { sourceAlbumActions } from '../source-album';
import { keepSourcePages, loadSourcePage, pagesAhead, unanswered } from '../source-list';

interface OwnProps {
  /** The first page of the list, which says the server and what is listed of it */
  request: SourceBrowse;
  toolbar?: ReactNode;
}

const mapState = (state: RootState, { request }: OwnProps) => ({
  albums: state.sources.lists.albums[listKey(request)] ?? unanswered,
  coverSize: state.uiState.coverSize,
  search: 'query' in request ? request.query || undefined : undefined,
});

const mapDispatch = (dispatch: Dispatch<AppAction>, { request }: OwnProps) => ({
  ...sourceAlbumActions(dispatch),
  loadPage: loadSourcePage(dispatch, request),
  keepPages: keepSourcePages(dispatch, request),
  setCoverSize: (size: number) => dispatch({ type: 'SET_COVER_SIZE', payload: { size } }),
});

export default connect(mapState, mapDispatch, (state, dispatch, { toolbar }: OwnProps) => ({
  ...state,
  ...dispatch,
  pagesAhead,
  sort: undefined,
  toolbar,
  renderActions: serverAlbumActions,
}))(AlbumView);
