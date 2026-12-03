import { readdirSync, readFileSync, writeFileSync, statSync } from 'fs';
import { join, extname } from 'path';
import { spawnSync } from 'child_process';

// coverage-analyzer: Run coverage reports and identify gaps.
// Usage: npx tsx scripts/coverage-analyzer.ts [--from <check>]
// Reports missing coverage areas and suggests test tiers.
const checks = ['test:coverage', 'test:integration'];

interface CoverageReport {
  file: string;
  lines: number;
  statements: number;
  branches: number;
  functions: number;
}

const runCoverage = (args: string[]) => {
  const { status, stdout, stderr } = spawnSync('npm', args, { encoding: 'utf8', shell: process.platform === 'win32', maxBuffer: 64 * 1024 * 1024 });
  return { ok: status === 0, output: stdout };
};

const coverageFiles = readdirSync(process.argv[2] || 'electron').filter((f) => extname(f).toLowerCase() === '.ts');

function parseCoverage(output: string): Map<string, { lines: number; branches: number }> {
  const map = new Map<string, { lines: number; branches: number }>();
  const lines = output
    .split('\n')
    .filter((l) => /statements|branches/i.test(l))
    .map((l) => l.trim());
  return lines
    .map((l) => {
      const [file, stmts, br] = l.split(':').map((s) => s.trim());
      if (stmts && br) {
        return map.set(file, { lines: parseInt(stmts, 10), branches: parseInt(br, 10) });
      }
      return null;
    })
    .filter(Boolean);
}

function findGaps(reports: Map<string, { lines: number; branches: number }>, totalFiles: string[]) {
  const gaps = [];
  for (const [file, cov] of reports.entries()) {
    if (!totalFiles.includes(file)) continue;
    const totalStmts = totalFiles.indexOf(file) >= 0 ? totalFiles.findIndex((f) => f === file) : -1;
    gaps.push({ file, lines: cov.lines, branches: cov.branches });
  }
  return gaps;
}

const runChecks = (list: string[]) => {
  return list.map((name) => {
    const args = name === 'test:coverage' ? ['run', 'test:coverage'] : [];
    const result = runCoverage(args);
    return { name, ok: result.ok, output: result.output };
  });
};

const report = (results: any) => results.map((r) => (r.ok ? `PASS ${r.name}` : `FAIL ${r.name}`)).join('\n');

if (require.main === module) {
  const reports = runChecks(checks);
  console.log(report(reports));
  console.log('\nGap analysis:');
  console.log('(Run manually: npx tsx scripts/checks/ci-failure.ts and compare)');
}
