import { supabase } from './supabaseClient';

const STORAGE_KEY = 'followuper.quotes.v1';
const MAX_CONCURRENT_QUOTE_WRITES = 4;
let activeQuoteWrites = 0;
const pendingQuoteWrites = [];

// Loading the full history can trigger hundreds of automatic archive updates.
// Share one bounded queue so independent effects cannot flood the browser/network.
function runQuoteWrite(task) {
  return new Promise((resolve, reject) => {
    pendingQuoteWrites.push({ task, resolve, reject });
    drainQuoteWrites();
  });
}

function drainQuoteWrites() {
  while (activeQuoteWrites < MAX_CONCURRENT_QUOTE_WRITES && pendingQuoteWrites.length) {
    const { task, resolve, reject } = pendingQuoteWrites.shift();
    activeQuoteWrites += 1;
    Promise.resolve().then(task).then(resolve, reject).finally(() => {
      activeQuoteWrites -= 1;
      drainQuoteWrites();
    });
  }
}

export const persistenceMode = supabase ? 'supabase' : 'local';

function loadLocalQuotes() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
  } catch {
    return [];
  }
}

function saveLocalQuotes(quotes) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(quotes));
  } catch (error) {
    // In cloud mode the browser cache is optional, never the source of truth.
    if (!supabase) throw error;
  }
}

export function cacheQuotes(quotes) {
  saveLocalQuotes(sortQuotes(quotes));
}

function toQuote(row) {
  const followUpUnit = row.follow_up_unit || 'days';
  const followUpAmount = row.follow_up_amount || row.follow_up_days || 1;

  return {
    id: row.id,
    quoteNumber: row.quote_number,
    clientCode: row.client_code || '',
    clientName: row.client_name,
    phone: row.phone || '',
    quoteValue: row.quote_value || '',
    branch: row.branch || '',
    groupCodes: row.group_codes || '',
    rotaxValue: Number(row.rotax_value || 0),
    paymentTerms: row.payment_terms || '',
    quoteDate: row.quote_date,
    seller: row.seller,
    notes: row.notes || '',
    isInterest: row.is_interest === true,
    lossReason: row.loss_reason || undefined,
    history: Array.isArray(row.history) ? row.history : [],
    followUpDays: row.follow_up_days || (followUpUnit === 'days' ? followUpAmount : 1),
    followUpAmount,
    followUpUnit,
    followUpStartedAt: row.follow_up_started_at || row.created_at,
    status: row.status,
    createdAt: row.created_at,
    statusUpdatedAt: row.status_updated_at,
    archivedAt: row.archived_at || '',
    closeDetails: row.close_details || undefined,
  };
}

function toRow(quote) {
  const row = {};

  if ('id' in quote) row.id = quote.id;
  if ('quoteNumber' in quote) row.quote_number = quote.quoteNumber;
  if ('clientCode' in quote) row.client_code = quote.clientCode || null;
  if ('clientName' in quote) row.client_name = quote.clientName;
  if ('phone' in quote) row.phone = quote.phone || null;
  if ('quoteValue' in quote) row.quote_value = quote.quoteValue || null;
  if ('branch' in quote) row.branch = quote.branch || null;
  if ('groupCodes' in quote) row.group_codes = quote.groupCodes || null;
  if ('rotaxValue' in quote) row.rotax_value = Number(quote.rotaxValue || 0);
  if ('paymentTerms' in quote) row.payment_terms = quote.paymentTerms || null;
  if ('quoteDate' in quote) row.quote_date = quote.quoteDate;
  if ('seller' in quote) row.seller = quote.seller;
  if ('notes' in quote) row.notes = quote.notes || null;
  if ('isInterest' in quote) row.is_interest = quote.isInterest === true;
  if ('lossReason' in quote) row.loss_reason = quote.lossReason || null;
  if ('history' in quote) row.history = Array.isArray(quote.history) ? quote.history : [];
  if ('followUpDays' in quote) row.follow_up_days = quote.followUpDays;
  if ('followUpAmount' in quote) row.follow_up_amount = quote.followUpAmount;
  if ('followUpUnit' in quote) row.follow_up_unit = quote.followUpUnit;
  if ('followUpStartedAt' in quote) row.follow_up_started_at = quote.followUpStartedAt;
  if ('status' in quote) row.status = quote.status;
  if ('createdAt' in quote) row.created_at = quote.createdAt;
  if ('statusUpdatedAt' in quote) row.status_updated_at = quote.statusUpdatedAt;
  if ('archivedAt' in quote) row.archived_at = quote.archivedAt || null;
  if ('closeDetails' in quote) row.close_details = quote.closeDetails || null;

  return row;
}

function sortQuotes(quotes) {
  return [...quotes].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
}

export async function loadQuotes() {
  if (!supabase) {
    return { quotes: sortQuotes(loadLocalQuotes()), mode: 'local' };
  }

  const rows = [];
  let offset = 0;
  while (true) {
    const { data, error } = await supabase.from('quotes').select('*')
      .order('created_at', { ascending: false }).order('id', { ascending: false })
      .range(offset, offset + 499);
    if (error) throw error;
    if (!data?.length) break;
    rows.push(...data);
    offset += data.length;
  }
  const remoteQuotes = [...new Map(rows.map(row => [row.id, toQuote(row)])).values()];
  saveLocalQuotes(remoteQuotes);
  return { quotes: remoteQuotes, mode: 'supabase' };
}

// Bounded batches for historical recovery. Existing IDs are reused on retries.
export async function saveQuotesBatch(quotes) {
  if (!quotes.length) return [];
  if (quotes.length > 100) throw new Error('Importe no máximo 100 cotações por lote.');
  let savedQuotes = quotes;
  if (supabase) {
    const { data, error } = await supabase.from('quotes').upsert(quotes.map(toRow), { onConflict: 'id' }).select('*');
    if (error) throw error;
    if (data?.length !== quotes.length) throw new Error('O banco não retornou todos os registros do lote. Recarregue antes de tentar novamente.');
    savedQuotes = data.map(toQuote);
  }
  const savedIds = new Set(savedQuotes.map(quote => quote.id));
  saveLocalQuotes(sortQuotes([...savedQuotes, ...loadLocalQuotes().filter(quote => !savedIds.has(quote.id))]));
  return savedQuotes;
}

export async function createQuote(quote) {
  if (!supabase) {
    const quotes = sortQuotes([quote, ...loadLocalQuotes()]);
    saveLocalQuotes(quotes);
    return quote;
  }

  const { data, error } = await supabase.from('quotes').insert(toRow(quote)).select('*').single();
  if (error) throw error;

  const savedQuote = toQuote(data);
  saveLocalQuotes(sortQuotes([savedQuote, ...loadLocalQuotes().filter((item) => item.id !== savedQuote.id)]));
  return savedQuote;
}

export async function updateQuote(id, changes) {
  return runQuoteWrite(async () => {
    if (!supabase) {
      const quotes = loadLocalQuotes().map((quote) => (quote.id === id ? { ...quote, ...changes } : quote));
      saveLocalQuotes(sortQuotes(quotes));
      return quotes.find((quote) => quote.id === id);
    }

    const { data, error } = await supabase.from('quotes').update(toRow(changes)).eq('id', id).select('*').single();
    if (error) throw error;

    const savedQuote = toQuote(data);
    const quotes = loadLocalQuotes().map((quote) => (quote.id === id ? savedQuote : quote));
    saveLocalQuotes(sortQuotes(quotes));
    return savedQuote;
  });
}

export async function deleteQuote(id) {
  if (!supabase) {
    saveLocalQuotes(loadLocalQuotes().filter((quote) => quote.id !== id));
    return;
  }

  const { error } = await supabase.from('quotes').delete().eq('id', id);
  if (error) throw error;

  saveLocalQuotes(loadLocalQuotes().filter((quote) => quote.id !== id));
}

export function subscribeToQuoteChanges(onChange) {
  if (!supabase) return () => {};

  const channel = supabase
    .channel('public:quotes')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'quotes' }, (payload) => {
      onChange({
        eventType: payload.eventType,
        quote: payload.new?.id ? toQuote(payload.new) : null,
        oldId: payload.old?.id,
      });
    })
    .subscribe();

  return () => {
    supabase.removeChannel(channel);
  };
}
