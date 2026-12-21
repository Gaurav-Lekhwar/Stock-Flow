import pg from 'pg';
import { randomUUID } from 'node:crypto';
import { benchmarkDatabase } from './database.js';
import { benchmarkApi } from './api.js';

async function run() {
  const connectionString = process.env.BENCHMARK_DATABASE_URL;
  const redisUrl = process.env.BENCHMARK_REDIS_URL;
  if (!connectionString || !new URL(connectionString).pathname.endsWith('_benchmark')) {
    throw new Error('Set BENCHMARK_DATABASE_URL to a separate migrated database ending in _benchmark.');
  }

  const schema = 'bench_' + randomUUID().replaceAll('-', '');
  const pool = new pg.Pool({ connectionString, options: '-c search_path=' + schema, max: 4 });
  let created = false;
  try {
    const info = await pool.query('SELECT current_database() AS name, version() AS version');
    if (!info.rows[0].name.endsWith('_benchmark')) throw new Error('Expected a benchmark database');
    await pool.query('CREATE SCHEMA ' + schema);
    created = true;
    if ((await pool.query('SELECT current_schema() AS name')).rows[0].name !== schema) {
      throw new Error('Unexpected search path');
    }
    const db = await pool.connect();
    let database;
    try {
      database = await benchmarkDatabase(db);
    } finally {
      db.release();
    }
    const api = redisUrl ? await benchmarkApi(pool, redisUrl) : null;
    console.log(JSON.stringify({
      node: process.version, postgres: info.rows[0].version, database, api
    }, null, 2));
  } finally {
    if (created) await pool.query('DROP SCHEMA ' + schema + ' CASCADE');
    await pool.end();
  }
}

run().catch(error => {
  console.error('Benchmark failed:', error.message);
  process.exitCode = 1;
});
