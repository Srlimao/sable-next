import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { formatReleaseNotes, parseCommit } from './release-notes.mjs';

test('parses conventional and non-conventional commits', () => {
  assert.deepEqual(parseCommit('feat(call): single-step picker', 'a13ab0382123'), {
    sha: 'a13ab0382123',
    shortSha: 'a13ab03',
    type: 'feat',
    scope: 'call',
    breaking: false,
    description: 'single-step picker',
  });
  assert.deepEqual(parseCommit('refactor!: drop legacy audio flow', 'deadbeef'), {
    sha: 'deadbeef',
    shortSha: 'deadbee',
    type: 'refactor',
    scope: null,
    breaking: true,
    description: 'drop legacy audio flow',
  });
  assert.deepEqual(parseCommit('Miscellaneous tweak', '1234567890'), {
    sha: '1234567890',
    shortSha: '1234567',
    type: null,
    scope: null,
    breaking: false,
    description: 'Miscellaneous tweak',
  });
});

test('groups commits into markdown sections with custom notes and compare link', () => {
  const markdown = formatReleaseNotes({
    tag: 'v26.12.4',
    previousTag: 'v26.12.3',
    repository: 'Srlimao/sable-next',
    customNotes: 'Highlights for this release.',
    commits: [
      { sha: '1111111aaaa', subject: 'feat(call): fast screen picker' },
      { sha: '2222222bbbb', subject: 'fix(audio): isolate game audio' },
      { sha: '3333333cccc', subject: 'perf: trim picker startup delay' },
      { sha: '4444444dddd', subject: 'chore(ci): update workflow' },
      { sha: '5555555eeee', subject: 'feat!: remove old dialog' },
    ],
  });

  assert.match(markdown, /^Highlights for this release\./);
  assert.match(markdown, /### Breaking Changes\n\n- remove old dialog \(`5555555`\)/);
  assert.match(markdown, /### What's New\n\n- \*\*call:\*\* fast screen picker \(`1111111`\)/);
  assert.match(markdown, /### Bug Fixes\n\n- \*\*audio:\*\* isolate game audio \(`2222222`\)/);
  assert.match(markdown, /### Improvements\n\n- trim picker startup delay \(`3333333`\)/);
  assert.match(markdown, /### Maintenance\n\n- \*\*ci:\*\* update workflow \(`4444444`\)/);
  assert.match(
    markdown,
    /\*\*Full Changelog:\*\* https:\/\/github\.com\/Srlimao\/sable-next\/compare\/v26\.12\.3\.\.\.v26\.12\.4/
  );
});

test('falls back to commit summary when no commits or custom notes exist', () => {
  const markdown = formatReleaseNotes({
    tag: 'v26.12.4',
    sha: 'a13ab0382123',
    flavor: 'nightly',
    commits: [],
  });
  assert.equal(markdown, 'Windows setup built from commit `a13ab03` (nightly flavor).\n');
});

test('generates release notes from commits since previous tag in a git repo', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sable-release-notes-'));
  const scriptPath = resolve('scripts/ci/release-notes.mjs');
  const git = (args) =>
    execFileSync('git', args, {
      cwd: dir,
      encoding: 'utf8',
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: 'Test',
        GIT_AUTHOR_EMAIL: 'test@example.com',
        GIT_COMMITTER_NAME: 'Test',
        GIT_COMMITTER_EMAIL: 'test@example.com',
      },
    });

  try {
    git(['init']);
    writeFileSync(join(dir, 'file.txt'), 'v1\n', 'utf8');
    git(['add', '.']);
    git(['commit', '-m', 'chore: initial release']);
    git(['tag', 'v1.0.0']);

    writeFileSync(join(dir, 'file.txt'), 'v2\n', 'utf8');
    git(['add', '.']);
    git(['commit', '-m', 'feat(call): single-step screen picker']);

    writeFileSync(join(dir, 'file.txt'), 'v3\n', 'utf8');
    git(['add', '.']);
    git(['commit', '-m', 'fix(audio): stop desktop leak']);
    git(['tag', 'v1.1.0']);

    const outFile = join(dir, 'out', 'release-notes.md');
    const result = spawnSync(process.execPath, [scriptPath, outFile], {
      cwd: dir,
      encoding: 'utf8',
      env: {
        ...process.env,
        TAG: 'v1.1.0',
        FLAVOR: 'stable',
        GITHUB_REPOSITORY: 'Srlimao/sable-next',
      },
    });
    assert.equal(result.status, 0, result.stderr);

    const written = readFileSync(outFile, 'utf8');
    assert.doesNotMatch(written, /initial release/);
    assert.match(written, /### What's New\n\n- \*\*call:\*\* single-step screen picker/);
    assert.match(written, /### Bug Fixes\n\n- \*\*audio:\*\* stop desktop leak/);
    assert.match(
      written,
      /\*\*Full Changelog:\*\* https:\/\/github\.com\/Srlimao\/sable-next\/compare\/v1\.0\.0\.\.\.v1\.1\.0/
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
