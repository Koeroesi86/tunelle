import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import { describe, expect, it } from 'vitest';

// the rules of .claude/rules/workflows.md that a script can check
const directory = __dirname;
const workflows = readdirSync(directory)
  .filter((name) => name.endsWith('.yml'))
  .map((name) => [name, readFileSync(join(directory, name), 'utf8')]);
const read = (name: string) => {
  const found = workflows.find(([file]) => file === name);
  if (!found) throw new Error(`No workflow ${name}`);

  return found[1];
};

const actionsDirectory = join(directory, '..', 'actions');
const actions = readdirSync(actionsDirectory).map((name) => [name, readFileSync(join(actionsDirectory, name, 'action.yml'), 'utf8')]);

describe('workflows', () => {
  it.each(actions)('the action %s has no unquoted value with a colon and a space, which is not valid YAML', (_name, text) => {
    expect(text).not.toMatch(/^\s*[\w-]+: [^'"|>\n][^\n]*: /m);
  });

  it.each(workflows)('%s skips no check to pass', (name, text) => {
    expect(text).not.toMatch(/continue-on-error|--no-verify/);
  });

  it.each(workflows)('%s sets permissions', (name, text) => {
    expect(text).toMatch(/^\s*permissions:/m);
  });

  it.each(workflows)('%s passes untrusted input through env', (name, text) => {
    const interpolated = text
      .split('\n')
      .filter((line) =>
        /\$\{\{\s*github\.(head_ref|event\.(pull_request\.(title|body|head\.ref)|head_commit\.message|issue\.(title|body)|comment\.body))/.test(line)
      )
      .filter((line) => !/^\s+[A-Z_]+: \$\{\{/.test(line));

    expect(interpolated).toEqual([]);
  });

  it.each(['test.yml', 'dist.yml'])('%s runs on Linux, macOS and Windows without fail-fast', (name) => {
    const text = read(name);

    expect(text).toMatch(/fail-fast: false/);
    expect(text).toMatch(/ubuntu/);
    expect(text).toMatch(/macos/);
    expect(text).toMatch(/windows/);
  });

  it('test.yml also runs the tests and the end to end tests on Ubuntu 22.04, the system the AppImage is built for', () => {
    const text = read('test.yml');

    expect(text).toMatch(/\{"os":"ubuntu-22\.04","platform":"linux","arch":"x64","pr":false\}/);
    expect(text).toMatch(/\{"os":"ubuntu-22\.04-arm","platform":"linux","arch":"arm64","pr":false\}/);
  });

  // a pull request runs one system of each kind unless it has the full-ci label; master and releases run all (docs/development/ci.md)
  it.each(['test.yml', 'dist.yml'])('%s runs every system by default and one of each kind when full is false', (name) => {
    const text = read(name);
    const systems = [...text.matchAll(/\{"os":"([^"]+)"[^}]*"pr":(true|false)\}/g)];

    expect(text).toMatch(/\n      full:\n\s+type: boolean\n\s+default: true\n/);
    expect(systems).toHaveLength(8);
    expect(systems.filter(([, , pr]) => pr === 'true').map(([, os]) => os.replace(/-.*|\.\d+/g, ''))).toEqual(['ubuntu', 'macos', 'windows']);
  });

  it('pr-checks.yml passes full only with the full-ci label, and starts again when a label changes', () => {
    const text = read('pr-checks.yml');

    expect(text.match(/full: \$\{\{ contains\(github\.event\.pull_request\.labels\.\*\.name, 'full-ci'\) \}\}/g)).toHaveLength(2);
    expect(text).toMatch(/types: \[opened, synchronize, reopened, labeled, unlabeled\]/);
    ['build.yml', 'release.yml'].forEach((name) => expect(read(name)).not.toMatch(/full:/));
  });

  it('dist.yml installs the arm64 Store package only when the arm64 package was built', () => {
    expect(read('dist.yml').split('\n  certification-arm64:\n')[1].split('\n\n')[0]).toContain('if: inputs.full');
  });

  it('test.yml runs the cheap checks first', () => {
    const text = read('test.yml');
    const order = [
      'npm run lint',
      'npm run fallow',
      'npm run typecheck',
      'npm run test:coverage',
      'npm run test:integration',
      'npm run build',
      'npm run test:e2e',
    ].map((command) => text.indexOf(command));

    expect(order.every((index) => index >= 0)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it('test.yml runs axe in a job of its own on Ubuntu, and the end to end tests of every system leave it out', () => {
    const text = read('test.yml');
    const job = text.slice(text.indexOf('\n  accessibility:'));

    expect(job).toMatch(/runs-on: ubuntu-latest/);
    expect(job).toContain('run: npm run test:a11y');
    expect(job).toMatch(/restore-ffmpeg\n\s+with:\n\s+platform: linux\n\s+arch: x64/);
    expect(job).not.toContain('matrix');
    expect(text.slice(0, text.indexOf('\n  accessibility:'))).not.toContain('test:a11y');
    expect(readFileSync(join(__dirname, '../../playwright.config.ts'), 'utf8')).toMatch(/name: 'e2e', testDir: 'e2e\/functional' \}/);
  });

  it('test.yml runs the static checks once on Linux, beside the jobs of every system', () => {
    const text = read('test.yml');

    expect(text).toMatch(/\n  static:\n(?:.*\n)*?    runs-on: ubuntu-latest\n/);
    expect(text).not.toMatch(/needs: static/);
  });

  it('pr-checks.yml packages beside the tests, and required-checks needs both', () => {
    expect(read('pr-checks.yml')).not.toMatch(/\n  dist:\n\s+needs:/);
  });

  // appimage.github.io tests the AppImage on the oldest supported Ubuntu LTS: a native module built on a newer one needs a newer glibc (npm run check:dist)
  it('dist.yml builds the AppImage on Ubuntu 22.04 and the Flatpak on the latest', () => {
    const text = read('dist.yml');

    expect(text).toContain('{"os":"ubuntu-22.04","platform":"linux","arch":"x64","package":"appimage"');
    expect(text).toContain('{"os":"ubuntu-22.04-arm","platform":"linux","arch":"arm64","package":"appimage"');
    expect(text).toContain('{"os":"ubuntu-latest","platform":"linux","arch":"x64","package":"flatpak"');
  });

  it('dist.yml makes the zsync file of the AppImage before the contents of the package are checked', () => {
    const text = read('dist.yml');
    const zsync = text.indexOf('node scripts/release/zsync.js');

    expect(zsync).toBeGreaterThan(text.indexOf('run: npm run dist'));
    expect(zsync).toBeLessThan(text.indexOf('run: npm run check:dist'));
    expect(text).toMatch(/if: matrix\.package == 'appimage'\n\s+run: \|\n\s+install\(\).*zsync/);
  });

  it('dist.yml packages the ffmpeg that ffmpeg.yml cached for the system of the job, before npm run dist', () => {
    const text = read('dist.yml');
    const restore = text.indexOf('uses: ./.github/actions/restore-ffmpeg');

    expect(text).toMatch(/\n  ffmpeg:\n\s+uses: \.\/\.github\/workflows\/ffmpeg\.yml/);
    expect(text).toMatch(/\n  dist:\n\s+needs: \[ffmpeg, plan\]\n/);
    expect(restore).toBeGreaterThan(0);
    expect(restore).toBeLessThan(text.indexOf('run: npm run dist'));
  });

  it('test.yml runs the integration tests of every system after it got the ffmpeg of the system, so required-checks waits for them', () => {
    const text = read('test.yml');

    expect(text.indexOf('run: npm run test:integration')).toBeGreaterThan(text.indexOf('uses: ./.github/actions/restore-ffmpeg'));
    expect(read('pr-checks.yml')).toMatch(/needs: \[test, /);
  });

  it('test.yml gets the ffmpeg of the system of the job before the end to end tests', () => {
    const text = read('test.yml');
    const restore = text.indexOf('uses: ./.github/actions/restore-ffmpeg');

    expect(text).toMatch(/\n  ffmpeg:\n\s+uses: \.\/\.github\/workflows\/ffmpeg\.yml\n/);
    expect(text).toMatch(/\n  test:\n\s+name: [^\n]+\n\s+needs: \[ffmpeg, plan\]\n/);
    expect(restore).toBeGreaterThan(0);
    expect(restore).toBeLessThan(text.indexOf('run: npm run test:e2e'));
  });

  it('ffmpeg.yml builds only the systems that its planning job found without a cache, and the consumers restore the key it saves', () => {
    const text = read('ffmpeg.yml');
    const hash = "hashFiles('scripts/ffmpeg/ffmpeg-source.json', 'scripts/ffmpeg/ffmpeg-build.js')";

    expect(text).toMatch(/\n  build:\n\s+name: [^\n]+\n\s+needs: plan\n\s+if: needs\.plan\.outputs\.missing != '\[\]'\n/);
    expect(text).toContain('include: ${{ fromJSON(needs.plan.outputs.missing) }}');
    expect(text).toContain('actions: read');
    expect(text).toContain(`key: ffmpeg-\${{ matrix.platform }}-\${{ matrix.arch }}-\${{ ${hash} }}`);
    expect(text).toContain(`HASH: \${{ ${hash} }}`);
    const action = readFileSync(join(directory, '../actions/restore-ffmpeg/action.yml'), 'utf8');

    expect(action).toContain(`key: ffmpeg-\${{ inputs.platform }}-\${{ inputs.arch }}-\${{ ${hash} }}`);
    expect(action).toContain('fail-on-cache-miss: true');
  });

  it('every workflow that reaches ffmpeg.yml grants actions: read, as a called workflow gets at most what its caller has (else the run fails to start)', () => {
    const callers = workflows.filter(([name, text]) => name !== 'ffmpeg.yml' && /uses: \.\/\.github\/workflows\/(test|dist)\.yml/.test(text));

    expect(callers.map(([name]) => name).sort()).toEqual(['build.yml', 'pr-checks.yml', 'release.yml']);
    callers.forEach(([, text]) => expect(text).toMatch(/\npermissions:\n(\s+#[^\n]*\n)?\s+actions: read\n/));
  });

  it('the planning job of ffmpeg.yml lists every system that the callers restore', () => {
    const planned = [...read('ffmpeg.yml').matchAll(/"platform":"(\w+)","arch":"(\w+)"/g)].map((match) => `${match[1]}-${match[2]}`).sort();
    const used = ['test.yml', 'dist.yml'].flatMap((name) =>
      [...read(name).matchAll(/"platform":"(linux|macos|windows)","arch":"(x64|arm64)"/g)].map((match) => `${match[1]}-${match[2]}`)
    );

    expect(planned).toHaveLength(6);
    expect([...new Set(used)].every((system) => planned.includes(system))).toBe(true);
  });

  it('ffmpeg.yml keeps the source tarball by its sha256, apart from the build, and passes the place to the script', () => {
    const text = read('ffmpeg.yml');

    expect(text).toMatch(/key: ffmpeg-source-\$\{\{ matrix\.os \}\}-\$\{\{ steps\.pin\.outputs\.sha256 \}\}/);
    expect(text).toMatch(/ffmpeg-build\.js "\$RUNNER_TEMP\/ffmpeg" "\$RUNNER_TEMP\/ffmpeg-source"/);
    expect(text.indexOf('actions/cache/restore')).toBeLessThan(text.indexOf('node scripts/ffmpeg/ffmpeg-build.js'));
    expect(text.indexOf('node scripts/ffmpeg/ffmpeg-build.js')).toBeLessThan(text.indexOf('actions/cache/save'));
  });

  it('test.yml gives the end to end tests more minutes than Playwright takes before it stops itself and writes the report', () => {
    const step = Number(/name: End to end tests\n\s+timeout-minutes: (\d+)/.exec(read('test.yml'))?.[1]);
    const playwright = Number(/globalTimeout: process\.env\.CI \? (\d+) \* 60_000/.exec(readFileSync('playwright.config.ts', 'utf8'))?.[1]);

    expect(playwright).toBeGreaterThan(0);
    expect(step).toBeGreaterThan(playwright);
  });

  it('test.yml keeps the report of the end to end tests', () => {
    const text = read('test.yml');

    expect(text).toMatch(/name: e2e-report-/);
    expect(text).toMatch(/playwright-report/);
  });

  it('dist.yml runs the certification of the Store package on the Windows x64 package it built', () => {
    const text = read('dist.yml');

    expect(text).toMatch(/needs: dist\n\s+uses: \.\/\.github\/workflows\/wack\.yml\n\s+with:\n\s+artifact: dist-windows-x64/);
  });

  it('dist.yml also installs and starts the arm64 Store package on an arm64 runner, which has no certification kit', () => {
    const job = read('dist.yml').split('\n  certification-arm64:\n')[1].split('\n\n')[0];

    expect(job).toContain('needs: dist');
    expect(job).toContain('uses: ./.github/workflows/wack.yml');
    expect(job).toContain('artifact: dist-windows-arm64');
    expect(job).toContain('arch: arm64');
  });

  it('wack.yml runs the kit only for the x64 package and the arm64 package on windows-11-arm', () => {
    const text = read('wack.yml');

    expect(text).toMatch(/runs-on: \$\{\{ inputs\.arch == 'arm64' && 'windows-11-arm' \|\| 'windows-2025' \}\}/);
    expect(text).toMatch(/- name: Run the Windows App Certification Kit\n\s+if: inputs\.arch != 'arm64'/);
    expect(text).toMatch(/- name: Install the package and watch for requests to GitHub\n\s+shell: pwsh/);
  });

  it('pages.yml signs the Flatpak repository with a secret and release.yml hands the secrets on', () => {
    expect(read('pages.yml')).toMatch(/FLATPAK_GPG_PRIVATE_KEY: \$\{\{ secrets\.FLATPAK_GPG_PRIVATE_KEY \}\}/);
    expect(read('release.yml')).toMatch(/uses: \.\/\.github\/workflows\/pages\.yml\n(?:\s+#.*\n)?\s+secrets: inherit/);
  });

  it('test.yml keeps the downloads of apt between runs, also after a failed install, and installs before it validates', () => {
    const text = read('test.yml');

    expect(text.indexOf('actions/cache/restore')).toBeLessThan(text.indexOf('apt-get install'));
    expect(text.indexOf('apt-get install')).toBeLessThan(text.indexOf('actions/cache/save'));
    expect(text.indexOf('actions/cache/save')).toBeLessThan(text.indexOf('appstreamcli validate'));
    expect(text).toMatch(/Dir::Cache::archives="\$HOME\/apt-archives"/);
    expect(text).toMatch(/- name: Keep the validation tools\n\s+if: always\(\)/);
  });

  it('test.yml checks that the Ubuntu mirrors resolve, and adds public DNS servers if not, before apt installs', () => {
    const text = read('test.yml');

    expect(text.indexOf('getent hosts archive.ubuntu.com')).toBeGreaterThan(-1);
    expect(text.indexOf('getent hosts archive.ubuntu.com')).toBeLessThan(text.indexOf('apt-get install'));
    expect(text).toMatch(/DNS=1\.1\.1\.1 8\.8\.8\.8/);
  });

  it('cache-cleanup.yml deletes caches with actions: write on its jobs only', () => {
    const text = read('cache-cleanup.yml');

    expect(text).toMatch(/^permissions:\n {2}contents: read\n\njobs:|^permissions:\n {2}contents: read\n\nconcurrency:/m);
    expect(text.match(/^ {6}actions: write$/gm)).toHaveLength(2);
    expect(text).toMatch(/types: \[closed\]/);
    expect(text).toMatch(/cron:/);
  });

  it('retry-unstarted-jobs.yml cancels and runs jobs again with actions: write on its job only, on a schedule', () => {
    const text = read('retry-unstarted-jobs.yml');

    expect(text).toMatch(/^permissions:\n {2}contents: read\n/m);
    expect(text.match(/^ {6}actions: write$/gm)).toHaveLength(1);
    expect(text).toMatch(/cron:/);
    expect(text).not.toMatch(/pull_request/);
  });

  it('watch-unstarted-jobs.yml watches the runs that it names with actions: write on its job only, and checks out no pull request code', () => {
    const text = read('watch-unstarted-jobs.yml');

    expect(text).toMatch(/^permissions:\n {2}contents: read\n/m);
    expect(text.match(/^ {6}actions: write$/gm)).toHaveLength(1);
    expect(text).toMatch(/workflow_run:\n\s+workflows: \[Pull request checks, Build, Release\]/);
    expect(text).toMatch(/group: \$\{\{ github\.workflow \}\}-\$\{\{ github\.event\.workflow_run\.id \}\}/);
    expect(text).toMatch(/types: \[requested, completed\]/);
    expect(text).toMatch(/if: github\.event\.action == 'requested' \|\| github\.event\.workflow_run\.conclusion == 'failure'/);
    expect(text).not.toMatch(/pull_request:|head_sha|head_branch|ref:/);
    expect(text).toMatch(/node scripts\/release\/retry-unstarted-jobs\.js "\$\{RUN_ID\}"/);
  });

  it('automerge-label.yml turns auto-merge on with the secret token, checks out no pull request code and has no schedule', () => {
    const text = read('automerge-label.yml');

    expect(text).toMatch(/^permissions:\n {2}contents: read\n/m);
    expect(text).toMatch(/pull_request_target:\n\s+types: \[(?=[^\]]*\bedited\b)(?=[^\]]*\blabeled\b)/);
    expect(text).toMatch(/push:\n\s+branches: \[master\]/);
    expect(text).toMatch(/workflow_dispatch:/);
    expect(text).not.toMatch(/schedule:|cron:|head_sha|head_branch|ref:/);
    expect(text).toMatch(/GH_TOKEN: \$\{\{ secrets\.GH_REBASE_TOKEN \}\}/);
    expect(text).not.toMatch(/unlabeled|disable/);
  });

  it('pages.yml builds the Flatpak repository into the site before it is uploaded', () => {
    const text = read('pages.yml');

    expect(text.indexOf('scripts/tooling/build-site.js')).toBeLessThan(text.indexOf('scripts/release/flatpak-repo.js flatpak-bundles _site/repo'));
    expect(text.indexOf('scripts/release/flatpak-repo.js flatpak-bundles _site/repo')).toBeLessThan(text.indexOf('upload-pages-artifact'));
  });

  it('pages.yml keeps the downloads of apt between runs, also after a failed install', () => {
    const text = read('pages.yml');

    expect(text.indexOf('actions/cache/restore')).toBeLessThan(text.indexOf('apt-get install'));
    expect(text.indexOf('apt-get install')).toBeLessThan(text.indexOf('actions/cache/save'));
    expect(text).toMatch(/Dir::Cache::archives="\$HOME\/apt-archives"/);
    expect(text).toMatch(/- name: Keep the packaging tools\n\s+if: always\(\)/);
    expect(text).not.toMatch(/\n\s+sudo apt-get update\n/);
  });

  it('dist.yml installs the app from the Flatpak repository it builds', () => {
    expect(read('dist.yml')).toMatch(/scripts\/release\/flatpak-repo\.js dist[\s\S]*flatpak install --user --noninteractive tunelle-test/);
  });

  it('dist.yml builds before it packages', () => {
    const text = read('dist.yml');

    expect(text.indexOf('npm run build')).toBeLessThan(text.indexOf('npm run dist'));
  });

  it('release.yml hands the secrets on to store.yml, as a called workflow gets none of the environment secrets otherwise', () => {
    expect(read('release.yml')).toMatch(
      /uses: \.\/\.github\/workflows\/store\.yml\n(?:\s+#.*\n)?(?:\s+(?:with|tag|commit|automatic|notes):.*\n)+\s+secrets: inherit/
    );
  });

  it('store.yml takes its secrets from the environment through env and decides before it downloads and submits', () => {
    const text = read('store.yml');
    const secretLines = text.split('\n').filter((line) => /secrets\./.test(line));

    expect(text).toMatch(/environment: microsoft-store/);
    expect(text).toMatch(/concurrency:\n  group: microsoft-store\n  cancel-in-progress: false/);
    expect(text).toMatch(/permissions:\n  contents: read\n/);
    expect(secretLines.length).toBeGreaterThan(0);
    expect(secretLines.filter((line) => !/^\s+[A-Z_]+: \$\{\{ secrets\.MS_STORE_[A-Z_]+ \}\}$/.test(line))).toEqual([]);
    expect(text).not.toMatch(/run:.*\$\{\{/);
    expect(text).not.toMatch(/\n  (?:push|pull_request|release):/);
    expect(text.indexOf('store-submission.js decide')).toBeLessThan(text.indexOf('gh release download'));
    expect(text.indexOf('store-submission.js check')).toBeLessThan(text.indexOf('msstore publish'));
    expect(text.indexOf('msstore submission publish')).toBeLessThan(text.indexOf('store-submission.js started'));
    expect(text.indexOf('store-submission.js started')).toBeLessThan(text.indexOf('Say what was submitted'));
  });

  it('store.yml reads the status again when a read fails while it waits for the committed submission', () => {
    const wait = read('store.yml').split('- name: Wait until the submission has started')[1].split('- name:')[0];

    expect(wait).toMatch(/\$failures = if \(\$LASTEXITCODE -eq 0\) \{ 0 \} else \{ \$failures \+ 1 \}/);
    expect(wait).toMatch(/if \(\$failures -ge 5\) \{ throw /);
    expect(wait).not.toMatch(/if \(\$LASTEXITCODE -ne 0\) \{ throw /);
  });

  it('store.yml warns instead of failing when the Store is still checking the submission at the deadline', () => {
    const wait = read('store.yml').split('- name: Wait until the submission has started')[1].split('- name:')[0];
    expect(wait).toContain("$state -eq 'starting' -and (Get-Date) -lt $deadline");
    expect(wait).toContain('::warning::');
  });

  it('store.yml runs from release.yml, by hand and weekly on Wednesday', () => {
    const text = read('store.yml');

    expect(text).toMatch(/on:\n  workflow_call:\n    inputs:\n      tag:[\s\S]*\n  workflow_dispatch:\n    inputs:\n      tag:/);
    expect(text).toMatch(/schedule:\n    - cron: '\d+ \d+ \* \* 3'/);
  });

  it('store.yml only takes a tag of a release into the environment of its steps', () => {
    expect(read('store.yml')).toMatch(/=~ \^v\[0-9\]\{2\}[\s\S]*>> "\$GITHUB_ENV"/);
  });

  it('store.yml makes only a draft in a manual run unless it is told to commit, and commits in an automatic one', () => {
    const text = read('store.yml');

    expect(text).toMatch(/workflow_dispatch:[\s\S]*commit:[\s\S]*default: false/);
    expect(text).toMatch(/COMMIT: \$\{\{ github\.event_name == 'schedule' \|\| inputs\.commit \}\}/);
    expect(text).toMatch(/msstore publish \$bundle --appId \$env:PRODUCT_ID --noCommit/);
    expect(text).toMatch(
      /- name: Submit the draft for certification\n\s+if: steps\.decide\.outputs\.submit == 'true' && env\.COMMIT == 'true'\n[\s\S]*msstore submission publish/
    );
    expect(text.indexOf('updateMetadata')).toBeLessThan(text.indexOf('msstore submission publish'));
  });

  it('release.yml submits what it released to the Store, after the release is published', () => {
    expect(read('release.yml')).toMatch(
      /\n  store:\n(?:\s+#.*\n)*\s+needs: \[plan, release\]\n\s+uses: \.\/\.github\/workflows\/store\.yml\n\s+with:\n\s+tag: v\$\{\{ needs\.plan\.outputs\.version \}\}\n\s+commit: true\n\s+automatic: true\n\s+notes: \$\{\{ needs\.plan\.outputs\.summary \}\}\n/
    );
  });

  it('release.yml summarizes the changes in the plan job and gives the summary to the Flatpak, the release and the Store', () => {
    const text = read('release.yml');

    expect(text).toMatch(/- name: Summarize the changes[\s\S]*?GEMINI_API_KEY: \$\{\{ secrets\.GEMINI_API_KEY \}\}/);
    expect(text).toMatch(/- name: Summarize the changes\n\s+id: summary\n\s+if: steps\.plan\.outputs\.release == 'true'\n/);
    expect(text).toMatch(/uses: \.\/\.github\/workflows\/dist\.yml\n\s+with:\n\s+version: .*\n\s+notes: \$\{\{ needs\.plan\.outputs\.summary \}\}\n/);
    expect(text).toContain('${{ fromJSON(needs.plan.outputs.summary).en }}');
    expect(read('dist.yml')).toMatch(/RELEASE_SUMMARY: \$\{\{ inputs\.notes \}\}/);
    expect(read('store.yml')).toMatch(/RELEASE_SUMMARY: \$\{\{ inputs\.notes \}\}/);
  });

  it('release.yml uploads to a draft, checks its files and publishes it last, before the website and the Store', () => {
    const text = read('release.yml');

    expect(text).toMatch(/uses: softprops\/action-gh-release@[\s\S]*?\n\s+draft: true\n/);
    expect(text.indexOf('draft: true')).toBeLessThan(text.indexOf('Check that the draft has every file'));
    expect(text.indexOf('Check that the draft has every file')).toBeLessThan(text.indexOf('- name: Publish the release'));
    expect(text).toMatch(/- name: Publish the release[\s\S]*draft=false\n\n  # the website/);
    expect(text).toMatch(/\n  site:\n\s+needs: release\n/);
  });

  it('release.yml tags a commit with the release entry of the metainfo, and compares master with its parent', () => {
    const text = read('release.yml');

    expect(text).toMatch(/node scripts\/release\/version\.js "\$VERSION"\n\s+file=packaging\/flatpak\//);
    expect(text).toMatch(/target_commitish: \$\{\{ steps\.tag-commit\.outputs\.sha \}\}/);
    expect(text).toMatch(/git diff --quiet "\$released" HEAD/);
  });

  it('release.yml signs the macOS update file after the merge and before the upload, in the environment that holds the key', () => {
    const text = read('release.yml');

    expect(text).toMatch(/\n  release:\n[\s\S]*?\n    environment: release\n/);
    expect(text.indexOf('merge-update-files.js')).toBeLessThan(text.indexOf('update-signature.js sign dist/latest-mac.yml'));
    expect(text.indexOf('update-signature.js sign dist/latest-mac.yml')).toBeLessThan(text.indexOf('uses: softprops/action-gh-release'));
    expect(text).toContain('UPDATE_SIGNING_KEY: ${{ secrets.UPDATE_SIGNING_KEY }}');
  });

  it('dist.yml runs the update test of the macOS app after the smoke test of the packaged app', () => {
    const text = read('dist.yml');

    expect(text).toMatch(/- name: Update test of the packaged app \(macOS\)\n\s+if: runner\.os == 'macOS'\n[\s\S]*?run: npm run test:updater/);
    expect(text.indexOf('npm run smoke:packaged')).toBeLessThan(text.indexOf('npm run test:updater'));
  });

  it('pr-checks.yml runs the perf measurements, which master does not require', () => {
    const text = read('pr-checks.yml');

    expect(text).toMatch(/\n  perf:\n(?:\s+#.*\n)*\s+uses: \.\/\.github\/workflows\/perf\.yml\n/);
    expect(text).toMatch(/needs: \[test, audit, dist, security, codeql\]/);
  });

  it('perf.yml measures the base branch first with the scenarios of the pull request, and keeps both sets of numbers', () => {
    const text = read('perf.yml');

    expect(text).toMatch(/ref: \$\{\{ github\.event\.pull_request\.base\.sha \}\}\n\s+path: base/);
    expect(text.indexOf('Measure the base branch')).toBeLessThan(text.indexOf('- name: Measure\n'));
    expect(text).toMatch(/PERF_APP_OUT: \$\{\{ github\.workspace \}\}\/base\/out/);
    expect(text).toMatch(/name: base-perf-\$\{\{ matrix\.os \}\}/);
  });

  it('perf.yml runs every measurement three times, the base branch and the pull request alike, for the median of the summary', () => {
    expect(read('perf.yml').match(/PERF_REPEAT: 3\n/g)).toHaveLength(2);
  });

  it('soak.yml runs on a schedule and by hand, never for a pull request', () => {
    expect(read('soak.yml')).toMatch(/\non:\n  schedule:\n    - cron: .+\n  workflow_dispatch:\n\npermissions:/);
    expect(workflows.filter(([, text]) => text.includes('/soak.yml'))).toEqual([]);
    expect(read('soak.yml')).toContain('npm run soak -- --global-timeout');
  });

  it('soak.yml reports a scheduled run that does not pass in an issue, with that right on the job of the report alone', () => {
    const [run, report] = read('soak.yml').split('\n  report:\n');

    expect(report).toContain("if: ${{ always() && github.event_name == 'schedule' && needs.soak.result != 'success' }}");
    expect(report).toMatch(/permissions:\n(?:\s+#.*\n)*\s+issues: write\n/);
    expect(report).toContain('gh issue create');
    expect(run).not.toContain('issues: write');
  });

  it('mutation.yml runs on a schedule and by hand, never for a pull request, one job for each folder that Stryker covers', () => {
    expect(read('mutation.yml')).toMatch(/\non:\n  schedule:\n    - cron: .+\n  workflow_dispatch:\n\npermissions:\n  contents: read\n/);
    expect(workflows.filter(([, text]) => text.includes('/mutation.yml'))).toEqual([]);
    expect(read('mutation.yml')).toContain('folder: [audio, domain, loudness]');
    expect(read('mutation.yml')).toContain('npx stryker run --mutate');
  });
});
