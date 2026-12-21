import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';

const history = `
  SELECT id, created_at FROM orders
  WHERE customer_ref = 'C-21'
  ORDER BY created_at DESC, id DESC
  LIMIT 25
`;
const insert = await readFile(new URL('./orders.sql', import.meta.url), 'utf8');

function median(times) {
  return [...times].sort((a, b) => a - b)[2];
}

async function measureReads(db) {
  const rows = (await db.query(history)).rows; // Warm up before timing.
  const runs = [];
  for (let i = 0; i < 5; i++) {
    const result = await db.query('EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ' + history);
    const plan = result.rows[0]['QUERY PLAN'][0];
    runs.push({
      timeMs: plan['Execution Time'],
      hits: plan.Plan['Shared Hit Blocks'],
      reads: plan.Plan['Shared Read Blocks'],
      plan: plan.Plan
    });
  }
  const medianMs = median(runs.map(run => run.timeMs));
  const plan = runs.find(run => run.timeMs === medianMs).plan;
  return {
    rows,
    stats: {
      medianMs,
      runs: runs.map(({ timeMs, hits, reads }) => ({ timeMs, hits, reads })),
      plan
    }
  };
}

async function measureWrites(db) {
  // Roll back a separate table so these batches never affect the reports.
  await db.query('BEGIN');
  try {
    await db.query('CREATE TABLE write_sample (LIKE orders INCLUDING ALL)');
    const write = insert.replace('INSERT INTO orders', 'INSERT INTO write_sample');
    await db.query(write, [1, 100000]);
    const timesMs = [];
    for (let i = 0; i < 5; i++) {
      const start = 100001 + 1000 * i;
      const result = await db.query('EXPLAIN (ANALYZE, FORMAT JSON) ' + write, [start, start + 999]);
      timesMs.push(result.rows[0]['QUERY PLAN'][0]['Execution Time']);
    }
    return { medianMs: median(timesMs), timesMs };
  } finally {
    await db.query('ROLLBACK');
  }
}

export async function benchmarkDatabase(db) {
  await db.query('CREATE TABLE orders (LIKE public.orders INCLUDING ALL)');
  await db.query(insert, [1, 100000]);
  await db.query('ANALYZE orders');
  const counts = await db.query(`
    SELECT count(*)::int AS orders,
           count(*) FILTER (WHERE customer_ref = 'C-21')::int AS matches
    FROM orders
  `);

  const before = await measureReads(db);
  const writesBefore = await measureWrites(db);
  await db.query('CREATE INDEX orders_customer_history ON orders (customer_ref, created_at DESC, id DESC)');
  const after = await measureReads(db);
  assert.equal(before.rows.length, 25);
  assert.deepEqual(before.rows, after.rows);
  const writesAfter = await measureWrites(db);
  const size = await db.query("SELECT pg_relation_size('orders_customer_history')::int AS bytes");

  return {
    ...counts.rows[0], returned: before.rows.length, indexBytes: size.rows[0].bytes,
    before: before.stats, after: after.stats, writesBefore, writesAfter
  };
}
