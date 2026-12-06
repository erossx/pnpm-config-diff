import { parseDocument } from 'yaml';
import { readTrackedFiles, resolveCommit } from './git.mjs';

export const SETTINGS = ['overrides', 'patchedDependencies'];

function readManifest(raw, file) {
  if (raw === undefined) throw new Error(`Missing ${JSON.stringify(file)}.`);
  let manifest;
  try {
    manifest = JSON.parse(raw.replace(/^\uFEFF/, ''));
  } catch {
    throw new Error(`Invalid JSON in ${JSON.stringify(file)}.`);
  }
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    throw new Error(`${JSON.stringify(file)} must contain a JSON object.`);
  }
  return manifest;
}

function readWorkspace(raw, file) {
  if (raw === undefined) return new Map();
  const document = parseDocument(raw, { merge: true, strict: true });
  if (document.errors.length || document.warnings.length) {
    const issue = document.errors[0] ?? document.warnings[0];
    throw new Error(`Invalid or unsupported YAML in ${JSON.stringify(file)} (${issue.code}).`);
  }
  const workspace = document.toJS({ mapAsMap: true, maxAliasCount: 30 });
  if (workspace == null) return new Map();
  if (!(workspace instanceof Map)) {
    throw new Error(`${JSON.stringify(file)} must contain a YAML mapping.`);
  }
  return workspace;
}

function pnpmVersion(manifest, flag) {
  if (flag !== undefined) {
    if (!['10', '11', '12'].includes(flag)) {
      throw new Error('The explicit pnpm major must be 10, 11 or 12.');
    }
    return { major: Number(flag), workspaceSettings: true, workspaceOverrides: true };
  }
  const pin = manifest.packageManager;
  const match = typeof pin === 'string' && /^pnpm@(10|11|12)\.(\d+)\.(\d+)(?:\+[\w.-]+)?$/.exec(pin);
  if (!match) {
    throw new Error('Expected a pinned pnpm 10, 11 or 12 version in packageManager. Provide --base-major or --head-major if needed.');
  }
  const [, majorText, minorText, patchText] = match;
  const major = Number(majorText);
  const minor = Number(minorText);
  return {
    major,
    workspaceSettings: major > 10 || minor >= 5,
    workspaceOverrides: major > 10 || minor > 5 || (minor === 5 && Number(patchText) >= 1),
  };
}

function settingsMap(raw, file, name) {
  if (raw === undefined) return null;
  const mapping = raw instanceof Map
    ? raw
    : raw && typeof raw === 'object' && !Array.isArray(raw) ? new Map(Object.entries(raw)) : null;
  if (!mapping || [...mapping].some(([key, value]) => typeof key !== 'string' || typeof value !== 'string')) {
    throw new Error(`${JSON.stringify(file)}: ${name} must be a mapping of string keys to string values.`);
  }
  return new Map([...mapping].map(([key, value]) => [key, { value, file }]));
}

function ignoredLegacy(manifest, file, side) {
  return SETTINGS.flatMap((setting) => {
    const map = manifest.pnpm?.[setting];
    if (!map || typeof map !== 'object' || Array.isArray(map)) return [];
    return Object.keys(map).sort().map((key) => ({ side, setting, key, file }));
  });
}

export function readSnapshot(root, ref, project, flag, side) {
  try {
    const commit = resolveCommit(root, ref);
    const prefix = project === '.' ? '' : `${project}/`;
    const packageFile = `${prefix}package.json`;
    const workspaceFile = `${prefix}pnpm-workspace.yaml`;
    const files = readTrackedFiles(root, commit, [packageFile, workspaceFile]);
    const manifest = readManifest(files.get(packageFile), packageFile);
    const version = pnpmVersion(manifest, flag);
    const workspace = version.workspaceSettings ? readWorkspace(files.get(workspaceFile), workspaceFile) : new Map();
    const include = workspace.get('include');
    if (include != null && (!(include instanceof Map) || include.size > 0)) {
      throw new Error(`Workspace includes in ${JSON.stringify(workspaceFile)} are unsupported.`);
    }

    const settings = new Map();
    for (const setting of SETTINGS) {
      const yamlSetting = setting !== 'overrides' || version.workspaceOverrides
        ? settingsMap(workspace.get(setting), workspaceFile, setting)
        : null;
      let selected = yamlSetting;
      if (version.major === 10) {
        const legacy = settingsMap(manifest.pnpm?.[setting], packageFile, `pnpm.${setting}`);
        if (setting === 'overrides') {
          const resolutions = settingsMap(manifest.resolutions, packageFile, 'resolutions');
          const merged = new Map([...(resolutions ?? []), ...(legacy ?? [])]);
          if (merged.size) selected = merged;
        } else {
          selected = legacy ?? yamlSetting;
        }
      }
      settings.set(setting, selected ?? new Map());
    }

    const ignored = version.major >= 11 ? ignoredLegacy(manifest, packageFile, side) : [];
    return { ref, commit, major: version.major, settings, ignored };
  } catch (error) {
    throw new Error(`${side} ${JSON.stringify(ref)}: ${error.message}`);
  }
}

export function compareSettings(base, head) {
  const changes = [];
  for (const setting of SETTINGS) {
    const previous = base.settings.get(setting);
    const current = head.settings.get(setting);
    const keys = [...new Set([...previous.keys(), ...current.keys()])].sort();
    for (const key of keys) {
      const before = previous.get(key) ?? null;
      const after = current.get(key) ?? null;
      if (before?.value === after?.value) continue;
      const type = before === null ? 'added' : after === null ? 'removed' : 'changed';
      changes.push({ setting, key, type, before, after });
    }
  }
  return changes;
}
