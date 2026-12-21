import { readFile } from 'node:fs/promises';
import pg from 'pg';

async function seed() {
  const url = process.env.MIGRATION_DATABASE_URL;
  if (!url) {
    throw new Error('Set MIGRATION_DATABASE_URL before running the seed.');
  }

  const file = new URL('./seeds/categories_and_warehouses.sql', import.meta.url);
  const sql = await readFile(file, 'utf8');
  const client = new pg.Client({ connectionString: url });
  await client.connect();

  try {
    await client.query('BEGIN');
    await client.query(sql);

    const categories = await client.query('SELECT id, name FROM categories ORDER BY id');
    const warehouses = await client.query('SELECT id, name, location FROM warehouses ORDER BY id');
    await client.query('COMMIT');

    console.log(JSON.stringify({
      categories: categories.rows,
      warehouses: warehouses.rows
    }, null, 2));
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    await client.end();
  }
}

seed().catch(error => {
  console.error('Seed failed:', error.message);
  process.exitCode = 1;
});
