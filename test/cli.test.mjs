import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const cli = process.env.PNPM_CONFIG_DIFF_CLI ?? fileURLToPath(new URL('../src/cli.mjs', import.meta.url));
const versions = { 10: '10.34.9', 11: '11.29.0', 12: '12.26.0' };

function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'pnpm-config-diff-test-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const env = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null' };
  for (const key of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR', 'GIT_CONFIG_COUNT']) delete env[key];
  function git(...args) {
    const result = spawnSync('git', args, { cwd, env, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr || result.error?.message);
    return result.stdout.trim();
  }
  git('init', '--quiet');
  git('config', 'user.name', 'CLI Test');
  git('config', 'user.email', 'cli-test@example.invalid');
  git('config', 'commit.gpgsign', 'false');
  git('config', 'tag.gpgsign', 'false');
  git('config', 'core.hooksPath', join(cwd, '.disabled-hooks'));
  function write(path, value) {
    mkdirSync(dirname(join(cwd, path)), { recursive: true });
    writeFileSync(join(cwd, path), value);
  }
  function pkg(major, pnpm, project = '.') {
    write(join(project, 'package.json'), JSON.stringify({ name: 'fixture', private: true, packageManager: `pnpm@${versions[major]}`, ...(pnpm ? { pnpm } : {}) }, null, 2));
  }
  function commit() {
    git('add', '--all');
    git('commit', '--quiet', '--allow-empty', '-m', 'fixture');
    return git('rev-parse', 'HEAD');
  }
  function run(base, head, ...args) {
    const result = spawnSync(process.execPath, [cli, base, head, ...args], { cwd, env, encoding: 'utf8' });
    assert.equal(result.error, undefined);
    return result;
  }
  function json(base, head, ...args) {
    const result = run(base, head, ...args, '--json');
    return { ...result, data: JSON.parse(result.stdout) };
  }
  return { cwd, git, write, pkg, commit, run, json };
}

test('v10 legacy settings become removals when the same package.json settings are ignored by v11', (t) => {
  const f = fixture(t);
  const legacy = { overrides: { 'left-pad': '1.3.0' }, patchedDependencies: { 'demo@1.0.0': 'patches/demo.patch' } };
  f.pkg(10, legacy);
  const base = f.commit();
  f.pkg(11, legacy);
  const head = f.commit();
  const { status, data } = f.json(base, head);
  assert.equal(status, 1);
  assert.equal(data.project, '.');
  assert.deepEqual(data.base, { ref: base, commit: base, major: 10 });
  assert.deepEqual(data.head, { ref: head, commit: head, major: 11 });
  assert.equal(data.changes.length, 2);
  for (const change of data.changes) {
    assert.equal(change.type, 'removed');
    assert.equal(change.after, null);
    assert.equal(change.before.file, 'package.json');
    assert.equal(change.before.value, legacy[change.setting][change.key]);
    assert.ok(data.ignored.some((entry) => entry.side === 'head' && entry.setting === change.setting && entry.key === change.key && entry.file === 'package.json'));
  }
});

for (const major of [11, 12]) {
  test(`migration from v10 legacy settings to v${major} workspace settings preserves effective values`, (t) => {
    const f = fixture(t);
    f.pkg(10, { overrides: { 'left-pad': '1.3.0' }, patchedDependencies: { 'demo@1.0.0': 'patches/demo.patch' } });
    const base = f.commit();
    f.pkg(major);
    f.write('pnpm-workspace.yaml', "overrides:\n  left-pad: '1.3.0'\npatchedDependencies:\n  'demo@1.0.0': patches/demo.patch\n");
    const head = f.commit();
    const { status, data } = f.json(base, head);
    assert.equal(status, 0);
    assert.deepEqual(data.changes, []);
  });
}

test('changed values fail while additions alone succeed', (t) => {
  const f = fixture(t);
  f.pkg(11);
  f.write('pnpm-workspace.yaml', "overrides:\n  foo: '1.0.0'\n");
  const base = f.commit();
  f.write('pnpm-workspace.yaml', "overrides:\n  foo: '2.0.0'\n");
  const changed = f.commit();
  const first = f.json(base, changed);
  assert.equal(first.status, 1);
  assert.deepEqual(first.data.changes, [{ setting: 'overrides', key: 'foo', type: 'changed', before: { value: '1.0.0', file: 'pnpm-workspace.yaml' }, after: { value: '2.0.0', file: 'pnpm-workspace.yaml' } }]);
  f.write('pnpm-workspace.yaml', "overrides:\n  foo: '2.0.0'\n  bar: '3.0.0'\n");
  const added = f.commit();
  const second = f.json(changed, added);
  assert.equal(second.status, 0);
  assert.deepEqual(second.data.changes, [{ setting: 'overrides', key: 'bar', type: 'added', before: null, after: { value: '3.0.0', file: 'pnpm-workspace.yaml' } }]);
});

test('--project compares only the selected directory with project-relative configuration discovery', (t) => {
  const f = fixture(t);
  f.pkg(11);
  f.write('pnpm-workspace.yaml', "overrides:\n  root: '1'\n");
  f.pkg(12, undefined, 'apps/demo');
  f.write('apps/demo/pnpm-workspace.yaml', "overrides:\n  nested: '1'\n");
  const base = f.commit();
  f.write('apps/demo/pnpm-workspace.yaml', "overrides:\n  nested: '2'\n");
  const head = f.commit();
  assert.equal(f.json(base, head).status, 0);
  const nested = f.json(base, head, '--project', 'apps/demo');
  assert.equal(nested.status, 1);
  assert.equal(nested.data.project, 'apps/demo');
  assert.equal(nested.data.base.major, 12);
  assert.equal(nested.data.changes.length, 1);
  assert.equal(nested.data.changes[0].key, 'nested');
  assert.equal(nested.data.changes[0].before.file, 'apps/demo/pnpm-workspace.yaml');
});

test('committed references are resolved to commits and dirty working files have no effect', (t) => {
  const f = fixture(t);
  f.pkg(11);
  f.write('pnpm-workspace.yaml', "overrides:\n  foo: '1'\n");
  const base = f.commit();
  f.git('tag', 'baseline');
  const head = f.commit();
  f.pkg(12);
  f.write('pnpm-workspace.yaml', ': this is invalid yaml [');
  const { status, data } = f.json('baseline', 'HEAD');
  assert.equal(status, 0);
  assert.equal(data.base.ref, 'baseline');
  assert.equal(data.base.commit, base);
  assert.equal(data.head.commit, head);
  assert.equal(data.head.major, 11);
  assert.deepEqual(data.changes, []);
});

test('missing or unsupported pnpm versions require valid explicit major overrides', (t) => {
  const f = fixture(t);
  f.write('package.json', '{"name":"fixture"}');
  const unknown = f.commit();
  assert.equal(f.run(unknown, unknown).status, 2);
  assert.equal(f.json(unknown, unknown, '--base-major', '10', '--head-major', '12').status, 0);
  f.write('package.json', '{"packageManager":"pnpm@9.15.0"}');
  const unsupported = f.commit();
  assert.equal(f.run(unsupported, unsupported).status, 2);
  assert.equal(f.run(unknown, unknown, '--base-major', '9', '--head-major', '12').status, 2);
});

test('invalid refs, absent projects, traversal and unknown options fail as input errors', (t) => {
  const f = fixture(t);
  f.pkg(11);
  const commit = f.commit();
  for (const args of [
    ['missing-ref', commit],
    [commit, 'missing-ref'],
    [commit, commit, '--project', 'missing'],
    [commit, commit, '--project', '../outside'],
    [commit, commit, '--typo'],
    [commit, commit, '--project'],
  ]) assert.equal(f.run(...args).status, 2, JSON.stringify(args));
});

test('malformed committed YAML is rejected', (t) => {
  const f = fixture(t);
  f.pkg(11);
  const base = f.commit();
  f.write('pnpm-workspace.yaml', 'overrides: [unterminated');
  const head = f.commit();
  assert.equal(f.run(base, head).status, 2);
});

test('pnpm 10 installs prioritize manifest maps over workspace maps', (t) => {
  const f = fixture(t);
  f.pkg(10, { overrides: { demo: '2' }, patchedDependencies: {} });
  f.write('pnpm-workspace.yaml', "overrides:\n  demo: '1'\n  other: '3'\npatchedDependencies:\n  'demo@1.0.0': fix.patch\n");
  const base = f.commit();
  f.pkg(11);
  const head = f.commit();
  const { status, data } = f.json(base, head);
  assert.equal(status, 1);
  assert.deepEqual(data.changes.map(({ setting, key, type }) => [setting, key, type]), [
    ['overrides', 'demo', 'changed'],
    ['overrides', 'other', 'added'],
    ['patchedDependencies', 'demo@1.0.0', 'added'],
  ]);
});

test('pnpm 10 reads top-level resolutions and pnpm 12 drops them', (t) => {
  const f = fixture(t);
  f.write('package.json', '{"packageManager":"pnpm@10.34.9","resolutions":{"demo":"1","other":"2"},"pnpm":{"overrides":{"demo":"3"}}}');
  const base = f.commit();
  f.write('package.json', '{"packageManager":"pnpm@12.26.0","resolutions":{"demo":"1","other":"2"},"pnpm":{"overrides":{"demo":"3"}}}');
  const head = f.commit();
  const { status, data } = f.json(base, head);
  assert.equal(status, 1);
  assert.deepEqual(data.changes.map(({ key, before }) => [key, before.value]), [['demo', '3'], ['other', '2']]);
});

test('delegated workspace settings return an unsupported-input error', (t) => {
  const f = fixture(t);
  f.pkg(12);
  const base = f.commit();
  f.write('pnpm-workspace.yaml', "include:\n  ./shared.yaml: [overrides]\n");
  const head = f.commit();
  const result = f.run(base, head);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /Workspace includes/);
});
