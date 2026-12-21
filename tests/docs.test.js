import SwaggerParser from '@apidevtools/swagger-parser';
import request from 'supertest';
import { expect, it } from 'vitest';
import { parse } from 'yaml';
import { createApp } from '../src/app.js';
import { productSchema } from '../src/modules/products/product.validation.js';
import { restockSchema } from '../src/modules/inventory/inventory.validation.js';
import { orderSchema, emptyObject } from '../src/modules/orders/order.validation.js';

const app = createApp(null);

it('serves Swagger UI and its local assets', async () => {
  await request(app).get('/docs').expect(301);
  const page = await request(app).get('/docs/').expect(200);
  expect(page.text).toContain('StockFlow API');
  const init = await request(app).get('/docs/swagger-ui-init.js').expect(200);
  expect(init.text).toContain('/openapi.json');
  await request(app).head('/docs/swagger-ui.css').expect(200);
  await request(app).head('/docs/swagger-ui-bundle.js').expect(200);
});

it('serves identical valid OpenAPI contracts in YAML and JSON', async () => {
  const yaml = await request(app).get('/openapi.yaml').expect(200);
  const json = await request(app).get('/openapi.json').expect(200);
  expect(parse(yaml.text)).toEqual(json.body);
  const spec = await SwaggerParser.validate(json.body);
  expect(spec.security).toEqual([{ serviceToken: [] }]);
  expect(spec.paths['/health'].get.security).toEqual([]);
  expect(spec.paths['/ready'].get.security).toEqual([]);
  expect(spec.components.securitySchemes.serviceToken.scheme).toBe('bearer');
});

it('documents all business operations and keeps them protected', async () => {
  const { body } = await request(app).get('/openapi.json');
  const operations = [];
  for (const [path, methods] of Object.entries(body.paths)) {
    if (!path.startsWith('/api/v1/')) continue;
    for (const [method, operation] of Object.entries(methods)) {
      operations.push(operation.operationId);
      expect(operation.security).toBeUndefined();
      expect(operation.responses['401']).toBeDefined();
      expect(operation.responses['403']).toBeDefined();
      await request(app)[method](path.replace('{id}', '1')).expect(401);
    }
  }
  expect(operations.sort()).toEqual([
    'listProducts', 'createProduct', 'getBalance', 'getLowStock', 'getMovements',
    'restock', 'placeOrder', 'getOrder', 'cancelOrder', 'getSales', 'getTopProducts',
    'getRestockForecast'
  ].sort());
});

it('uses POST examples accepted by the application validators', async () => {
  const { body } = await request(app).get('/openapi.json');
  const spec = await SwaggerParser.dereference(body);
  for (const [path, schema] of Object.entries({
    products: productSchema,
    'inventory/restock': restockSchema,
    orders: orderSchema,
    'orders/{id}/cancel': emptyObject
  })) {
    const operation = spec.paths['/api/v1/' + path].post;
    const example = operation.requestBody.content['application/json'].schema.example;
    expect(schema.parse(example)).toEqual(example);
  }
});
