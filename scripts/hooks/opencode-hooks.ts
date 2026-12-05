// Runs the shell hooks of scripts/hooks/ for OpenCode. See docs/development/plugin-development.md.
import { spawn } from 'child_process';
import { join } from 'path';
import { z } from 'zod';

interface Rule {
  script: string;
  tools: readonly string[];
  failClosed?: boolean;
  timeout?: number;
}

const modifySchema = z.object({ action: z.literal('modify'), args: z.record(z.string(), z.unknown()) });
const contextSchema = z.object({ context: z.string() });
const renames: Record<string, string> = { filePath: 'file_path', oldString: 'old_string', newString: 'new_string' };
const edits = ['edit', 'write', 'patch'];

// the same order and scope as pre_tool_call in .hermes/config.yaml, with the tool names of OpenCode
export const rules: readonly Rule[] = [
  { script: 'guard-bash.sh', tools: ['shell'], failClosed: true },
  { script: 'guard-output.sh', tools: ['shell'] },
  { script: 'edit-nudge.sh', tools: ['shell'] },
  { script: 'push-gate.sh', tools: ['shell'], failClosed: true, timeout: 300 },
  { script: 'fallow-gate.sh', tools: ['shell'] },
  { script: 'commit-footer.sh', tools: ['shell'] },
  { script: 'guard-read.sh', tools: ['read'] },
  { script: 'guard-edit.sh', tools: edits, failClosed: true },
  { script: 'guard-comments.sh', tools: edits },
  { script: 'guard-test-tier.sh', tools: edits },
];

type Env = Record<string, string | undefined>;

interface Outcome {
  code: number | null;
  stdout: string;
  stderr: string;
}

const run = (dir: string, script: string, payload: object, timeout: number, env: Env): Promise<Outcome> =>
  new Promise((resolve) => {
    const child = spawn('bash', [join(dir, 'scripts/hooks', script)], { cwd: dir, env: { ...process.env, ...env, CLAUDE_PROJECT_DIR: dir } });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    const timer = setTimeout(() => child.kill(), timeout * 1000);
    child.stdout.on('data', (chunk: Buffer) => out.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => err.push(chunk));
    child.on('error', (error) => resolve({ code: null, stdout: '', stderr: error.message }));
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, stdout: Buffer.concat(out).toString(), stderr: Buffer.concat(err).toString() });
    });
    child.stdin.on('error', () => undefined);
    child.stdin.end(JSON.stringify(payload));
  });

export const toToolInput = (input: Record<string, unknown>) => Object.fromEntries(Object.entries(input).map(([key, value]) => [renames[key] ?? key, value]));

const modified = (stdout: string) => {
  const parsed = stdout.trim() === '' ? undefined : modifySchema.safeParse(JSON.parse(stdout));
  return parsed?.success ? parsed.data.args : undefined;
};

export interface Checked {
  blocked?: string;
  input: Record<string, unknown>;
}

const blocks = (rule: Rule, outcome: Outcome) => outcome.code === 2 || (outcome.code !== 0 && rule.failClosed === true);

const check = async (dir: string, tool: string, input: Record<string, unknown>, env: Env, pending: readonly Rule[]): Promise<Checked> => {
  const [rule, ...rest] = pending;
  if (rule === undefined) return { input };
  const outcome = await run(dir, rule.script, { tool_name: tool, tool_input: toToolInput(input), cwd: dir }, rule.timeout ?? 30, env);
  if (blocks(rule, outcome)) return { blocked: outcome.stderr.trim() || `${rule.script} failed (${outcome.code})`, input };
  return check(dir, tool, { ...input, ...(outcome.code === 0 ? modified(outcome.stdout) : undefined) }, env, rest);
};

// Exit code 2 blocks with the message on stderr; any other failure blocks only a rule with failClosed.
export const checkToolCall = (dir: string, tool: string, input: Record<string, unknown>, env: Env = {}) =>
  check(
    dir,
    tool,
    input,
    env,
    rules.filter((rule) => rule.tools.includes(tool))
  );

// The plan of the branch and its state, as plan-context.sh gives them for Hermes.
export const planContext = async (dir: string, sessionID: string): Promise<string | undefined> => {
  const outcome = await run(dir, 'plan-context.sh', { cwd: dir, session_id: sessionID }, 30, {});
  const parsed = outcome.code === 0 && outcome.stdout.trim() !== '' ? contextSchema.safeParse(JSON.parse(outcome.stdout)) : undefined;
  return parsed?.success ? parsed.data.context : undefined;
};
