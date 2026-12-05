import { execFileSync } from 'child_process';
import { z } from 'zod';

// usage: tsx scripts/checks/ci-compare.ts [pr number]   the failed jobs of a pull request (default: the one of the current branch) against the same
// jobs of the latest runs on master: a failure that master has too is not caused by the change. See docs/development/ci.md.
const jobsSchema = z.object({ jobs: z.array(z.object({ name: z.string(), conclusion: z.string() })) });
const runsSchema = z.array(z.object({ databaseId: z.number(), workflowName: z.string(), headSha: z.string() }));
const pullSchema = z.object({ number: z.number(), headRefName: z.string(), headRefOid: z.string() });

type Job = z.infer<typeof jobsSchema>['jobs'][number];
type Verdict = 'new' | 'also on master' | 'not run on master' | 'fixed';

const gh = (args: string[]) => execFileSync('gh', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });

const verdictOf = (branch: Job, master?: Job): Verdict | undefined =>
  [
    branch.conclusion === 'failure' && master?.conclusion === 'success' && 'new',
    branch.conclusion === 'failure' && master?.conclusion === 'failure' && 'also on master',
    branch.conclusion === 'failure' && !master && 'not run on master',
    branch.conclusion === 'success' && master?.conclusion === 'failure' && 'fixed',
  ].find((verdict): verdict is Verdict => typeof verdict === 'string');

const compareJobs = (branchJobs: Job[], masterJobs: Job[]) =>
  branchJobs
    .map((job) => ({
      name: job.name,
      verdict: verdictOf(
        job,
        masterJobs.find((other) => other.name === job.name)
      ),
    }))
    .filter((result): result is { name: string; verdict: Verdict } => result.verdict !== undefined);

const latestPerWorkflow = (runs: z.infer<typeof runsSchema>) =>
  runs.filter((run, index) => runs.findIndex((other) => other.workflowName === run.workflowName) === index);

const jobsOf = (run: number) => jobsSchema.parse(JSON.parse(gh(['run', 'view', String(run), '--json', 'jobs']))).jobs;

const runsOf = (args: string[]) => runsSchema.parse(JSON.parse(gh(['run', 'list', ...args, '--limit', '30', '--json', 'databaseId,workflowName,headSha'])));

const jobsOfRuns = (runs: z.infer<typeof runsSchema>) => latestPerWorkflow(runs).flatMap((run) => jobsOf(run.databaseId));

if (require.main === module) {
  const [number] = process.argv.slice(2);
  const pull = pullSchema.parse(JSON.parse(gh(['pr', 'view', ...(number ? [number] : []), '--json', 'number,headRefName,headRefOid'])));
  const branchRuns = runsOf(['--commit', pull.headRefOid]);
  const masterRuns = runsOf(['--branch', 'master', '--status', 'completed']);
  console.log(
    `pull request ${pull.number} (${pull.headRefName}) at ${pull.headRefOid}: ${branchRuns.length} runs; master at ${masterRuns[0]?.headSha ?? 'unknown'}`
  );
  const results = compareJobs(jobsOfRuns(branchRuns), jobsOfRuns(masterRuns));
  results.forEach(({ name, verdict }) => console.log(`${verdict.toUpperCase()}: ${name}`));
  console.log(results.length ? '' : 'no failed job on the branch');
  process.exitCode = results.some(({ verdict }) => verdict === 'new' || verdict === 'not run on master') ? 1 : 0;
}

export { compareJobs, latestPerWorkflow };
