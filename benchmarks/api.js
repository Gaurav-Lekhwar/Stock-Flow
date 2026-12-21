import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { createRedis } from '../src/config/redis.js';

const path = '/api/v1/reports/sales?from=2026-01-01&to=2026-04-01';
const concurrency = 4;

async function measure(url, headers, expected) {
  const times = [];
  let failed = 0;
  const start = performance.now();
  async function worker() {
    while (performance.now() - start < 5000) {
      const sent = performance.now();
      try {
        const response = await fetch(url, { headers, signal: AbortSignal.timeout(5000) });
        const body = await response.text();
        if (response.status !== 200 || body !== expected) failed++;
        else times.push(performance.now() - sent);
      } catch {
        failed++;
      }
    }
  }

  await Promise.all(Array.from({ length: concurrency }, worker));
  const elapsed = (performance.now() - start) / 1000;
  assert.ok(times.length > 0, 'No successful sales responses');
  times.sort((a, b) => a - b);
  return {
    completed: times.length, failed,
    requestsPerSecond: Number((times.length / elapsed).toFixed(1)),
    medianMs: Number(times[Math.floor(times.length / 2)].toFixed(2)),
    p95Ms: Number(times[Math.ceil(times.length * 0.95) - 1].toFixed(2))
  };
}

export async function benchmarkApi(pool, redisUrl) {
  const prefix = 'benchmark:' + randomUUID() + ':';
  const redis = createRedis(redisUrl, console, prefix);
  const token = randomUUID();
  const headers = { Authorization: 'Bearer ' + token };
  let queries = 0;
  const db = {
    query(sql, params) {
      queries++;
      return pool.query(sql, params);
    }
  };
  const app = createApp(db, new Map([[token, 'reporting']]));
  const server = app.listen(0, '127.0.0.1');

  try {
    await Promise.all([once(server, 'listening'), once(redis, 'ready', { signal: AbortSignal.timeout(5000) })]);
    const url = 'http://127.0.0.1:' + server.address().port + path;
    const response = await fetch(url, { headers });
    assert.equal(response.status, 200);
    const expected = await response.text();
    const report = JSON.parse(expected);
    assert.equal(report.days.length, 90);
    assert.equal(report.totalRevenue, '25950000.00');

    queries = 0;
    const direct = await measure(url, headers, expected);
    direct.databaseQueries = queries;

    app.locals.redis = redis;
    const warmup = await fetch(url, { headers });
    assert.equal(await warmup.text(), expected);
    queries = 0;
    const cached = await measure(url, headers, expected);
    cached.databaseQueries = queries;
    assert.equal(queries, 0, 'Redis did not serve every warm request');
    return { path, concurrency, secondsPerRun: 5, direct, cached };
  } finally {
    server.close();
    if (redis.status === 'ready') await redis.del('stockflow:sales:generation').catch(() => {});
    redis.disconnect();
  }
}
