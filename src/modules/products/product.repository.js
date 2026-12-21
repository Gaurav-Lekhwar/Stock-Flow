export async function insertProduct(pool, product) {
  const result = await pool.query(`
    INSERT INTO products (sku, name, category_id, price)
    VALUES ($1, $2, $3, $4)
    ON CONFLICT (sku) DO NOTHING
    RETURNING id, sku, name, category_id AS "categoryId", price
  `, [product.sku, product.name, product.categoryId, product.price]);

  return result.rows[0];
}

export async function findProducts(pool, filters) {
  const { sku, name, categoryId, minPrice, maxPrice, afterId, limit } = filters;

  const result = await pool.query(`
    SELECT id, sku, name, category_id AS "categoryId", price
    FROM products
    WHERE id > $1
      AND ($2::text IS NULL OR sku = $2)
      AND ($3::bigint IS NULL OR category_id = $3)
      AND ($4::text IS NULL OR strpos(lower(name), lower($4)) > 0)
      AND ($5::numeric IS NULL OR price >= $5)
      AND ($6::numeric IS NULL OR price <= $6)
    ORDER BY id
    LIMIT $7
  `, [afterId, sku, categoryId, name, minPrice, maxPrice, limit + 1]);

  return result.rows;
}
