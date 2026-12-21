import { findProducts, insertProduct } from './product.repository.js';

export async function createProduct(pool, product) {
  // The unique SKU constraint also handles simultaneous requests.
  return insertProduct(pool, product);
}

export async function listProducts(pool, filters) {
  const items = await findProducts(pool, filters);
  let nextCursor = null;

  // The extra row tells us whether another page exists.
  if (items.length > filters.limit) {
    items.pop();
    nextCursor = items[items.length - 1].id;
  }

  return { items, nextCursor };
}
