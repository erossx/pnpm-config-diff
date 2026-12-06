import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';

const yamlLicense = await readFile(new URL('../node_modules/yaml/LICENSE', import.meta.url), 'utf8');
await build({
  entryPoints: ['src/cli.mjs'],
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'cjs',
  outfile: 'dist/pnpm-config-diff.cjs',
  legalComments: 'eof',
  footer: { js: `/* Bundled dependency: yaml\n${yamlLicense.trim()}\n*/` },
});
