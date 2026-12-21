function sum(values) {
  return values.reduce((total, value) => total + value, 0);
}

export function baseline(sales) {
  const last14Days = sales.slice(-14);
  return Math.ceil(sum(last14Days) * 7 / 14);
}

export function linearRegression(sales) {
  const days = sales.slice(-28);
  const meanDay = (days.length - 1) / 2;
  const meanSales = sum(days) / days.length;

  let numerator = 0;
  let denominator = 0;
  for (let day = 0; day < days.length; day++) {
    const distance = day - meanDay;
    numerator += distance * (days[day] - meanSales);
    denominator += distance * distance;
  }

  const slope = numerator / denominator;
  const intercept = meanSales - slope * meanDay;
  let total = 0;
  for (let day = 28; day < 35; day++) {
    total += Math.max(0, intercept + slope * day);
  }

  // Avoid rounding a floating-point value like 28.000000000000004 up to 29.
  return Math.ceil(Number(total.toFixed(8)));
}

function weeklyError(sales, predict) {
  let totalError = 0;
  for (const cutoff of [28, 35, 42, 49]) {
    const prediction = predict(sales.slice(0, cutoff));
    const actual = sum(sales.slice(cutoff, cutoff + 7));
    totalError += Math.abs(prediction - actual);
  }
  return totalError / 4;
}

export function forecast(sales) {
  const history = sales.slice(-56);
  const result = {
    method: 'INSUFFICIENT_HISTORY',
    forecastUnits: null,
    baselineMae: null,
    regressionMae: null
  };
  if (history.length < 14) return result;

  result.method = 'BASELINE';
  result.forecastUnits = baseline(history);
  if (history.length < 56) return result;

  result.baselineMae = weeklyError(history, baseline);
  const error = weeklyError(history, linearRegression);
  const prediction = linearRegression(history);
  if (!Number.isFinite(error) || !Number.isFinite(prediction)) return result;

  result.regressionMae = error;
  if (error < result.baselineMae) {
    result.method = 'LINEAR_REGRESSION';
    result.forecastUnits = prediction;
  }
  return result;
}
