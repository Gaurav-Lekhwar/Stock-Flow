import { readdir, readFile } from 'node:fs/promises';
import pg from 'pg';

async function migrate() {
  const url = process.env.MIGRATION_DATABASE_URL;
  if (!url) {
    throw new Error('Set MIGRATION_DATABASE_URL before running migrations.');
  }

  const directory = new URL('./migrations/', import.meta.url);
  const files = await readdir(directory);
  const migrations = files.filter(file => file.endsWith('.sql')).sort();

  const client = new pg.Client({ connectionString: url });
  await client.connect();

  try {
    await client.query('BEGIN');
    // Only one migration runner can change the schema at a time.
    await client.query("SELECT pg_advisory_xact_lock(hashtext('stockflow_migrations'))");
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        filename TEXT PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);

    for (const filename of migrations) {
      const result = await client.query(
        'SELECT filename FROM schema_migrations WHERE filename = $1',
        [filename]
      );
      if (result.rowCount > 0) continue;

      console.log('Running', filename);
      const sql = await readFile(new URL(filename, directory), 'utf8');
      await client.query(sql);
      await client.query('INSERT INTO schema_migrations (filename) VALUES ($1)', [filename]);
    }

    await client.query('COMMIT');
    console.log('Database is up to date.');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    await client.end();
  }
}

migrate().catch(error => {
  console.error('Migration failed:', error.message);
  process.exitCode = 1;
});
