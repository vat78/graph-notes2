import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const root = fileURLToPath(new URL('..', import.meta.url));

function run(command, args, capture = false) {
  const result = spawnSync(command, args, {
    cwd: root,
    encoding: 'utf8',
    stdio: capture ? ['ignore', 'pipe', 'inherit'] : 'inherit',
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
  return result.stdout;
}

const flags = ['--no-banner', '--redact=100', '--exit-code=1', '--validation=false'];
run('betterleaks', [
  'git',
  '.',
  ...flags,
  '--log-opts=--all --full-history --diff-merges=first-parent',
]);

// Git supplies the file list so ignored local data and installed packages are not scanned.
const files = run('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], true)
  .split('\0')
  .filter((path) => path && existsSync(join(root, path)));
if (files.length === 0) throw new Error('No project files found for the secrets scan.');
run('betterleaks', ['dir', ...flags, '--', ...files]);
