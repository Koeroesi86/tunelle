import type { Reducer } from 'redux';
import { isAppAction } from '../types';

const none: Record<string, string[]> = {};

/** The codecs of the library that no decoder plays, with the ffmpeg decoders that would; their tracks stay in the library and are marked */
const reducer: Reducer<Record<string, string[]>> = (state = none, action) => {
  if (!isAppAction(action) || action.type !== 'MISSING_DECODERS') return state;

  const { codecs } = action.payload;
  const known = Object.keys(state);
  // asked again at each change of the binary, an unchanged answer keeps what is shown as it is
  return known.length === Object.keys(codecs).length && known.every((codec) => codecs[codec]?.join() === state[codec].join()) ? state : codecs;
};

export default reducer;
