import { randomUUID } from 'node:crypto';
import pg from 'pg';
import request from 'supertest';
import { expect, it } from 'vitest';
import { createApp } from '../../src/app.js';

const url = process.env.TEST_DATABASE_URL;

it.skipIf(!url)('creates and queries products in PostgreSQL', async () => {
  const client = new pg.Client({ connectionString: url });
  await client.connect();

  try {
    const db = await client.query('SELECT current_database() AS name');
    expect(db.rows[0].name).toMatch(/_test$/);
    await client.query('BEGIN');
    const categories = await client.query('SELECT id FROM categories ORDER BY id LIMIT 2');
    const [first, second] = categories.rows;
    const tokens = new Map([['ops', 'operations'], ['store', 'checkout']]);
    const app = createApp(client, tokens);
    const path = '/api/v1/products';
    const prefix = randomUUID().toUpperCase();
    const product = { sku: prefix + '-1', name: prefix + ' Keyboard', categoryId: first.id, price: '799.50' };
    const post = body => request(app).post(path).set('Authorization', 'Bearer ops').send(body);
    const get = query => request(app).get(path).set('Authorization', 'Bearer store').query(query);

    const created = await post(product).expect(201);
    expect(created.body).toEqual({ ...product, id: expect.any(String) });
    const duplicate = await post(product).expect(409);
    expect(duplicate.body.error.code).toBe('DUPLICATE_SKU');
    await post({ ...product, sku: prefix + '-2', categoryId: second.id, price: 900 }).expect(201);

    const lookup = await get({ sku: product.sku }).expect(200);
    expect(lookup.body).toEqual({ items: [created.body], nextCursor: null });
    const filters = { name: prefix.toLowerCase(), limit: 1 };
    const page = await get(filters).expect(200);
    expect(page.body).toEqual({ items: [created.body], nextCursor: created.body.id });
    const last = await get({ ...filters, afterId: page.body.nextCursor }).expect(200);
    expect(last.body.items.map(item => item.price)).toEqual(['900.00']);
    expect(last.body.nextCursor).toBeNull();

    const filtered = await get({ name: prefix, categoryId: first.id, minPrice: '799.50', maxPrice: '799.50' });
    expect(filtered.body.items).toEqual([created.body]);
    const empty = await get({ name: prefix, minPrice: '901' }).expect(200);
    expect(empty.body).toEqual({ items: [], nextCursor: null });
    await post({ ...product, sku: prefix + '-3', categoryId: '9223372036854775807' }).expect(404);
  } finally {
    await client.query('ROLLBACK');
    await client.end();
  }
}, 15000);
