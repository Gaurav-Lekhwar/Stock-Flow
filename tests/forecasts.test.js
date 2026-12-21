import request from 'supertest';
import { beforeEach, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { forecast, linearRegression } from '../src/modules/forecasts/forecast.model.js';

const pool = { query: vi.fn() };
const app = createApp(pool, new Map([['report', 'reporting']]));
const filters = { warehouseId: '1', sku: 'KB-01' };
const snapshot = {
  warehouse_id: '1', product_id: '2', onHand: 12,
  asOf: '2026-12-21T08:00:00.000Z', sales: Array(28).fill('4')
};

function get(query) {
  return request(app).get('/api/v1/forecasts/restock')
    .set('Authorization', 'Bearer report').query(query);
}

beforeEach(() => {
  pool.query.mockReset();
});

it.each([0, 5, 13])('waits for 14 full days when history is %i days', async days => {
  pool.query.mockResolvedValue({ rows: [{ ...snapshot, sales: Array(days).fill('4') }] });
  const result = await get(filters).expect(200);
  expect(result.body).toMatchObject({
    method: 'INSUFFICIENT_HISTORY', historyDays: days, forecastUnits: null,
    suggestedUnits: null, baselineMae: null, regressionMae: null, safetyStock: 0
  });
  expect(result.body.explanation).toContain(String(14 - days));
});

it.each([14, 55])('uses only the last 14 days at %i days', days => {
  const sales = Array(days - 14).fill(100).concat(Array(13).fill(4), 5);
  expect(forecast(sales)).toEqual({
    method: 'BASELINE', forecastUnits: 29, baselineMae: null, regressionMae: null
  });
});

it('uses the baseline on tied errors', () => {
  expect(forecast(Array(56).fill(4))).toEqual({
    method: 'BASELINE', forecastUnits: 28, baselineMae: 0, regressionMae: 0
  });
});

it('fits past weeks without using later sales and ignores history beyond 56 days', () => {
  const increasing = Array.from({ length: 56 }, (_, i) => i + 1);
  expect(forecast([99999, ...increasing])).toEqual({
    method: 'LINEAR_REGRESSION', forecastUnits: 420, baselineMae: 73, regressionMae: 0
  });
  const lastWeekSpike = Array(49).fill(0).concat(Array(7).fill(4));
  expect(forecast(lastWeekSpike)).toMatchObject({ baselineMae: 7, regressionMae: 7 });
});

it('never predicts negative sales and rounds only the weekly sum', () => {
  expect(linearRegression(Array.from({ length: 28 }, (_, i) => 28 - i))).toBe(0);
  expect(linearRegression(Array.from({ length: 28 }, (_, i) => i % 2))).toBe(4);
});

it('suggests the shortfall including the requested buffer', async () => {
  pool.query.mockResolvedValue({ rows: [{ ...snapshot }] });
  const result = await get({ ...filters, safetyStock: 4 }).expect(200);
  expect(result.body).toMatchObject({
    ...filters, asOf: snapshot.asOf, historyDays: 28, horizonDays: 7, method: 'BASELINE',
    forecastUnits: 28, safetyStock: 4, onHand: 12, suggestedUnits: 20
  });
  expect(pool.query).toHaveBeenCalledTimes(1);
});

it.each([[0, 0, 0], [0, 0, 10000], [4, 100, 0]])('handles quiet days and high stock %#', async (daily, onHand, safetyStock) => {
  pool.query.mockResolvedValue({ rows: [{ ...snapshot, sales: Array(56).fill(daily), onHand }] });
  const result = await get({ ...filters, safetyStock }).expect(200);
  expect(result.body.forecastUnits).toBe(daily * 7);
  expect(result.body.suggestedUnits).toBe(safetyStock);
});

it.each([
  {}, { warehouseId: 1 }, { sku: 'KB-01' }, { ...filters, sku: 'lowercase' },
  { ...filters, safetyStock: -1 }, { ...filters, safetyStock: 1.5 },
  { ...filters, safetyStock: 10001 }, { ...filters, days: 30 }
])('rejects invalid filters %#', async query => {
  await get(query).expect(400);
  expect(pool.query).not.toHaveBeenCalled();
});
