'use strict';

const { spawnSync } = require('node:child_process');

if (!process.env.TEST_DATABASE_URL) {
  process.stderr.write('TEST_DATABASE_URL is required. Refusing to skip PostgreSQL integration tests in CI.\n');
  process.exit(1);
}

const result = spawnSync(process.execPath, ['--test'], {
  stdio: 'inherit',
  env: process.env
});
if (result.error) throw result.error;
process.exit(result.status === null ? 1 : result.status);
