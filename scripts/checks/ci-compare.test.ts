import { describe, expect, it } from 'vitest';
import { compareJobs, latestPerWorkflow } from './ci-compare';

const job = (name: string, conclusion: string) => ({ name, conclusion });

describe('compareJobs', () => {
  it('tells a new failure from one that master has too, a job master did not run, and a fix', () => {
    const branch = [
      job('test / linux', 'failure'),
      job('test / windows', 'failure'),
      job('dist / flatpak', 'failure'),
      job('lint', 'success'),
      job('build', 'success'),
    ];
    const master = [job('test / linux', 'success'), job('test / windows', 'failure'), job('lint', 'failure'), job('build', 'success')];

    expect(compareJobs(branch, master)).toEqual([
      { name: 'test / linux', verdict: 'new' },
      { name: 'test / windows', verdict: 'also on master' },
      { name: 'dist / flatpak', verdict: 'not run on master' },
      { name: 'lint', verdict: 'fixed' },
    ]);
  });

  it('says nothing when every job passes or has not finished', () => {
    expect(compareJobs([job('lint', 'success'), job('test', '')], [job('lint', 'success'), job('test', 'failure')])).toEqual([]);
  });
});

describe('latestPerWorkflow', () => {
  it('keeps the first, newest, run of each workflow', () => {
    const runs = [
      { databaseId: 3, workflowName: 'build', headSha: 'c' },
      { databaseId: 2, workflowName: 'dist', headSha: 'c' },
      { databaseId: 1, workflowName: 'build', headSha: 'b' },
    ];

    expect(latestPerWorkflow(runs).map((run) => run.databaseId)).toEqual([3, 2]);
  });
});
