import { ApiError } from '../../middleware/errors.js';
import { getHistory } from './forecast.repository.js';
import { forecast } from './forecast.model.js';

export async function getRecommendation(pool, { warehouseId, sku, safetyStock }) {
  const history = await getHistory(pool, warehouseId, sku);
  if (!history.warehouse_id) throw new ApiError(404, 'WAREHOUSE_NOT_FOUND', 'Warehouse not found');
  if (!history.product_id) throw new ApiError(404, 'PRODUCT_NOT_FOUND', 'Product not found');

  const { sales, onHand, asOf } = history;
  const prediction = forecast(sales);
  const units = prediction.forecastUnits;
  let suggestedUnits = null;
  let explanation;

  if (units === null) {
    const remaining = 14 - sales.length;
    explanation = `Need ${remaining} more complete ${remaining === 1 ? 'day' : 'days'} of sales history.`;
  } else {
    suggestedUnits = Math.max(0, units + safetyStock - onHand);
    explanation = `Expected sales of ${units} plus ${safetyStock} buffer units minus ${onHand} available.`;
    if (suggestedUnits === 0) explanation += ' Current stock covers the forecast and buffer.';
  }

  return {
    sku, warehouseId, asOf, historyDays: sales.length, horizonDays: 7,
    ...prediction, onHand, safetyStock, suggestedUnits, explanation
  };
}
