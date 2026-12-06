# pnpm-config-diff

Find overrides and patch registrations that a pull request drops or changes. The CLI compares the configuration pnpm reads at two Git commits, using each commit's declared pnpm version.

pnpm 11 stopped reading the `pnpm` block in `package.json`. A version-only upgrade can leave overrides and patches in the repository while newer pnpm ignores them. [pnpm migration guide](https://pnpm.io/migration)

## Run it

Requires Node.js 22 or later and Git. Download `pnpm-config-diff.cjs` from [GitHub Releases](https://github.com/erossx/pnpm-config-diff/releases). The bundle includes its YAML parser. Run it from a checkout that has both Git refs.

```sh
node /path/to/pnpm-config-diff.cjs main HEAD
node /path/to/pnpm-config-diff.cjs v1.0.0 HEAD --project apps/web --json
```

```text
pnpm 10 "main" -> pnpm 11 "HEAD" (".")
REMOVED overrides["demo"]: "2.0.0" in "package.json" -> (absent)
IGNORED head: "package.json" pnpm.overrides["demo"]
```

Use `--project apps/web` for a pnpm project rooted below the Git root. Without this option the CLI compares the Git root. Supply `--base-major` or `--head-major` if a commit is missing a pinned `packageManager` version or the command uses a different major. Each flag accepts `10`, `11` or `12`. A major-only pin for 10 follows the current v10 install behavior.

| Exit | Result |
| --- | --- |
| 0 | No tracked setting changed or only new entries were added |
| 1 | A tracked entry was removed or its value changed |
| 2 | Invalid input, unsupported configuration or a Git error |

`--json` reports the commit IDs, each setting's before and after values and file paths, and legacy `pnpm.*` entries ignored by modern pnpm. A move that preserves the read value passes.

## What it compares

- String maps for `overrides` and `patchedDependencies` in the selected project's tracked `package.json` and `pnpm-workspace.yaml`.
- pnpm 10 install precedence. Manifest `resolutions` and `pnpm.overrides` combine by key. The resulting nonempty map takes priority over workspace overrides. A manifest patch map takes priority even when empty.
- pnpm 11 and 12 read these maps from `pnpm-workspace.yaml`.
- The CLI reads Git objects directly. It compares registered strings and paths. Package resolution, catalogs, environment interpolation, pnpm hooks, per-package settings, lockfile behavior, and changes to patch contents are outside this report. Delegated workspace `include` files and structured override rules return exit 2.

The project uses the [z13-helper](https://github.com/iannitram/z13-helper/issues/233) and [OpenDataCapture](https://github.com/DouglasNeuroInformatics/OpenDataCapture/issues/1948) reports as examples of the migration problem. The [official codemod](https://github.com/pnpm/codemod/tree/main/v11) moves settings, and [Graft](https://github.com/brandonroberts/graft) checks whether managed patches apply to package content. This CLI reports changes across two refs before an install.

## Development

```sh
npm ci --ignore-scripts
npm test
npm run build
```

Tests use disposable Git repositories. GitHub Actions runs the bundled CLI on Linux, macOS, and Windows with Node 22 and 24.
