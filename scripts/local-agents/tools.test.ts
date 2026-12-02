import { EventEmitter } from 'events';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { spawn } = vi.hoisted(() => ({ spawn: vi.fn() }));
vi.mock('child_process', () => ({ spawn }));

import { runCommand, tail, tools } from './tools';

const fakeProcess = (output: string, code: number) => {
  const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter() });
  setTimeout(() => {
    child.stdout.emit('data', Buffer.from(output));
    child.emit('close', code);
  }, 0);

  return child;
};

describe('tail', () => {
  it('keeps the last 120 lines', () => {
    const lines = Array.from({ length: 200 }, (_, index) => `line ${index}`).join('\n');

    expect(tail(lines).split('\n')).toHaveLength(120);
    expect(tail(lines).endsWith('line 199')).toBe(true);
  });

  it('keeps the last 20000 characters of a long line', () => {
    expect(tail('x'.repeat(50_000))).toHaveLength(20_000);
  });
});

describe('runCommand', () => {
  beforeEach(() => {
    spawn.mockReset();
  });

  it('runs the program with its arguments and no shell, and reports the exit code', async () => {
    spawn.mockReturnValue(fakeProcess('all good\n', 0));

    await expect(runCommand(['npm', 'run', 'lint'])).resolves.toEqual({ text: 'all good\nexit code 0', isError: false });
    expect(spawn).toHaveBeenCalledWith('npm', ['run', 'lint'], { stdio: ['ignore', 'pipe', 'pipe'] });
  });

  it('marks a failed command as an error', async () => {
    spawn.mockReturnValue(fakeProcess('boom\n', 1));

    await expect(runCommand(['npm', 'test'])).resolves.toEqual({ text: 'boom\nexit code 1', isError: true });
  });

  it('reports a program that can not start', async () => {
    const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter() });
    spawn.mockReturnValue(child);
    setTimeout(() => child.emit('error', new Error('spawn gh ENOENT')), 0);

    await expect(runCommand(['gh', 'pr', 'checks'])).resolves.toEqual({ text: 'gh: spawn gh ENOENT', isError: true });
  });
});

describe('tools', () => {
  beforeEach(() => {
    spawn.mockReset();
    spawn.mockImplementation(() => fakeProcess('', 0));
  });

  it.each([
    ['run_check', { name: 'lint' }, ['npm', 'run', 'lint']],
    ['run_check', { name: 'lint_fix' }, ['npm', 'run', 'lint:fix']],
    ['run_check', { name: 'test' }, ['npm', 'test']],
    ['run_check', { name: 'verify' }, ['npx', 'tsx', 'scripts/checks/verify.ts']],
    ['git_status', {}, ['git', '--no-pager', 'status', '--short', '--branch']],
    ['git_diff', {}, ['git', '--no-pager', 'diff', '--no-ext-diff', '--no-textconv']],
    ['git_diff', { base: 'origin/master...HEAD' }, ['git', '--no-pager', 'diff', '--no-ext-diff', '--no-textconv', 'origin/master...HEAD']],
    ['git_diff', { path: 'electron/main.ts' }, ['git', '--no-pager', 'diff', '--no-ext-diff', '--no-textconv', '--', 'electron/main.ts']],
    ['git_log', {}, ['git', '--no-pager', 'log', '--oneline', '-n', '10']],
    ['git_log', { limit: 3 }, ['git', '--no-pager', 'log', '--oneline', '-n', '3']],
    ['pr_checks', {}, ['gh', 'pr', 'checks']],
    ['ci_failure', {}, ['npx', 'tsx', 'scripts/checks/ci-failure.ts']],
    ['ci_failure', { run: '123' }, ['npx', 'tsx', 'scripts/checks/ci-failure.ts', '123']],
  ] as const)('%s %j runs %j', async (name, input, argv) => {
    await tools[name].run(input);

    expect(spawn).toHaveBeenCalledWith(argv[0], argv.slice(1), expect.anything());
  });

  it.each([
    ['run_check', { name: 'rm' }],
    ['run_check', {}],
    ['git_diff', { base: '--output=/tmp/x' }],
    ['git_diff', { base: '-p' }],
    ['git_diff', { path: '--output=x' }],
    ['git_diff', { path: '../outside' }],
    ['git_diff', { path: 'a/../../b' }],
    ['git_diff', { base: 'master; rm -rf /' }],
    ['git_log', { limit: 0 }],
    ['git_log', { limit: 500 }],
    ['ci_failure', { run: '1; ls' }],
    ['ci_failure', { run: 'https://github.com/x/y/actions/runs/1' }],
    ['load_preset', { name: 'rm' }],
  ] as const)('%s rejects %j and runs nothing', async (name, input) => {
    await expect(tools[name].run(input)).rejects.toThrow();
    expect(spawn).not.toHaveBeenCalled();
  });

  it('describes the input of each tool as JSON schema', () => {
    expect(tools.run_check.inputSchema).toMatchObject({ type: 'object', properties: { name: { enum: expect.arrayContaining(['verify']) } } });
  });
});
