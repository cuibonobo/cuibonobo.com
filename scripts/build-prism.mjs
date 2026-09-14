import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

/**
 * Concatenates Prism's own component files into one static, self-hosted
 * script — no bundler, matching every other static asset in `static/`.
 * Order matters: `clike` before the languages that extend it, `typescript`
 * after `javascript` (it extends javascript's grammar at load time).
 */
const COMPONENTS = [
  'prism-core',
  'prism-clike',
  'prism-javascript',
  'prism-typescript',
  'prism-python',
  'prism-bash',
  'prism-batch',
  'prism-powershell'
];

const require = createRequire(import.meta.url);
const componentsDir = path.dirname(require.resolve('prismjs/components/prism-core.js'));

const banner = `/* Built from prismjs components by scripts/build-prism.mjs — do not edit directly. */\n`;
const body = COMPONENTS.map((name) =>
  readFileSync(path.join(componentsDir, `${name}.js`), 'utf8')
).join('\n');

mkdirSync('static', { recursive: true });
writeFileSync(path.join('static', 'prism.js'), banner + body);
console.info(`Wrote static/prism.js from ${COMPONENTS.length} Prism components.`);
