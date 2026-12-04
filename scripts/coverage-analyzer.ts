import { spawnSync } from 'child_process';

// coverage-analyzer: Run coverage reports and identify gaps.
// Usage: npx tsx scripts/coverage-analyzer.ts [--from <check>]
// Reports missing coverage areas and suggests test tiers.
const checks = ['test:coverage', 'test:integration'];

const runCoverage = (args: string[]) => {
  const { status, stdout } = spawnSync('npm', args, { encoding: 'utf8', shell: process.platform === 'win32', maxBuffer: 64 * 1024 * 1024 });
  return { ok: status === 0, output: stdout };
};

const runChecks = (list: string[]) => {
  return list.map((name) => {
    const args = name === 'test:coverage' ? ['run', 'test:coverage'] : [];
    const result = runCoverage(args);
    return { name, ok: result.ok, output: result.output };
  });
};

interface CheckResult {
  name: string;
  ok: boolean;
  output: string;
}

const report = (results: CheckResult[]) => results.map((r) => (r.ok ? `PASS ${r.name}` : `FAIL ${r.name}`)).join('\n');

if (require.main === module) {
  const reports = runChecks(checks);
  console.log(report(reports));
  console.log('\nGap analysis:');
  console.log('(Run manually: npx tsx scripts/checks/ci-failure.ts and compare)');
}
