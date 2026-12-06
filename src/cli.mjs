#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { compareSettings, readSnapshot } from './config.mjs';
import { repositoryRoot } from './git.mjs';

const HELP = `Usage: pnpm-config-diff BASE HEAD [options]

Compare pnpm overrides and patch registrations in two Git commits.

  --project DIR      Workspace root relative to the Git root (default: .)
  --base-major N     Supply the base pnpm major: 10, 11 or 12
  --head-major N     Supply the head pnpm major: 10, 11 or 12
  --json             Emit JSON instead of the text report
  --help, -h         Show usage

Exit 0: unchanged or added settings
Exit 1: at least one setting was removed or changed
Exit 2: invalid input, unsupported config, or Git error`;

function projectDirectory(path = '.') {
  if (path.startsWith('/') || path.includes('\\') || path.includes(':') || path.includes('\0')) {
    throw new Error('--project must be relative to the Git root and use forward slashes.');
  }
  const parts = path.split('/');
  if (!path || parts.includes('..')) throw new Error('--project cannot leave the Git root.');
  return parts.filter((part) => part && part !== '.').join('/') || '.';
}

function formatSetting(entry) {
  return entry === null ? '(absent)' : `${JSON.stringify(entry.value)} in ${JSON.stringify(entry.file)}`;
}

function formatReport(report) {
  const { base, head, project, changes, ignored } = report;
  const rows = [
    `pnpm ${base.major} ${JSON.stringify(base.ref)} -> pnpm ${head.major} ${JSON.stringify(head.ref)} (${JSON.stringify(project)})`,
  ];
  if (!changes.length) rows.push('No changes to tracked pnpm settings.');
  for (const { type, setting, key, before, after } of changes) {
    rows.push(`${type.toUpperCase()} ${setting}[${JSON.stringify(key)}]: ${formatSetting(before)} -> ${formatSetting(after)}`);
  }
  for (const { side, setting, key, file } of ignored) {
    rows.push(`IGNORED ${side}: ${JSON.stringify(file)} pnpm.${setting}[${JSON.stringify(key)}]`);
  }
  return rows.join('\n');
}

function main(args) {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      project: { type: 'string' },
      'base-major': { type: 'string' },
      'head-major': { type: 'string' },
      json: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help) {
    console.log(HELP);
    return 0;
  }
  if (positionals.length !== 2) throw new Error('Provide two Git refs: BASE and HEAD. See --help.');
  const project = projectDirectory(values.project);
  const root = repositoryRoot(process.cwd());
  const base = readSnapshot(root, positionals[0], project, values['base-major'], 'base');
  const head = readSnapshot(root, positionals[1], project, values['head-major'], 'head');
  const changes = compareSettings(base, head);
  const revision = ({ ref, commit, major }) => ({ ref, commit, major });
  const report = {
    project,
    base: revision(base),
    head: revision(head),
    changes,
    ignored: [...base.ignored, ...head.ignored],
  };
  console.log(values.json ? JSON.stringify(report, null, 2) : formatReport(report));
  return changes.some(({ type }) => type !== 'added') ? 1 : 0;
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (error) {
  console.error(`pnpm-config-diff: ${error.message}`);
  process.exitCode = 2;
}
