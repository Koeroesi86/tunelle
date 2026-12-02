import { spawn } from 'child_process';
import { z } from 'zod';
import { loadEnvironment, loadPreset, presetName } from './lm-preset';

// The commands a local model may run through scripts/local-agents/mcp-commands.ts: a fixed list, each with a fixed shape (no shell, no free arguments).
// See docs/development/local-agents.md.
const outputLines = 120;
const outputCharacters = 20_000;

// a ref or a path never starts with "-", so it can not be read as an option of git
const gitRef = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._/~^@-]*$/);
const repositoryPath = z
  .string()
  .regex(/^[A-Za-z0-9_.][A-Za-z0-9_./@-]*$/)
  .refine((path) => !path.split('/').includes('..'));

const checks = {
  lint: ['npm', 'run', 'lint'],
  lint_fix: ['npm', 'run', 'lint:fix'],
  fallow: ['npm', 'run', 'fallow'],
  typecheck: ['npm', 'run', 'typecheck'],
  test: ['npm', 'test'],
  test_integration: ['npm', 'run', 'test:integration'],
  verify: ['npx', 'tsx', 'scripts/checks/verify.ts'],
};

const checkName = z.enum(['lint', 'lint_fix', 'fallow', 'typecheck', 'test', 'test_integration', 'verify']);

export const tail = (output: string) => output.trimEnd().split('\n').slice(-outputLines).join('\n').slice(-outputCharacters);

export const runCommand = (argv: string[]) =>
  new Promise<{ text: string; isError: boolean }>((resolve) => {
    const [command = '', ...args] = argv;
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    const chunks: string[] = [];
    child.stdout.on('data', (chunk) => chunks.push(String(chunk)));
    child.stderr.on('data', (chunk) => chunks.push(String(chunk)));
    child.on('error', (error) => resolve({ text: `${command}: ${error.message}`, isError: true }));
    child.on('close', (code) => resolve({ text: `${tail(chunks.join(''))}\nexit code ${code}`.trim(), isError: code !== 0 }));
  });

const tool = <S extends z.ZodType>(description: string, schema: S, command: (input: z.infer<S>) => string[]) => ({
  description,
  inputSchema: z.toJSONSchema(schema),
  run: async (input: unknown) => runCommand(command(schema.parse(input))),
});

const presetInput = z.object({ name: presetName });

export const tools = {
  run_check: tool(
    'Run one check of the repository and return the end of its output: lint, lint_fix (ESLint with Prettier), fallow, typecheck, test, test_integration, or verify (all required checks in order).',
    z.object({ name: checkName }),
    ({ name }) => checks[name]
  ),
  git_status: tool('Show the branch and the changed files.', z.object({}), () => ['git', '--no-pager', 'status', '--short', '--branch']),
  git_diff: tool(
    'Show the diff of the working tree, or against a ref (for example origin/master...HEAD), optionally for one path.',
    z.object({ base: gitRef.optional(), path: repositoryPath.optional() }),
    ({ base, path }) => ['git', '--no-pager', 'diff', '--no-ext-diff', '--no-textconv', ...(base ? [base] : []), ...(path ? ['--', path] : [])]
  ),
  git_log: tool('Show the latest commits, one line each.', z.object({ limit: z.number().int().min(1).max(50).default(10) }), ({ limit }) => [
    'git',
    '--no-pager',
    'log',
    '--oneline',
    '-n',
    String(limit),
  ]),
  pr_checks: tool('Show the CI checks of the pull request of the current branch.', z.object({}), () => ['gh', 'pr', 'checks']),
  ci_failure: tool(
    'Show the failed jobs of a CI run (default: the latest run of the current branch) with the step that failed and the first error.',
    z.object({ run: z.string().regex(/^\d+$/).optional() }),
    ({ run }) => ['npx', 'tsx', 'scripts/checks/ci-failure.ts', ...(run ? [run] : [])]
  ),
  load_preset: {
    description:
      'Load the model of a step into LM Studio or Bionic with its context length: implement (editing code, checks) or verify (verify-task, task-gaps, open-pr). Answers which "reasoning" value to send with each request.',
    inputSchema: z.toJSONSchema(presetInput),
    run: async (input: unknown) => {
      const { name } = presetInput.parse(input);
      loadEnvironment();

      return loadPreset(name).then(
        (text) => ({ text, isError: false }),
        (error: unknown) => ({ text: error instanceof Error ? error.message : String(error), isError: true })
      );
    },
  },
};
