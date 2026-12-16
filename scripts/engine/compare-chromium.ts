/**
 * Prints how far the equalizer, the resampler and the spectrum of the native engine are from those of Chromium.
 * `npx tsx scripts/engine/compare-chromium.ts`. See docs/app/native-engine-chromium.md
 */
import { _electron as electron, type Page } from '@playwright/test';
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { bandType, equalizerPresets } from '../../client/audio/equalizer';
import { equalizerBands } from '../../client/constants/equalizer';
import { renderWithEngine } from './engine-render';
import { channelOf, decibels, difference, floatWav, interleave, music, sine, sweep, toneLevel } from './signals';

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'tunelle-compare-'));
const gains = equalizerPresets.find((preset) => preset.id === 'bass')?.gains ?? [];
const bands = equalizerBands.map(({ frequency }, index) => ({ type: bandType(index), frequency, gain: gains[index] }));

const writeWav = (name: string, samples: Float32Array, rate: number, channels: number) => {
  const file = path.join(temp, `${name}.wav`);
  fs.writeFileSync(file, floatWav(samples, rate, channels));
  return file;
};

/** The bass preset over two channels, as the nodes of the app's graph, in an offline context at the rate of the file */
const equalizeInChromium = async (page: Page, channels: Float32Array[], rate: number) => {
  const rendered = await page.evaluate(
    async ({ input, sampleRate, filters }) => {
      const context = new OfflineAudioContext(input.length, input[0].length, sampleRate);
      const buffer = context.createBuffer(input.length, input[0].length, sampleRate);
      input.forEach((samples, channel) => buffer.copyToChannel(Float32Array.from(samples), channel));
      const source = new AudioBufferSourceNode(context, { buffer });
      const last = filters.reduce<AudioNode>((previous, options) => previous.connect(new BiquadFilterNode(context, { ...options, Q: 1 })), source);
      last.connect(context.destination);
      source.start();
      const result = await context.startRendering();
      return input.map((_, channel) => Array.from(result.getChannelData(channel)));
    },
    { input: channels.map((samples) => Array.from(samples)), sampleRate: rate, filters: bands }
  );
  // cut at full scale like the engine, which nothing does offline
  return interleave(rendered.map((samples) => Float32Array.from(samples, (sample) => Math.max(-1, Math.min(1, sample)))));
};

/** A file through a media element into a context of another rate, as the app plays; only what sounded is returned */
const resampleInChromium = async (page: Page, wav: string, rate: number) => {
  const captured = await page.evaluate(
    async ({ base64, sampleRate }) => {
      const bytes = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
      const element = new Audio(URL.createObjectURL(new Blob([bytes], { type: 'audio/wav' })));
      // no device plays it; the types of the options do not have `sinkId`
      const silent = { sampleRate, sinkId: { type: 'none' } };
      const context = new AudioContext(silent);
      const tap = context.createScriptProcessor(4096, 1, 1);
      const samples: number[] = [];
      tap.onaudioprocess = (event) => event.inputBuffer.getChannelData(0).forEach((sample) => samples.push(sample));
      context.createMediaElementSource(element).connect(tap).connect(context.destination);
      await context.resume();
      await element.play();
      await new Promise((done) => (element.onended = done));
      await context.close();
      return samples;
    },
    { base64: fs.readFileSync(wav).toString('base64'), sampleRate: rate }
  );
  const start = captured.findIndex((sample) => Math.abs(sample) > 1e-4);
  return Float32Array.from(captured.slice(start));
};

/** The bytes of the last of `reads` reads of an analyser, one render quantum apart, up to the end of the signal */
const analyseInChromium = (page: Page, signal: Float32Array, rate: number, reads: number) =>
  page.evaluate(
    async ({ input, sampleRate, count }) => {
      const context = new OfflineAudioContext(1, input.length, sampleRate);
      const buffer = context.createBuffer(1, input.length, sampleRate);
      buffer.copyToChannel(Float32Array.from(input), 0);
      const source = new AudioBufferSourceNode(context, { buffer });
      const analyser = new AnalyserNode(context, { fftSize: 2048, smoothingTimeConstant: 0.8 });
      const bins = new Uint8Array(analyser.frequencyBinCount);
      const quanta = Math.floor(input.length / 128);
      Array.from({ length: count }, (_, read) =>
        context.suspend(((quanta - count + read) * 128) / sampleRate).then(() => {
          analyser.getByteFrequencyData(bins);
          return context.resume();
        })
      );
      source.connect(analyser).connect(context.destination);
      source.start();
      await context.startRendering();
      return Array.from(bins);
    },
    { input: Array.from(signal), sampleRate: rate, count: reads }
  );

const equalizer = async (page: Page, rate: number, name: string, channels: Float32Array[]) => {
  const wav = writeWav(`${name}-${rate}`, interleave(channels), rate, 2);
  const { samples } = await renderWithEngine({ wav, rate, before: [{ cmd: 'equalizer', bands }] });
  const { largest, snr } = difference(await equalizeInChromium(page, channels, rate), samples);
  console.log(`equalizer ${name} ${rate} Hz: largest ${largest.toFixed(1)} dBFS, SNR ${snr.toFixed(1)} dB`);
};

const resampler = async (page: Page, from: number, to: number, frequency: number) => {
  const wav = writeWav(`tone-${from}-${frequency}`, sine(frequency, from, 2, 0.5), from, 1);
  const heard = frequency > to / 2 ? to - frequency : frequency;
  const level = (samples: Float32Array) => decibels(toneLevel(samples, to, heard) / 0.5).toFixed(1);
  const chromium = await resampleInChromium(page, wav, to);
  const { samples } = await renderWithEngine({ wav, rate: to });
  console.log(`resampler ${from} to ${to}, ${frequency} Hz: Chromium ${level(chromium)} dB, engine ${level(channelOf(samples, 0, 1))} dB`);
};

const spectrum = async (page: Page, rate: number) => {
  const tones = [200, 500, 1000, 2500, 5000, 9000, 15000].map((hz, index) => sine(hz, rate, 2, 0.08, index));
  const signal = tones[0].map((_, index) => tones.reduce((sum, tone) => sum + tone[index], 0));
  const reads = 60;
  const { bins } = await renderWithEngine({ wav: writeWav(`spectrum-${rate}`, signal, rate, 1), rate, spectrumReads: reads });
  const steps = (await analyseInChromium(page, signal, rate, reads)).map((value, index) => Math.abs(value - bins[index]));
  const differing = steps.filter((step) => step > 0);
  const mean = steps.reduce((sum, step) => sum + step, 0) / steps.length;
  console.log(`spectrum ${rate} Hz: largest ${Math.max(...steps)} steps, ${differing.length} of ${steps.length} bins, mean ${mean.toFixed(3)}`);
};

/** One after the other, as they share the page */
const inTurn = <T>(items: T[], run: (item: T) => Promise<void>) => items.reduce((done, item) => done.then(() => run(item)), Promise.resolve());

const main = async () => {
  execFileSync('cargo', ['build', '--release', '--manifest-path', path.resolve(__dirname, '../../native/engine/Cargo.toml')], { stdio: 'inherit' });
  const entry = path.join(temp, 'main.js');
  fs.writeFileSync(path.join(temp, 'index.html'), '<!doctype html>');
  fs.writeFileSync(
    entry,
    `const { app, BrowserWindow } = require('electron');
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.whenReady().then(() => new BrowserWindow({ show: false, webPreferences: { backgroundThrottling: false } }).loadFile(${JSON.stringify(path.join(temp, 'index.html'))}));`
  );
  // the page is blank and the signals are made here, so it runs without the sandbox, as the end to end tests do on Linux
  const app = await electron.launch({ args: [...(process.platform === 'linux' ? ['--no-sandbox', '--ozone-platform=headless'] : []), entry] });
  const page = await app.firstWindow();
  // tsx wraps named functions in a helper that the page does not have
  await page.evaluate('globalThis.__name = (value) => value');

  const files = [44100, 48000, 96000, 192000].flatMap((rate) => [
    { rate, name: 'sweep', channels: [sweep(rate, 3, 0.5), sweep(rate, 3, 0.4)] },
    { rate, name: 'music', channels: [music(rate, 4), music(rate, 4)] },
  ]);
  await inTurn(files, ({ rate, name, channels }) => equalizer(page, rate, name, channels));

  const conversions = [
    { from: 44100, to: 48000, tones: [18000, 20000, 21000] },
    { from: 96000, to: 44100, tones: [20000, 22000, 23000, 30000] },
    { from: 48000, to: 96000, tones: [10000, 20000, 23500] },
    { from: 192000, to: 48000, tones: [20000, 40000] },
  ];
  const tones = conversions.flatMap(({ from, to, tones: list }) => list.map((frequency) => ({ from, to, frequency })));
  await inTurn(tones, ({ from, to, frequency }) => resampler(page, from, to, frequency));
  await inTurn([44100, 48000, 96000], (rate) => spectrum(page, rate));

  await app.close();
  fs.rmSync(temp, { recursive: true, force: true });
};

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
