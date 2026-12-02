// Needs the real shell, git and tsx: the git hooks and the launcher are bash scripts that run git, and the command server must answer on a real stdin and stdout
import { spawn, spawnSync } from 'child_process';
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join, resolve } from 'path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const root = resolve(__dirname, '../..');
const hasTools = process.platform !== 'win32' && ['bash', 'git'].every((tool) => spawnSync(tool, ['--version']).status === 0);
let repository: string;

const git = (...args: string[]) =>
  spawnSync('git', ['-c', 'user.name=test', '-c', 'user.email=test@example.com', ...args], { cwd: repository, encoding: 'utf8' });

const hook = (name: string, input = '', env: Record<string, string> = {}) => {
  const { status, stderr } = spawnSync('bash', [join(root, '.githooks', name)], {
    cwd: repository,
    input,
    encoding: 'utf8',
    env: { ...process.env, CLAUDECODE: '', ...env },
  });

  return { status, stderr };
};

const write = (file: string, text: string) => {
  mkdirSync(join(repository, file, '..'), { recursive: true });
  writeFileSync(join(repository, file), text);
};

describe.skipIf(!hasTools)('git hooks', () => {
  beforeAll(() => {
    repository = mkdtempSync(join(tmpdir(), 'tunelle-git-hooks-'));
    git('init', '-b', 'work');
    write('package.json', '{\n  "name": "x",\n  "version": "1.0.0"\n}\n');
    write('migrations/001_first.sql', 'select 1;\n');
    write('electron/database/migrations-checksums.json', '{ "001_first.sql": "abc" }\n');
    git('add', '.');
    git('commit', '-m', 'start');
  });

  afterAll(() => rmSync(repository, { recursive: true, force: true }));

  it('pre-commit lets a change on a branch through', () => {
    write('readme.txt', 'hello\n');
    git('add', 'readme.txt');

    expect(hook('pre-commit').status).toBe(0);
  });

  it('pre-commit blocks a change of the version in package.json', () => {
    write('package.json', '{\n  "name": "x",\n  "version": "2.0.0"\n}\n');
    git('add', 'package.json');

    expect(hook('pre-commit')).toMatchObject({ status: 1, stderr: expect.stringContaining('version') });
    git('reset', '--hard');
  });

  it('pre-commit blocks a change of a migration that has shipped, and lets a new one through', () => {
    write('migrations/001_first.sql', 'select 2;\n');
    git('add', 'migrations');

    expect(hook('pre-commit')).toMatchObject({ status: 1, stderr: expect.stringContaining('migration') });
    git('reset', '--hard');

    write('migrations/002_second.sql', 'select 3;\n');
    git('add', 'migrations');

    expect(hook('pre-commit').status).toBe(0);
    git('reset', '--hard');
  });

  it('pre-commit blocks a commit on master', () => {
    git('checkout', '-b', 'master');

    expect(hook('pre-commit')).toMatchObject({ status: 1, stderr: expect.stringContaining('master') });
    git('checkout', 'work');
  });

  it('pre-push blocks a push to master', () => {
    expect(hook('pre-push', 'refs/heads/work abc refs/heads/master def\n')).toMatchObject({ status: 1, stderr: expect.stringContaining('master') });
  });

  it('pre-push lets a branch through without the checks when Claude Code runs them', () => {
    expect(hook('pre-push', 'refs/heads/work abc refs/heads/work def\n', { CLAUDECODE: '1' }).status).toBe(0);
  });
});

describe.skipIf(!hasTools)('local-agent.sh', () => {
  let folder: string;

  const launch = (...command: string[]) => {
    const { status } = spawnSync('bash', [join(folder, 'local-agent.sh'), ...command], { encoding: 'utf8' });

    return { status, calls: readFileSync(join(folder, 'calls'), 'utf8').trim().split('\n') };
  };

  beforeAll(() => {
    folder = mkdtempSync(join(tmpdir(), 'tunelle-local-agent-'));
    copyFileSync(join(root, '.claude/configs/local-agent.sh'), join(folder, 'local-agent.sh'));
    writeFileSync(join(folder, 'gpu-power.sh'), `#!/usr/bin/env bash\necho "$1" >> "${join(folder, 'calls')}"\n`);
    chmodSync(join(folder, 'gpu-power.sh'), 0o755);
  });

  afterAll(() => rmSync(folder, { recursive: true, force: true }));

  it('applies the limit, runs the command, restores the limit and passes the exit code on', () => {
    expect(launch('bash', '-c', 'exit 3')).toEqual({ status: 3, calls: ['on', 'off'] });
  });

  it('restores the limit when the command is stopped', () => {
    rmSync(join(folder, 'calls'));

    expect(launch('bash', '-c', 'kill -TERM $PPID; sleep 5')).toEqual({ status: 143, calls: ['on', 'off'] });
  });

  it('needs a command', () => {
    expect(spawnSync('bash', [join(folder, 'local-agent.sh')]).status).toBe(2);
  });
});

describe.skipIf(!hasTools)('mcp-commands', () => {
  it('answers initialize, tools/list and a tool call on stdin and stdout', async () => {
    const child = spawn('npx', ['tsx', 'scripts/local-agents/mcp-commands.ts'], { cwd: root, stdio: ['pipe', 'pipe', 'inherit'] });
    const replies: string[] = [];
    const answered = new Promise<void>((done) => {
      child.stdout.on('data', (chunk) => {
        replies.push(...String(chunk).split('\n').filter(Boolean));
        replies.length >= 3 && done();
      });
    });
    const send = (message: object) => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);

    send({ id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } });
    send({ method: 'notifications/initialized' });
    send({ id: 2, method: 'tools/list' });
    send({ id: 3, method: 'tools/call', params: { name: 'git_log', arguments: { limit: 1 } } });
    await answered;
    child.kill();

    const [initialize, list, call] = replies.map((reply) => JSON.parse(reply));
    expect(initialize.result.serverInfo.name).toBe('tunelle-commands');
    expect(list.result.tools.map((tool: { name: string }) => tool.name)).toContain('run_check');
    expect(call.result).toMatchObject({ isError: false, content: [{ type: 'text', text: expect.stringContaining('exit code 0') }] });
  }, 60_000);
});

describe.skipIf(!hasTools)('with-node.sh', () => {
  let home: string;

  const fakeNode = (...path: string[]) => {
    const bin = join(home, ...path);
    mkdirSync(bin, { recursive: true });
    writeFileSync(join(bin, 'node'), '#!/bin/sh\n');
    chmodSync(join(bin, 'node'), 0o755);
  };
  const run = (...command: string[]) =>
    spawnSync('sh', [join(root, '.claude', 'configs', 'with-node.sh'), ...command], { encoding: 'utf8', env: { HOME: home, PATH: '/usr/bin:/bin' } });

  beforeAll(() => {
    home = mkdtempSync(join(tmpdir(), 'with-node-'));
  });
  afterAll(() => rmSync(home, { recursive: true, force: true }));

  it('puts the newest Node 24 of nvm in front of the PATH', () => {
    fakeNode('.nvm', 'versions', 'node', 'v24.2.0', 'bin');
    fakeNode('.nvm', 'versions', 'node', 'v24.10.0', 'bin');
    fakeNode('.nvm', 'versions', 'node', 'v26.0.0', 'bin');
    expect(run('sh', '-c', 'command -v node').stdout.trim()).toBe(join(home, '.nvm', 'versions', 'node', 'v24.10.0', 'bin', 'node'));
  });

  it('passes the exit code of the command on and needs a command', () => {
    expect(run('sh', '-c', 'exit 3').status).toBe(3);
    expect(run().status).toBe(2);
  });
});
