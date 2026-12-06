import { spawnSync } from 'node:child_process';

function git(cwd, args) {
  const result = spawnSync('git', ['--no-optional-locks', ...args], {
    cwd,
    encoding: 'utf8',
    maxBuffer: 4 * 1024 * 1024,
    windowsHide: true,
  });
  if (result.error) {
    throw new Error(`Could not read Git data: ${result.error.message}`);
  }
  return result;
}

export function repositoryRoot(cwd) {
  const result = git(cwd, ['rev-parse', '--show-toplevel']);
  if (result.status !== 0) throw new Error('Run this command inside a Git working tree.');
  return result.stdout.replace(/\r?\n$/, '');
}

export function resolveCommit(root, ref) {
  const result = git(root, ['rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`]);
  if (result.status !== 0) throw new Error(`Cannot resolve Git ref ${JSON.stringify(ref)} to a commit.`);
  return result.stdout.trim();
}

export function readTrackedFiles(root, commit, files) {
  const listing = git(root, ['--literal-pathspecs', 'ls-tree', '--full-tree', '-z', commit, '--', ...files]);
  if (listing.status !== 0) throw new Error(`Could not list configuration files at ${commit}.`);

  const tracked = new Map();
  for (const entry of listing.stdout.split('\0').filter(Boolean)) {
    const separator = entry.indexOf('\t');
    const file = entry.slice(separator + 1);
    if (!files.includes(file)) continue;
    const [mode, type, object] = entry.slice(0, separator).split(' ');
    if (type !== 'blob' || (mode !== '100644' && mode !== '100755')) {
      throw new Error(`${JSON.stringify(file)} at ${commit} must be a regular tracked file.`);
    }
    const content = git(root, ['cat-file', 'blob', object]);
    if (content.status !== 0) throw new Error(`Could not read ${JSON.stringify(file)} at ${commit}.`);
    tracked.set(file, content.stdout);
  }
  return tracked;
}
