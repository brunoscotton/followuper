const text = value => String(value ?? '').trim();
const quoteNumber = value => text(value).replace(/\.0$/, '').replace(/-\d{1,3}$/, '');
const sameInstant = (a, b) => a && b && Number.isFinite(new Date(a).getTime()) && new Date(a).getTime() === new Date(b).getTime();

function localDay(value) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date);
  const get = type => parts.find(part => part.type === type)?.value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

export function isAccidentalHistoricalQuote(quote, row, importDay) {
  if (!row || !row.orderNumber || quote.status !== 'fechada') return false;
  if (text(quote.closeDetails?.orderNumber) !== text(row.orderNumber) || quote.quoteDate !== row.quoteDate) return false;
  if (quote.clientCode && row.clientCode && quote.clientCode !== row.clientCode) return false;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(importDay) || !row.quoteDate || row.quoteDate.slice(0, 7) >= importDay.slice(0, 7)) return false;
  if (localDay(quote.createdAt) !== importDay) return false;
  const history = Array.isArray(quote.history) ? quote.history : [];
  const created = history.some(event => event.type === 'created' && event.details?.source === 'upload' && sameInstant(event.createdAt, quote.createdAt));
  const closed = history.some(event => event.type === 'closed' && event.label === 'Virou pedido pelo upload' && sameInstant(event.createdAt, quote.createdAt));
  const manuallyClosed = history.some(event => event.type === 'closed' && event.label !== 'Virou pedido pelo upload');
  return created && closed && !manuallyClosed;
}

export function isUntouchedEmptyHistoricalTracking(entry, quote) {
  if (!quote || entry.quoteId !== quote.id || text(entry.orderNumber) !== text(quote.closeDetails?.orderNumber)) return false;
  if (entry.status !== 'Em andamento' || entry.deliverySituation !== 'etiqueta' || entry.correiosUpdateFailed) return false;
  const delay = new Date(entry.createdAt) - new Date(quote.createdAt);
  if (!Number.isFinite(delay) || delay < 0 || delay > 120000 || !sameInstant(entry.updatedAt, entry.createdAt)) return false;
  return ['invoiceNumber', 'invoiceIssueDate', 'trackingCode', 'carrier', 'carrierCode', 'freightValue', 'expectedDeliveryDate', 'notes', 'finalizedAt']
    .every(key => !text(entry[key]));
}

export function buildHistoricalRepairPlan(rows, quotes, entries, importDay) {
  const source = new Map(rows.map(row => [quoteNumber(row.quoteNumber), row]));
  const affectedQuotes = quotes.filter(quote => isAccidentalHistoricalQuote(quote, source.get(quoteNumber(quote.quoteNumber)), importDay));
  const byId = new Map(affectedQuotes.map(quote => [quote.id, quote]));
  const linked = entries.filter(entry => byId.has(entry.quoteId));
  const removable = linked.filter(entry => isUntouchedEmptyHistoricalTracking(entry, byId.get(entry.quoteId)));
  const removableIds = new Set(removable.map(entry => entry.id));
  return { importDay, quotes: affectedQuotes, removable, protected: linked.filter(entry => !removableIds.has(entry.id)) };
}
