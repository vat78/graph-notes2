import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const project = fileURLToPath(new URL('..', import.meta.url));
const sources = {
  'apps/client/src/view.tsx':
    "import type { Shared } from '@my-notes/shared/types';\nimport { createElement } from 'react';\nexport const view = <section />;\nexport type View = Shared;\n",
  'apps/client/test/example.ts': "import { token } from 'dev-only';\nexport { token };\n",
  'apps/server/src/entry.cts': 'export const server = 1;\n',
  'apps/server/src/entry.test.ts': "import { token } from 'dev-only';\nexport { token };\n",
  'packages/shared/src/types.ts': 'export interface Shared { value: number }\n',
  'packages/shared/src/entry.mts': 'export const shared = 1;\n',
  'packages/shared/src/ambient.d.ts': 'export interface Ambient { value: string }\n',
};

async function put(root, path, value) {
  await mkdir(dirname(join(root, path)), { recursive: true });
  await writeFile(join(root, path), value);
}
async function fixture(t, changes = {}) {
  const root = await mkdtemp(join(tmpdir(), 'my-notes-architecture-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'scripts'), { recursive: true });
  await mkdir(join(root, 'node_modules/@my-notes'), { recursive: true });
  await cp(
    join(project, 'scripts/check-architecture.mjs'),
    join(root, 'scripts/check-architecture.mjs'),
  );
  await cp(join(project, '.dependency-cruiser.cjs'), join(root, '.dependency-cruiser.cjs'));
  await cp(join(project, 'tsconfig.base.json'), join(root, 'tsconfig.base.json'));
  await symlink(
    join(project, 'node_modules/dependency-cruiser'),
    join(root, 'node_modules/dependency-cruiser'),
    'dir',
  );
  await put(
    root,
    'package.json',
    JSON.stringify({ type: 'module', private: true, devDependencies: { 'dev-only': '1.0.0' } }),
  );
  await put(
    root,
    'apps/client/package.json',
    JSON.stringify({ dependencies: { react: '1.0.0', '@my-notes/shared': '1.0.0' } }),
  );
  await put(
    root,
    'packages/shared/package.json',
    JSON.stringify({
      name: '@my-notes/shared',
      exports: { './types': { types: './src/types.ts', default: './dist/types.js' } },
    }),
  );
  await symlink(join(root, 'packages/shared'), join(root, 'node_modules/@my-notes/shared'), 'dir');
  for (const name of ['react', 'dev-only']) {
    await put(
      root,
      `node_modules/${name}/package.json`,
      JSON.stringify({ name, version: '1.0.0', main: 'index.js' }),
    );
    await put(
      root,
      `node_modules/${name}/index.js`,
      'export const token = 1; export const createElement = () => null;\n',
    );
  }
  for (const [path, content] of Object.entries({ ...sources, ...changes }))
    await put(root, path, content);
  return root;
}
function run(root) {
  const result = spawnSync(process.execPath, ['scripts/check-architecture.mjs'], {
    cwd: root,
    encoding: 'utf8',
  });
  assert.ifError(result.error);
  return { status: result.status, output: result.stdout + result.stderr };
}

test('architecture accepts TS/TSX/MTS/CTS/declarations, workspace type imports and dev imports in tests without building', async (t) => {
  const result = run(await fixture(t));
  assert.equal(result.status, 0, result.output);
  assert.match(result.output, /7 исходных файлов/);
});

const violations = [
  [
    'client/server dynamic import',
    'apps/client/src/bad.ts',
    "export const bad = () => import('../../server/src/entry.cts');",
    'client-does-not-import-server',
  ],
  [
    'server/client type import',
    'apps/server/src/bad.ts',
    "export type Bad = import('../../client/src/view').View;",
    'server-does-not-import-client',
  ],
  [
    'shared/client import',
    'packages/shared/src/bad.ts',
    "export { view } from '../../../apps/client/src/view';",
    'shared-is-platform-independent',
  ],
  [
    'shared/React type import',
    'packages/shared/src/bad.ts',
    "import type { token } from 'react'; export type Bad = typeof token;",
    'shared-is-platform-independent',
  ],
  [
    'shared builtin inline type import',
    'packages/shared/src/bad.ts',
    "export type Bad = import('node:fs').Stats;",
    'shared-does-not-import-node-builtins',
  ],
  [
    'production/dev dependency',
    'apps/client/src/bad.ts',
    "export { token } from 'dev-only';",
    'production-does-not-import-dev-dependencies',
  ],
  [
    'unresolved import',
    'apps/client/src/bad.ts',
    "export { missing } from './does-not-exist';",
    'no-unresolved-imports',
  ],
];
for (const [name, path, content, rule] of violations) {
  test(`architecture rejects ${name}`, async (t) => {
    const result = run(await fixture(t, { [path]: content }));
    assert.equal(result.status, 1, result.output);
    assert.match(result.output, new RegExp(rule));
  });
}

test('architecture rejects cycles including type-only imports', async (t) => {
  const root = await fixture(t, {
    'apps/client/src/first.ts': "import type { B } from './second'; export interface A { b: B }",
    'apps/client/src/second.ts': "import type { A } from './first'; export interface B { a: A }",
  });
  const result = run(root);
  assert.equal(result.status, 1, result.output);
  assert.match(result.output, /no-circular/);
});

test('architecture permits type-only dev dependencies while still scanning their imports', async (t) => {
  const root = await fixture(t, {
    'apps/client/src/type.ts':
      "import type { token } from 'dev-only'; export type Dev = typeof token;",
  });
  const result = run(root);
  assert.equal(result.status, 0, result.output);
});

async function mockCruiser(root, report, available = true) {
  await rm(join(root, 'node_modules/dependency-cruiser'));
  await put(
    root,
    'node_modules/dependency-cruiser/package.json',
    JSON.stringify({ type: 'module', exports: './index.mjs' }),
  );
  await put(
    root,
    'node_modules/dependency-cruiser/index.mjs',
    `export const getAvailableTranspilers = () => [{ name: 'typescript', available: ${available} }];`,
  );
  await put(
    root,
    'node_modules/dependency-cruiser/bin/dependency-cruiser.mjs',
    `console.log(${JSON.stringify(JSON.stringify(report))});`,
  );
}
for (const [name, report, expected, available] of [
  ['unavailable compiler API', {}, /Нет совместимого API TypeScript/, false],
  ['empty graph with exit 0', { modules: [], summary: { violations: [] } }, /пустой граф/, true],
  [
    'partial graph with exit 0',
    { modules: [{ source: Object.keys(sources)[0] }], summary: { violations: [] } },
    /Не проверены исходные файлы/,
    true,
  ],
  [
    'parser warning with exit 0',
    {
      modules: Object.keys(sources).map((source) => ({ source })),
      summary: { violations: [], environment: { issues: [{ name: 'missing-tsc-transpiler' }] } },
    },
    /missing-tsc-transpiler/,
    true,
  ],
]) {
  test(`architecture rejects ${name}`, async (t) => {
    const root = await fixture(t);
    await mockCruiser(root, report, available);
    const result = run(root);
    assert.equal(result.status, 1, result.output);
    assert.match(result.output, expected);
  });
}
