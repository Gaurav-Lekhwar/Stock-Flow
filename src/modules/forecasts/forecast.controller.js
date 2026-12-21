import { forecastSchema } from './forecast.validation.js';
import { getRecommendation } from './forecast.service.js';

export async function getRestockForecast(req, res) {
  const filters = forecastSchema.parse(req.query);
  const result = await getRecommendation(req.app.locals.pool, filters);
  res.json(result);
}
