import { defineConfig } from 'vitest/config';

const url = process.env.TEST_DATABASE_URL;
if (!url || !new URL(url).pathname.endsWith('_test')) {
  throw new Error('Set TEST_DATABASE_URL to a separate database ending in _test.');
}

export default defineConfig({
  test: {
    include: ['tests/integration/*.test.js'],
    fileParallelism: false
  }
});
