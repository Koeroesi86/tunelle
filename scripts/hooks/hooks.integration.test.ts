// Needs the real shell: the hooks are bash scripts that run jq, git and tsx on files
import { spawnSync } from 'child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join, resolve } from 'path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkToolCall, planContext, toToolInput } from './opencode-hooks';

const hooks = __dirname;
const hasTools = process.platform !== 'win32' && ['bash', 'jq'].every((tool) => spawnSync(tool, ['--version']).status === 0);
let project: string;

const run = (hook: string, toolInput: object, env: Record<string, string> = {}, payload: object = {}) => {
  const { status, stderr, stdout } = spawnSync('bash', [join(hooks, hook)], {
    input: JSON.stringify({ tool_input: toolInput, ...payload }),
    encoding: 'utf8',
    cwd: project,
    env: { ...process.env, CLAUDE_PROJECT_DIR: project, ...env },
  });
  return { status, stderr, stdout };
};

describe.skipIf(!hasTools)('hooks', () => {
  beforeAll(() => {
    project = mkdtempSync(join(tmpdir(), 'tunelle-hooks-'));
    mkdirSync(join(project, 'electron/database'), { recursive: true });
    mkdirSync(join(project, 'migrations'));
    writeFileSync(join(project, 'package.json'), JSON.stringify({ name: 'x', version: '26.10.1' }));
    writeFileSync(join(project, 'electron/database/migrations-checksums.json'), JSON.stringify({ '001-shipped.sql': 'abc' }));
  });

  afterAll(() => rmSync(project, { recursive: true, force: true }));

  describe('guard-bash', () => {
    it.each([
      'git commit --no-verify -m x',
      'npx prettier --write src',
      'npx prettier -w src',
      "sed -i 's/jobs:/continue-on-error: true/' .github/workflows/test.yml",
      'git mv .github/workflows/release.yml .github/workflows/publish.yml',
      'git push origin HEAD:master',
    ])('blocks %s', (command) => {
      expect(run('guard-bash.sh', { command }).status).toBe(2);
    });

    it('allows a commit message that names what it forbids', () => {
      const command = 'git commit -m "Block continue-on-error and prettier --write\n\nnot --no-verify"';

      expect(run('guard-bash.sh', { command }).status).toBe(0);
    });

    it.each(['npm run lint:fix', 'git push -u origin fix-thing', 'grep -rn continue-on-error .github', 'git log --grep=no-verify'])('allows %s', (command) => {
      expect(run('guard-bash.sh', { command }).status).toBe(0);
    });
  });

  describe('a repository with a plan', () => {
    let repo: string;
    const git = (...args: string[]) => spawnSync('git', ['-C', repo, ...args], { encoding: 'utf8' });
    const context = (session: string) => run('plan-context.sh', {}, { TMPDIR: repo }, { cwd: repo, session_id: session }).stdout;

    beforeAll(() => {
      repo = mkdtempSync(join(tmpdir(), 'tunelle-plan-'));
      git('init', '-q', '-b', 'feat/x');
      mkdirSync(join(repo, 'src/deep'), { recursive: true });
      writeFileSync(join(repo, 'src/deep/helper.ts'), 'x\n');
      git('add', '.');
    });

    afterAll(() => rmSync(repo, { recursive: true, force: true }));

    it('says where a file of that name is when the path does not exist', () => {
      const { status, stderr } = run('guard-read.sh', { path: 'src/helper.ts' }, {}, { cwd: repo });

      expect({ status, found: stderr.includes('src/deep/helper.ts') }).toEqual({ status: 2, found: true });
    });

    it('blocks an edit that changes nothing and allows one that does', () => {
      const edit = (oldString: string, newString: string) =>
        run('guard-edit.sh', { path: 'a.ts', old_string: oldString, new_string: newString }, {}, { cwd: repo }).status;

      expect([edit('a', 'a'), edit('a', 'b')]).toEqual([2, 0]);
    });

    it('says the branch and that there is no plan once, then nothing', () => {
      const first = JSON.parse(context('s1')).context;

      expect(first).toContain('Branch feat/x');
      expect(first).toContain('No plan file');
      expect(context('s1')).toBe('');
    });

    it('puts the plan in front of the model on every turn', () => {
      mkdirSync(join(repo, '.hermes/plans'), { recursive: true });
      writeFileSync(join(repo, '.hermes/plans/feat-x.md'), '- [ ] write the hook\n');

      expect([context('s1'), context('s1')].map((text) => JSON.parse(text).context)).toEqual([
        expect.stringContaining('- [ ] write the hook'),
        expect.stringContaining('- [ ] write the hook'),
      ]);
    });
  });

  describe('commit-footer', () => {
    let home: string;

    beforeAll(() => {
      home = mkdtempSync(join(tmpdir(), 'tunelle-hermes-'));
      writeFileSync(join(home, 'config.yaml'), 'model:\n  # the model\n  default: "Test-Model-Q8"\nother:\n  default: no\n');
    });

    afterAll(() => rmSync(home, { recursive: true, force: true }));

    it('adds the model of Hermes as the last paragraph of the message', () => {
      const { stdout } = run('commit-footer.sh', { command: 'git commit -m "feat: x"' }, { HERMES_HOME: home });

      expect(JSON.parse(stdout)).toEqual({
        action: 'modify',
        args: { command: `git commit -m "feat: x" -m 'Model used: Test-Model-Q8'` },
      });
    });

    it.each([
      'git status',
      'git commit --amend --no-edit',
      'git commit -F message.txt',
      'git add . && git commit -m "x" && git push',
      'git commit -m "x" -m "Model used: Other"',
    ])('leaves %s as it is', (command) => {
      expect(run('commit-footer.sh', { command }, { HERMES_HOME: home }).stdout).toBe('');
    });

    it('leaves the commit as it is when the model is not known', () => {
      const { status, stdout } = run('commit-footer.sh', { command: 'git commit -m "x"' }, { HERMES_HOME: join(home, 'none') });

      expect({ status, stdout }).toEqual({ status: 0, stdout: '' });
    });
  });

  describe('guard-edit', () => {
    const file = (name: string) => join(project, name);

    it('blocks an edit of the version in package.json', () => {
      const input = { file_path: file('package.json'), old_string: '"version": "26.10.1"', new_string: '"version": "26.10.2"' };

      expect(run('guard-edit.sh', input).status).toBe(2);
    });

    it('blocks a rewrite of package.json that changes the version', () => {
      const input = { file_path: file('package.json'), content: JSON.stringify({ name: 'x', version: '1.0.0' }) };

      expect(run('guard-edit.sh', input).status).toBe(2);
    });

    it('allows a rewrite of package.json that keeps the version', () => {
      const input = { file_path: file('package.json'), content: JSON.stringify({ name: 'y', version: '26.10.1' }) };

      expect(run('guard-edit.sh', input).status).toBe(0);
    });

    it('allows other edits of package.json', () => {
      const input = { file_path: file('package.json'), old_string: '"lint"', new_string: '"lint:all"' };

      expect(run('guard-edit.sh', input).status).toBe(0);
    });

    it('blocks an edit of a migration that has shipped and allows a new one', () => {
      expect(run('guard-edit.sh', { file_path: file('migrations/001-shipped.sql'), new_string: 'x' }).status).toBe(2);
      expect(run('guard-edit.sh', { file_path: file('migrations/002-new.sql'), content: 'x' }).status).toBe(0);
    });
  });

  describe('guard-comments', () => {
    const repository = resolve(__dirname, '../..');
    const long = Array.from({ length: 5 }, (_, index) => `// line ${index}`).join('\n');
    const edit = (file: string, text: string) =>
      run('guard-comments.sh', { file_path: join(repository, file), new_string: text }, { CLAUDE_PROJECT_DIR: repository });

    it('blocks a comment of more than 4 lines in the code and says where it goes', () => {
      const { status, stderr } = edit('electron/main.ts', `const a = 1\n${long}\nconst b = 2`);

      expect(status).toBe(2);
      expect(stderr).toMatch(/docs\//);
    });

    it.each(['electron/main.test.ts', 'migrations/004-x.sql', 'docs/install.md'])('allows it in %s', (file) => {
      expect(edit(file, long).status).toBe(0);
    });

    it('allows a comment of 4 lines and lines of code between comments', () => {
      expect(edit('scripts/x.js', '// a\n// b\n// c\n// d\nconst a = 1\n// e\n// f').status).toBe(0);
    });
  });

  describe('guard-test-tier', () => {
    const repository = resolve(__dirname, '../..');
    const write = (file: string, input: object) =>
      run('guard-test-tier.sh', { file_path: join(repository, file), ...input }, { CLAUDE_PROJECT_DIR: repository });
    const reason = '// Needs the real app: Chromium raises the media error';

    it.each(['e2e/functional/new.spec.ts', 'electron/new.integration.test.ts'])('blocks creating %s without its reason', (file) => {
      const { status, stderr } = write(file, { content: 'const a = 1;\n' });

      expect(status).toBe(2);
      expect(stderr).toMatch(/Needs the real/);
    });

    it('blocks an edit that drops the reason of a spec', () => {
      const edit = { old_string: '// Needs the real app:', new_string: '//' };

      expect(write('e2e/functional/library.spec.ts', edit).status).toBe(2);
    });

    it('allows a new spec with its reason, and a unit test without one', () => {
      expect(write('e2e/functional/new.spec.ts', { content: `${reason}\n` }).status).toBe(0);
      expect(write('electron/new.test.ts', { content: 'const a = 1;\n' }).status).toBe(0);
    });
  });

  describe('guard-output', () => {
    const big = () => {
      writeFileSync(join(project, 'big.txt'), 'x\n'.repeat(400));
      writeFileSync(join(project, 'small.txt'), 'x\n');
      writeFileSync(join(project, 'wide.txt'), `${'x'.repeat(13_000)}\n`);
    };

    it.each([
      'cat a.ts b.ts',
      'cd x && cat a.ts b.ts | head',
      'cat src/*.ts',
      'cat big.txt',
      'cat wide.txt',
      "cat wide.txt; python3 - <<'EOF'\nprint(1)\nEOF",
      "python3 - <<'EOF'\nprint(1)\nEOF\ngit show abc",
      'cat <<-END\n\tbody\n\tEND\nnpm ci',
      'grep x <<<"$y" && cat a.ts b.ts',
      'gh run view 1 --log',
      'gh pr diff 3',
      'npm ci',
      'git show abc',
      'git diff origin/master...HEAD -- a.ts',
      'gh issue view 3',
    ])('blocks %s', (command) => {
      big();

      expect(run('guard-output.sh', { command }).status).toBe(2);
    });

    it.each([
      'cat small.txt',
      'cat big.txt | head -50',
      'cat > out.txt',
      "cat <<'EOF'\ncat a b\nEOF",
      'cat <<EOF > notes.md\ngit diff\nnpm ci\nEOF',
      'cat wide.txt | head -c 2000',
      'git commit -m "cat a b"',
      'gh run view 1 --log-failed | tail -n 100',
      'gh pr diff 3 > diff.txt',
      'gh run view 1',
      'npm ci 2>&1 | tail -5',
      'grep -n x a.ts b.ts',
      'git show abc --stat',
      'git diff --name-only',
      'git diff | head -n 100',
      'git show abc > out.txt',
      'gh issue view 3 --json title -q .title',
    ])('allows %s', (command) => {
      big();

      expect(run('guard-output.sh', { command }).status).toBe(0);
    });
  });

  describe('guard-read', () => {
    const read = (toolInput: object) => run('guard-read.sh', toolInput);

    it('blocks a whole file of over 300 lines', () => {
      writeFileSync(join(project, 'long.txt'), 'x\n'.repeat(400));

      expect(read({ file_path: join(project, 'long.txt') }).status).toBe(2);
    });

    it('blocks a whole file of a few long lines', () => {
      writeFileSync(join(project, 'wide.txt'), `${'x'.repeat(13_000)}\n`);

      expect(read({ file_path: join(project, 'wide.txt') }).status).toBe(2);
      expect(read({ file_path: join(project, 'wide.txt'), limit: 80 }).status).toBe(0);
    });

    it('allows a range, a short file, a missing file and a binary one', () => {
      writeFileSync(join(project, 'long.txt'), 'x\n'.repeat(400));
      writeFileSync(join(project, 'short.txt'), 'x\n');
      writeFileSync(join(project, 'bin.dat'), Buffer.alloc(5000, 0));

      expect(read({ file_path: join(project, 'long.txt'), limit: 80 }).status).toBe(0);
      expect(read({ file_path: join(project, 'long.txt'), offset: 100 }).status).toBe(0);
      expect(read({ file_path: join(project, 'short.txt') }).status).toBe(0);
      expect(read({ file_path: join(project, 'missing.txt') }).status).toBe(0);
      expect(read({ file_path: join(project, 'bin.dat') }).status).toBe(0);
    });
  });

  describe('edit-nudge', () => {
    const nudge = (command: string, session: string) =>
      spawnSync('bash', [join(hooks, 'edit-nudge.sh')], {
        input: JSON.stringify({ tool_input: { command }, session_id: session }),
        encoding: 'utf8',
        env: { ...process.env, TMPDIR: project },
      });

    it.each(["sed -i 's/a/b/' x.ts", "cd y && sed -E -i 's/a/b/' x.ts", "python3 - <<'EOF'\nprint(1)\nEOF", "python3 -I - <<'EOF'\nEOF"])(
      'says it for %s',
      (command) => {
        expect(nudge(command, `edit-${command.length}`).stdout).toContain('Edit tool');
      }
    );

    it.each(['sed -n 1,5p x.ts', 'python3 script.py', 'git status', "echo 'sed -i'"])('stays quiet for %s', (command) => {
      expect(nudge(command, 'quiet-edit').stdout).toBe('');
    });

    it('says it once per session', () => {
      expect(nudge("sed -i 's/a/b/' x.ts", 'once').stdout).toContain('Edit tool');
      expect(nudge("sed -i 's/a/b/' x.ts", 'once').stdout).toBe('');
    });
  });

  describe('session-state', () => {
    const state = (path: string) =>
      spawnSync('bash', [join(hooks, 'session-state.sh')], {
        cwd: path,
        encoding: 'utf8',
        env: { ...process.env, PATH: `${join(project, 'bin')}:${process.env.PATH}` },
      });

    it('says the branch, the uncommitted files and the pull request', () => {
      const repo = join(project, 'repo');
      mkdirSync(join(project, 'bin'), { recursive: true });
      mkdirSync(repo);
      writeFileSync(join(project, 'bin', 'gh'), '#!/bin/sh\necho "#7 OPEN"\n', { mode: 0o755 });
      ['init -q -b work', '-c user.name=t -c user.email=t@t commit -q --allow-empty -m first'].forEach((args) =>
        spawnSync('git', args.split(' '), { cwd: repo })
      );
      writeFileSync(join(repo, 'new.txt'), 'x');

      const { stdout } = state(repo);

      expect(JSON.parse(stdout).hookSpecificOutput.additionalContext).toContain(
        'Branch work, ? commits ahead of origin/master, 1 uncommitted files, pull request: #7 OPEN'
      );
    });

    it('works without the timeout command, which macOS does not have', () => {
      const repo = join(project, 'repo');
      const bare = join(project, 'bare');
      mkdirSync(bare, { recursive: true });
      ['git', 'jq', 'wc', 'tr'].forEach((tool) => {
        const path = spawnSync('sh', ['-c', `command -v ${tool}`], { encoding: 'utf8' }).stdout.trim();
        symlinkSync(path, join(bare, tool));
      });
      writeFileSync(join(bare, 'gh'), '#!/bin/sh\necho "#7 OPEN"\n', { mode: 0o755 });

      const { stdout } = spawnSync(spawnSync('sh', ['-c', 'command -v bash'], { encoding: 'utf8' }).stdout.trim(), [join(hooks, 'session-state.sh')], {
        cwd: repo,
        encoding: 'utf8',
        env: { ...process.env, PATH: bare },
      });

      expect(JSON.parse(stdout).hookSpecificOutput.additionalContext).toContain('pull request: #7 OPEN');
    });

    it('says nothing outside a repository', () => {
      expect(state(tmpdir()).stdout).toBe('');
    });
  });

  describe('context-nudge', () => {
    const nudge = (tokens: number, session: string) => {
      const transcript = join(project, `${session}.jsonl`);
      writeFileSync(
        transcript,
        `${JSON.stringify({ type: 'assistant', message: { usage: { input_tokens: 2, cache_creation_input_tokens: 1000, cache_read_input_tokens: tokens } } })}\n`
      );
      const { status, stdout } = spawnSync('bash', [join(hooks, 'context-nudge.sh')], {
        input: JSON.stringify({ transcript_path: transcript, session_id: session }),
        encoding: 'utf8',
        env: { ...process.env, TMPDIR: project },
      });
      return { status, stdout };
    };

    it('stays quiet below 120K', () => {
      expect(nudge(100000, 'quiet').stdout).toBe('');
    });

    it('says it once per level', () => {
      expect(nudge(130000, 'levels').stdout).toContain('/handoff');
      expect(nudge(140000, 'levels').stdout).toBe('');
      expect(nudge(170000, 'levels').stdout).toContain('171K');
      expect(nudge(180000, 'levels').stdout).toBe('');
    });
  });

  describe('idle-warning', () => {
    // One clock for every send: the hook tells idle periods apart by the transcript's second.
    const now = Date.now();
    const send = (minutes: number, tokens: number, session: string, prompt = 'go on') => {
      const transcript = join(project, `${session}.jsonl`);
      const timestamp = new Date(now - minutes * 60_000).toISOString();
      writeFileSync(transcript, `${JSON.stringify({ type: 'assistant', timestamp, message: { usage: { cache_read_input_tokens: tokens } } })}\n`);
      return spawnSync('bash', [join(hooks, 'idle-warning.sh')], {
        input: JSON.stringify({ transcript_path: transcript, session_id: session, prompt }),
        encoding: 'utf8',
        env: { ...process.env, TMPDIR: project },
      }).stdout;
    };

    it('holds a message back once after an hour with a large context', () => {
      expect(send(70, 150000, 'idle')).toContain('150K');
      expect(send(70, 150000, 'idle')).toBe('');
    });

    it.each([
      [10, 150000, 'go on'],
      [70, 40000, 'go on'],
      [70, 150000, '/handoff'],
      [70, 150000, '<task-notification>done</task-notification>'],
    ])('lets through after %i minutes at %i tokens: %s', (minutes, tokens, prompt) => {
      expect(send(minutes, tokens, `pass-${minutes}-${tokens}`, prompt)).toBe('');
    });
  });

  describe('repeat-failure', () => {
    const fail = (command: string) =>
      spawnSync('bash', [join(hooks, 'repeat-failure.sh')], {
        input: JSON.stringify({ session_id: 'failing', tool_input: { command } }),
        encoding: 'utf8',
        env: { ...process.env, TMPDIR: project },
      }).stdout;

    it('speaks on the third failure of the same command and not after another one', () => {
      expect([fail('npm test'), fail('npm test')]).toEqual(['', '']);
      expect(fail('npm test')).toContain('3 times');
      expect(fail('npm run lint')).toBe('');
    });
  });

  describe('no-ascii-preview', () => {
    it('blocks a question with a preview and allows one without', () => {
      const question = (option: Record<string, string>) => ({
        questions: [{ question: 'Which?', header: 'Layout', multiSelect: false, options: [option, { label: 'B', description: 'b' }] }],
      });

      expect(run('no-ascii-preview.sh', question({ label: 'A', description: 'a', preview: '+--+' })).status).toBe(2);
      expect(run('no-ascii-preview.sh', question({ label: 'A', description: 'a' })).status).toBe(0);
    });
  });

  describe('push-gate', () => {
    it.each(['npm run build', 'git status', 'git log push.txt', 'gh pr view 3'])('ignores %s', (command) => {
      expect(run('push-gate.sh', { command }).status).toBe(0);
    });
  });

  describe('session-node', () => {
    it('does nothing without an environment file', () => {
      expect(run('session-node.sh', {}, { CLAUDE_ENV_FILE: '' }).status).toBe(0);
    });
  });

  describe('payload of the file tools of Hermes', () => {
    it('guard-edit finds a shipped migration by its relative path', () => {
      expect(run('guard-edit.sh', { path: 'migrations/001-shipped.sql', new_string: 'x' }).status).toBe(2);
      expect(run('guard-edit.sh', { path: 'migrations/002-new.sql', content: 'x' }).status).toBe(0);
    });

    it('guard-edit finds the version of package.json', () => {
      expect(run('guard-edit.sh', { path: 'package.json', old_string: '"version": "26.10.1"', new_string: '"version": "26.10.2"' }).status).toBe(2);
    });

    it('guard-edit finds the file when the project is reached through a symlink', () => {
      const link = `${project}-link`;
      symlinkSync(project, link);

      try {
        expect(run('guard-edit.sh', { file_path: join(link, 'migrations/001-shipped.sql'), new_string: 'x' }, { CLAUDE_PROJECT_DIR: project }).status).toBe(2);
      } finally {
        rmSync(link);
      }
    });

    it('guard-read blocks a whole long file by its path', () => {
      writeFileSync(join(project, 'long.txt'), 'line\n'.repeat(400));

      expect(run('guard-read.sh', { path: 'long.txt' }).status).toBe(2);
      expect(run('guard-read.sh', { path: 'long.txt', limit: 50 }).status).toBe(0);
    });
  });
  describe('OpenCode', () => {
    let repo: string;

    beforeAll(() => {
      repo = mkdtempSync(join(tmpdir(), 'tunelle-opencode-'));
      symlinkSync(resolve(hooks, '..'), join(repo, 'scripts'));
      writeFileSync(join(repo, 'package.json'), JSON.stringify({ name: 'x', version: '26.10.1' }));
      spawnSync('git', ['init', '-q', '-b', 'feat-x'], { cwd: repo });
      mkdirSync(join(repo, '.hermes/plans'), { recursive: true });
      writeFileSync(join(repo, '.hermes/plans/feat-x.md'), '- [ ] the step of the plan\n');
    });

    afterAll(() => rmSync(repo, { recursive: true, force: true }));

    it('gives the file tools the names of the hooks', () => {
      expect(toToolInput({ filePath: 'a.ts', oldString: 'x', newString: 'y', content: 'z' })).toEqual({
        file_path: 'a.ts',
        old_string: 'x',
        new_string: 'y',
        content: 'z',
      });
    });

    it.each([
      ['shell', { command: 'npx prettier --write a.ts' }, 'npm run lint:fix'],
      ['edit', { path: 'package.json', oldString: 'a', newString: 'a' }, 'nothing changes'],
      ['edit', { filePath: 'package.json', oldString: '"version": "26.10.1"', newString: '"version": "26.10.2"' }, 'never edit version'],
    ])('blocks %j of %s with the message of the hook', async (tool, input, message) => {
      const { blocked } = await checkToolCall(repo, tool, input);

      expect(blocked).toContain(message);
    });

    it('lets a harmless call through unchanged', async () => {
      expect(await checkToolCall(repo, 'shell', { command: 'ls' })).toEqual({ input: { command: 'ls' } });
    });

    it('adds the model it is given to a commit', async () => {
      const { blocked, input } = await checkToolCall(repo, 'shell', { command: 'git commit -m "x"' }, { AGENT_MODEL: 'opencode/test-model' });

      expect({ blocked, input }).toEqual({ input: { command: `git commit -m "x" -m 'Model used: opencode/test-model'` } });
    });

    it('gives the plan of the branch', async () => {
      expect(await planContext(repo, 'session-1')).toContain('- [ ] the step of the plan');
    });
  });
});
