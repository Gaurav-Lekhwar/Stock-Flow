import { setTimeout as wait } from 'node:timers/promises';

async function runOnce(pool, work) {
  const client = await pool.connect();
  let committing = false;
  let discard = false;

  try {
    await client.query('BEGIN ISOLATION LEVEL READ COMMITTED');
    const result = await work(client);
    committing = true;
    await client.query('COMMIT');
    return result;
  } catch (error) {
    // A dropped connection during COMMIT can leave the outcome unknown.
    if (committing && !canRetry(error)) {
      discard = true;
      return null;
    }

    try {
      await client.query('ROLLBACK');
    } catch {
      discard = true;
    }
    throw error;
  } finally {
    client.release(discard);
  }
}

function canRetry(error) {
  // PostgreSQL deadlock or serialization failure.
  return error.code === '40P01' || error.code === '40001';
}

export async function runTransaction(pool, work) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      return await runOnce(pool, work);
    } catch (error) {
      if (!canRetry(error) || attempt === 3) throw error;
      await wait(10 + Math.random() * 40);
    }
  }
}
