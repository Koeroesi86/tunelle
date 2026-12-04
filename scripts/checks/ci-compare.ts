import { spawnSync } from 'child_process';

// ci-compare: Compare current branch checks against master and highlight new vs existing issues.
// Usage: npx tsx scripts/checks/ci-compare.ts
// Reports which checks pass on both, which fail on current but passed on master, and vice versa.
const checks = ['lint', 'fallow', 'typecheck', 'test:coverage', 'test:integration', 'security:electron', 'build'];

interface CheckResult {
  name: string;
  master: boolean;
  current: boolean;
  newOnly: boolean;
}

const runNpm = (args: string[]) => {
  const { status, stdout, stderr } = spawnSync('npm', args, { encoding: 'utf8', shell: process.platform === 'win32', maxBuffer: 64 * 1024 * 1024 });
  return { ok: status === 0, output: `${stdout ?? ''}${stderr ?? ''}` };
};

const runChecks = (list: string[]) => {
  return list
    .map((name) => {
      const currentRun =
        name === 'test:coverage'
          ? 'run test:coverage'
          : name === 'test:integration'
            ? 'run test:integration'
            : name === 'security:electron'
              ? 'run security:electron'
              : name === 'build'
                ? 'run build'
                : name === 'lint'
                  ? 'run lint'
                  : name === 'fallow'
                    ? 'run fallow'
                    : name === 'typecheck'
                      ? 'run typecheck'
                      : '';
      const masterRun =
        name === 'test:coverage'
          ? 'run test:coverage'
          : name === 'test:integration'
            ? 'run test:integration'
            : name === 'security:electron'
              ? 'run security:electron'
              : name === 'build'
                ? 'run build'
                : name === 'lint'
                  ? 'run lint'
                  : name === 'fallow'
                    ? 'run fallow'
                    : name === 'typecheck'
                      ? 'run typecheck'
                      : '';
      const m = runNpm([...process.argv.slice(2), masterRun]);
      const c = runNpm([...process.argv.slice(2), currentRun]);
      return {
        name,
        master: m.ok,
        current: c.ok,
        newOnly: m.ok !== c.ok,
      };
    })
    .filter((r) => !r.newOnly && !r.master && !r.current); // only flag new or different
};

const report = (results: CheckResult[]) =>
  results.map((r) => (r.newOnly ? `NEW FAILURE: ${r.name}` : r.master && r.current ? 'OK' : r.master && !r.current ? `BROKEN: ${r.name}` : '')).join('\n');

if (require.main === module) {
  const results = runChecks(checks);
  console.log(report(results));
  process.exit(1); // exit non-zero if any new failures
}

export { runChecks };
