import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const CONVENTIONAL_RE = /^([a-zA-Z]+)(?:\(([^)]+)\))?(!)?:\s*(.+)$/;

const SECTION_ORDER = [
  { key: 'breaking', title: '### Breaking Changes' },
  { key: 'feat', title: "### What's New" },
  { key: 'fix', title: '### Bug Fixes' },
  { key: 'improve', title: '### Improvements' },
  { key: 'other', title: '### Other Changes' },
  { key: 'maint', title: '### Maintenance' },
];

const IMPROVE_TYPES = new Set(['perf', 'refactor', 'style']);
const MAINT_TYPES = new Set(['chore', 'ci', 'docs', 'test', 'build']);

export function parseCommit(subject, sha = '') {
  const cleanSha = sha.trim();
  const shortSha = cleanSha.slice(0, 7);
  const trimmed = subject.trim();
  const match = CONVENTIONAL_RE.exec(trimmed);
  if (!match) {
    return {
      sha: cleanSha,
      shortSha,
      type: null,
      scope: null,
      breaking: false,
      description: trimmed,
    };
  }
  const [, rawType, rawScope, bang, description] = match;
  return {
    sha: cleanSha,
    shortSha,
    type: rawType.toLowerCase(),
    scope: rawScope?.trim() || null,
    breaking: bang === '!',
    description: description.trim(),
  };
}

function sectionFor(parsed) {
  if (parsed.breaking) return 'breaking';
  if (parsed.type === 'feat') return 'feat';
  if (parsed.type === 'fix') return 'fix';
  if (parsed.type && IMPROVE_TYPES.has(parsed.type)) return 'improve';
  if (parsed.type && MAINT_TYPES.has(parsed.type)) return 'maint';
  return 'other';
}

function formatBullet(parsed) {
  const prefix = parsed.scope ? `**${parsed.scope}:** ` : '';
  const suffix = parsed.shortSha ? ` (\`${parsed.shortSha}\`)` : '';
  return `- ${prefix}${parsed.description}${suffix}`;
}

export function formatReleaseNotes({
  tag = '',
  previousTag = null,
  commits = [],
  repository = '',
  customNotes = '',
  sha = '',
  flavor = 'stable',
}) {
  const sections = [];
  const trimmedCustom = customNotes.trim();
  if (trimmedCustom) sections.push(trimmedCustom);

  const buckets = new Map(SECTION_ORDER.map(({ key }) => [key, []]));
  for (const commit of commits) {
    if (!commit?.subject?.trim()) continue;
    const parsed = parseCommit(commit.subject, commit.sha);
    buckets.get(sectionFor(parsed))?.push(formatBullet(parsed));
  }

  for (const { key, title } of SECTION_ORDER) {
    const items = buckets.get(key) ?? [];
    if (items.length > 0) {
      sections.push(`${title}\n\n${items.join('\n')}`);
    }
  }

  if (sections.length === 0) {
    const shortSha = sha.trim().slice(0, 7) || 'HEAD';
    sections.push(`Windows setup built from commit \`${shortSha}\` (${flavor} flavor).`);
  }

  if (previousTag && tag && repository) {
    sections.push(
      `**Full Changelog:** https://github.com/${repository}/compare/${encodeURIComponent(previousTag)}...${encodeURIComponent(tag)}`
    );
  }

  return `${sections.join('\n\n')}\n`;
}

function runGit(args, cwd) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  }).trim();
}

export function findPreviousTag({ tag = '', flavor = 'stable', cwd = process.cwd() } = {}) {
  const patterns = flavor === 'nightly' ? ['v*', 'nightly-*'] : ['v*'];
  const candidates = [];

  for (const pattern of patterns) {
    try {
      const args = ['describe', '--tags', '--abbrev=0', '--match', pattern];
      if (tag) args.push('--exclude', tag);
      args.push('HEAD');
      const found = runGit(args, cwd);
      if (!found) continue;
      const timestamp = Number(runGit(['log', '-1', '--format=%ct', found], cwd)) || 0;
      candidates.push({ tag: found, timestamp });
    } catch {
      // No matching reachable tag for this pattern.
    }
  }

  candidates.sort((left, right) => right.timestamp - left.timestamp);
  return candidates[0]?.tag ?? null;
}

export function readCommits({ previousTag = null, cwd = process.cwd() } = {}) {
  const rangeArgs = previousTag ? [`${previousTag}..HEAD`] : ['-n', '30'];
  const raw = runGit(['log', '--no-merges', '--format=%H%x1f%s%x1e', ...rangeArgs], cwd);
  if (!raw) return [];
  return raw
    .split('\x1e')
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => {
      const [sha = '', subject = ''] = entry.split('\x1f');
      return { sha: sha.trim(), subject: subject.trim() };
    })
    .filter((commit) => Boolean(commit.subject));
}

const isEntrypoint =
  Boolean(process.argv[1]) && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isEntrypoint) {
  const tag = process.env.TAG?.trim() ?? '';
  const flavor = process.env.FLAVOR?.trim() || 'stable';
  const repository = process.env.GITHUB_REPOSITORY?.trim() ?? '';
  const sha = process.env.GITHUB_SHA?.trim() ?? '';
  const customNotes = process.env.INPUT_NOTES ?? '';
  const previousTag = process.env.PREVIOUS_TAG?.trim() || findPreviousTag({ tag, flavor });
  const commits = readCommits({ previousTag });
  const notes = formatReleaseNotes({
    tag,
    previousTag,
    commits,
    repository,
    customNotes,
    sha,
    flavor,
  });

  const outPath = process.argv[2];
  if (outPath) {
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, notes, 'utf8');
  } else {
    process.stdout.write(notes);
  }
}
