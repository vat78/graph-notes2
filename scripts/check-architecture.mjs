import { spawnSync } from 'node:child_process';
import { readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getAvailableTranspilers } from 'dependency-cruiser';

const roots = ['apps/client/src', 'apps/client/test', 'apps/server/src', 'packages/shared/src'];
const root = process.cwd();

async function sourceFiles(directory) {
  const files = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = resolve(directory, entry.name);
    if (entry.isDirectory()) files.push(...(await sourceFiles(path)));
    else if (entry.isFile() && /\.(?:[cm]?[jt]s|[jt]sx)$/.test(entry.name)) files.push(path);
  }
  return files;
}

async function check() {
  const typescript = getAvailableTranspilers().find(
    (transpiler) => transpiler.name === 'typescript',
  );
  if (!typescript?.available)
    throw new Error(
      'Нет совместимого API TypeScript для dependency-cruiser. Выполните npm ci с закреплённой версией TypeScript.',
    );
  const expected = (
    await Promise.all(roots.map((path) => sourceFiles(resolve(root, path))))
  ).flat();
  if (!expected.length) throw new Error('Не найдены исходные файлы для архитектурной проверки.');

  const binary = fileURLToPath(
    new URL('../node_modules/dependency-cruiser/bin/dependency-cruiser.mjs', import.meta.url),
  );
  const result = spawnSync(
    process.execPath,
    [binary, '--config', '.dependency-cruiser.cjs', '--output-type', 'json', ...roots],
    {
      cwd: root,
      encoding: 'utf8',
      maxBuffer: 32 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'inherit'],
    },
  );
  if (result.error) throw result.error;
  if (result.signal) throw new Error(`dependency-cruiser остановлен сигналом ${result.signal}.`);
  const report = JSON.parse(result.stdout);
  if (!Array.isArray(report.modules) || !report.modules.length)
    throw new Error('dependency-cruiser вернул пустой граф. Архитектура не проверена.');
  const issues = report.summary?.environment?.issues ?? [];
  if (issues.length)
    throw new Error(
      `Неполноценное окружение анализа: ${issues.map((issue) => issue.name).join(', ')}.`,
    );
  const scanned = new Set(report.modules.map((module) => resolve(root, module.source)));
  const missing = expected.filter((path) => !scanned.has(path));
  if (missing.length)
    throw new Error(
      `Не проверены исходные файлы:\n${missing.map((path) => `  ${path}`).join('\n')}`,
    );

  const violations = report.summary?.violations;
  if (!Array.isArray(violations))
    throw new Error('В отчёте dependency-cruiser нет результата проверки правил.');
  for (const violation of violations) {
    console.error(
      `${violation.rule.severity} ${violation.rule.name}: ${violation.from}${violation.to ? ` → ${violation.to}` : ''}`,
    );
  }
  if (result.status !== 0 || violations.some((violation) => violation.rule.severity === 'error'))
    process.exitCode = result.status || 1;
  else
    console.log(
      `Архитектура проверена: ${expected.length} исходных файлов, ${report.summary.totalCruised} модулей, ${report.summary.totalDependenciesCruised} зависимостей.`,
    );
}

try {
  await check();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
