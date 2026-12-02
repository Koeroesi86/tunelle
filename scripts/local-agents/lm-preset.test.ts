import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadPreset } from './lm-preset';

const instance = (id: string, contextLength: number) => ({ id, config: { context_length: contextLength } });
const model = (key: string, name: string, quantization: string, loadedInstances: ReturnType<typeof instance>[] = []) => ({
  key,
  type: 'llm',
  display_name: name,
  quantization: { name: quantization },
  loaded_instances: loadedInstances,
});

const json = (body: object) => new Response(JSON.stringify(body));

const qwenSmall = (loaded: ReturnType<typeof instance>[] = []) => model('qwen-s', 'Qwen3.5 9B', 'Q4_K_S', loaded);
const qwenMedium = model('qwen-m', 'Qwen3.5 9B', 'Q4_K_M');
const gemma = (loaded: ReturnType<typeof instance>[] = []) => model('gemma', 'Gemma 4 26B A4B Instruct QAT UD Q4_K_XL', 'Q4_K_XL', loaded);

describe('loadPreset', () => {
  const fetchMock = vi.fn();
  const posts = () => fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST').map(([url, init]) => [url, JSON.parse(init.body)]);

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
    vi.stubEnv('LM_STUDIO_URL', 'http://lm:1');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('loads the model with the context of the preset and picks the quant named by the preset', async () => {
    fetchMock.mockResolvedValueOnce(json({ models: [qwenMedium, qwenSmall()] }));
    fetchMock.mockResolvedValueOnce(json({ load_time_seconds: 2.5, load_config: { context_length: 16_128 } }));

    await expect(loadPreset('implement')).resolves.toBe('Loaded Qwen3.5 9B with 16128 tokens of context in 2.5 s. Send "reasoning": "off" with each request.');
    expect(posts()).toEqual([['http://lm:1/api/v1/models/load', { model: 'qwen-s', context_length: 16_000, flash_attention: true, echo_load_config: true }]]);
  });

  it('unloads the model of the other step first', async () => {
    fetchMock.mockResolvedValueOnce(json({ models: [qwenSmall([instance('qwen-s', 16_128)]), gemma()] }));
    fetchMock.mockResolvedValueOnce(json({}));
    fetchMock.mockResolvedValueOnce(json({ load_time_seconds: 6, load_config: { context_length: 32_000 } }));

    await expect(loadPreset('verify')).resolves.toContain('Send "reasoning": "on"');
    expect(posts().map(([url]) => url)).toEqual(['http://lm:1/api/v1/models/unload', 'http://lm:1/api/v1/models/load']);
    expect(posts()[0]?.[1]).toEqual({ instance_id: 'qwen-s' });
  });

  it('does not reload a model that already has the context', async () => {
    fetchMock.mockResolvedValueOnce(json({ models: [qwenSmall([instance('qwen-s', 16_128)])] }));

    await expect(loadPreset('implement')).resolves.toContain('already loaded with 16128');
    expect(posts()).toEqual([]);
  });

  it('reloads a model that has another context', async () => {
    fetchMock.mockResolvedValueOnce(json({ models: [qwenSmall([instance('qwen-s', 128_000)])] }));
    fetchMock.mockResolvedValueOnce(json({}));
    fetchMock.mockResolvedValueOnce(json({ load_time_seconds: 3, load_config: { context_length: 16_128 } }));

    await loadPreset('implement');

    expect(posts().map(([url]) => url)).toEqual(['http://lm:1/api/v1/models/unload', 'http://lm:1/api/v1/models/load']);
  });

  it('takes the model, context and reasoning from the environment', async () => {
    vi.stubEnv('LM_MODEL_IMPLEMENT', 'qwen3.5-9b@q4_k_m');
    vi.stubEnv('LM_CONTEXT_IMPLEMENT', '8000');
    vi.stubEnv('LM_REASONING_IMPLEMENT', 'on');
    fetchMock.mockResolvedValueOnce(json({ models: [qwenMedium, qwenSmall()] }));
    fetchMock.mockResolvedValueOnce(json({ load_time_seconds: 1, load_config: { context_length: 8000 } }));

    await expect(loadPreset('implement')).resolves.toContain('"reasoning": "on"');
    expect(posts()[0]?.[1]).toMatchObject({ model: 'qwen-m', context_length: 8000 });
  });

  it('names the models when none or several match', async () => {
    vi.stubEnv('LM_MODEL_IMPLEMENT', 'qwen3.5-9b');
    fetchMock.mockImplementation(async () => json({ models: [qwenMedium, qwenSmall()] }));

    await expect(loadPreset('implement')).rejects.toThrow('2 models match "qwen3.5-9b", expected 1: Qwen3.5 9B@Q4_K_M, Qwen3.5 9B@Q4_K_S');

    vi.stubEnv('LM_MODEL_IMPLEMENT', 'llama');
    await expect(loadPreset('implement')).rejects.toThrow('0 models match "llama"');
  });

  it('says when the server does not answer', async () => {
    fetchMock.mockResolvedValueOnce(new Response('', { status: 503 }));

    await expect(loadPreset('verify')).rejects.toThrow('http://lm:1/api/v1/models: 503; is the server of LM Studio or Bionic running');
  });

  it('fails with the answer of the server when the load fails', async () => {
    fetchMock.mockResolvedValueOnce(json({ models: [gemma()] }));
    fetchMock.mockResolvedValueOnce(new Response('out of memory', { status: 500 }));

    await expect(loadPreset('verify')).rejects.toThrow('500 out of memory');
  });
});
