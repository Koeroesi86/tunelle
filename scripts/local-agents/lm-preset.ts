import { existsSync } from 'fs';
import { z } from 'zod';

// usage: tsx scripts/local-agents/lm-preset.ts implement|verify   loads the model of a step with its context length into LM Studio or Bionic and
// prints the reasoning value to send with each request. See docs/development/local-agents.md.
export const presetName = z.enum(['implement', 'verify']);

type PresetName = z.infer<typeof presetName>;

const presets: Record<PresetName, { model: string; context: number; reasoning: 'off' | 'on' }> = {
  implement: { model: 'qwen3.5-9b@q4_k_s', context: 16_000, reasoning: 'off' },
  verify: { model: 'gemma-4-26b', context: 32_000, reasoning: 'on' },
};

const modelList = z.object({
  models: z.array(
    z.object({
      key: z.string(),
      type: z.string(),
      display_name: z.string(),
      quantization: z.object({ name: z.string() }).nullish(),
      loaded_instances: z.array(z.object({ id: z.string(), config: z.object({ context_length: z.number() }) })),
    })
  ),
});
const loaded = z.object({ load_time_seconds: z.number(), load_config: z.object({ context_length: z.number() }) });

// "Gemma 4 26B A4B" and "gemma-4-26b" are the same name
const normalize = (text: string) => text.toLowerCase().replace(/[^a-z0-9_@]/g, '');

const environment = (name: string) => process.env[name] || undefined;

export const loadEnvironment = () => existsSync('.env') && process.loadEnvFile('.env');

const post = async (url: string, body: object) => {
  const response = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  if (!response.ok) throw new Error(`${url}: ${response.status} ${(await response.text()).slice(0, 300)}`);

  return response.json();
};

export const loadPreset = async (name: PresetName) => {
  const upper = name.toUpperCase();
  const preset = presets[name];
  const base = `${environment('LM_STUDIO_URL') ?? 'http://localhost:1234'}/api/v1/models`;
  const wanted = environment(`LM_MODEL_${upper}`) ?? preset.model;
  const context = Number(environment(`LM_CONTEXT_${upper}`) ?? preset.context);
  const reasoning = environment(`LM_REASONING_${upper}`) ?? preset.reasoning;

  const listing = await fetch(base);
  if (!listing.ok) throw new Error(`${base}: ${listing.status}; is the server of LM Studio or Bionic running (LM_STUDIO_URL)?`);

  const models = modelList.parse(await listing.json()).models.filter((model) => model.type === 'llm');
  const matches = models.filter((model) => normalize(`${model.display_name}@${model.quantization?.name ?? ''}`).includes(normalize(wanted)));
  const [model] = matches;

  if (!model || matches.length > 1) {
    throw new Error(
      `${matches.length} models match "${wanted}", expected 1: ${(matches.length ? matches : models).map((candidate) => `${candidate.display_name}@${candidate.quantization?.name}`).join(', ')}`
    );
  }

  const current = model.loaded_instances.find((instance) => instance.config.context_length >= context && instance.config.context_length < context * 1.1);
  const others = models.flatMap(({ loaded_instances }) => loaded_instances).filter((instance) => instance !== current);

  await Promise.all(others.map((instance) => post(`${base}/unload`, { instance_id: instance.id })));
  if (current)
    return `${model.display_name} is already loaded with ${current.config.context_length} tokens of context. Send "reasoning": "${reasoning}" with each request.`;

  const result = loaded.parse(await post(`${base}/load`, { model: model.key, context_length: context, flash_attention: true, echo_load_config: true }));

  return `Loaded ${model.display_name} with ${result.load_config.context_length} tokens of context in ${result.load_time_seconds} s. Send "reasoning": "${reasoning}" with each request.`;
};

const runCli = () => {
  loadEnvironment();
  loadPreset(presetName.parse(process.argv[2]))
    .then(console.log)
    .catch((error: unknown) => {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    });
};

if (require.main === module) runCli();
