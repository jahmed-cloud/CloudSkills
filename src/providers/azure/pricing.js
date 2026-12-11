import { z } from 'zod';

const label = z.string().trim().min(1).max(180);
export const estimateSchema = z.object({
  currency: z.string().regex(/^[A-Z]{3}$/).default('USD'),
  items: z.array(z.object({
    item: label, region: label, service: label, sku: label, meter: label, product: label.optional(),
    unit: label, quantity: z.number().finite().positive(), unitPrice: z.number().finite().nonnegative().optional(),
    source: label.optional(),
  })).min(1).max(50),
});

async function lookup(item, currency, fetcher) {
  const filters = { armRegionName: item.region, serviceName: item.service, armSkuName: item.sku, meterName: item.meter, priceType: 'Consumption' };
  if (item.product) filters.productName = item.product;
  const url = new URL('https://prices.azure.com/api/retail/prices');
  url.searchParams.set('currencyCode', "'" + currency + "'");
  url.searchParams.set('$filter', Object.entries(filters).map(([key, value]) => key + " eq '" + value.replaceAll("'", "''") + "'").join(' and '));
  const rates = [];
  let next = url;
  for (let n = 0; next && n < 10; n++) {
    if (next.origin !== url.origin || next.pathname !== url.pathname) throw new Error('Azure pricing returned an unexpected continuation');
    const response = await fetcher(next, { redirect: 'error', signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw new Error('Azure pricing request failed: HTTP ' + response.status);
    const data = await response.json();
    rates.push(...data.Items.filter(row => row.currencyCode === currency && row.type === 'Consumption' &&
      row.armRegionName === item.region && row.armSkuName === item.sku && row.serviceName === item.service &&
      row.meterName === item.meter && row.unitOfMeasure === item.unit && (!item.product || row.productName === item.product)));
    next = data.NextPageLink ? new URL(data.NextPageLink) : null;
  }
  if (next || rates.length !== 1 || rates[0].tierMinimumUnits !== 0 || !Number.isFinite(rates[0].retailPrice) || rates[0].retailPrice < 0) {
    throw new Error('Azure pricing needs one exact flat rate for ' + item.item + '. Check region, SKU, product, meter and unit or supply a sourced rate.');
  }
  return { unitPrice: rates[0].retailPrice, source: 'Azure Retail Prices ' + rates[0].meterId + ' effective ' + rates[0].effectiveStartDate };
}

export async function estimate(input, fetcher = fetch) {
  const { currency, items } = estimateSchema.parse(input);
  const lines = [];
  for (const item of items) {
    if (item.unitPrice !== undefined && !item.source) throw new Error('Provide a source for each supplied price');
    const rate = item.unitPrice === undefined ? await lookup(item, currency, fetcher) : item;
    const monthly = Math.round(rate.unitPrice * item.quantity * 100) / 100;
    if (!Number.isFinite(monthly)) throw new Error('Invalid cost amount');
    const notes = [item.region, item.sku, item.meter, item.quantity + ' × ' + rate.unitPrice + ' per ' + item.unit, rate.source].join(' · ');
    if (notes.length > 500) throw new Error('Provide shorter cost labels and source for the board proposal');
    lines.push({ item: item.item, monthly, notes });
  }
  return { monthlyEstimate: Math.round(lines.reduce((total, line) => total + line.monthly, 0) * 100) / 100,
    cost: { currency, basis: 'Monthly quantities at listed unit rates. Excludes unlisted usage, taxes and additional discounts.', items: lines } };
}
