const binCount = 1024;
/** The bars are drawn 30 times a second, and two of them can be on screen */
const askEvery = 1000 / 30;

/** Stands in for the analyser of the audio context while the native engine plays: it gives the bins that came last and asks for the next */
export const createEngineSpectrum = (ask: () => void) => {
  const bins = new Uint8Array(binCount);
  let asked = 0;

  return {
    analyser: {
      frequencyBinCount: binCount,
      getByteFrequencyData: (into: Uint8Array) => {
        into.set(bins);
        if (Date.now() - asked < askEvery) return;

        asked = Date.now();
        ask();
      },
    },
    receive: (values: number[]) => bins.set(values),
  };
};
