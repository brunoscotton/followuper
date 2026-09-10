import { supabase } from './supabaseClient';

const STORAGE_KEY = 'followuper.regularizationEntries.v1';
const CORRUPTED_ACCUMULATED_VALUE_THRESHOLD = 100000000;
const DECIMAL_SHIFT_REPAIR_MIN_VALUE = 1000;
const DECIMAL_SHIFT_REPAIR_FACTORS = [10, 100];
const DECIMAL_SHIFT_TOLERANCE = 0.01;

function loadLocalEntries() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
  } catch {
    return [];
  }
}

function saveLocalEntries(entries) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(sortRegularizationEntries(entries)));
}

function isMissingTableError(error) {
  const message = String(error?.message || '').toLowerCase();
  return error?.code === '42P01' || error?.code === 'PGRST205' || message.includes('does not exist');
}

export function sortRegularizationEntries(entries) {
  return [...entries].sort((a, b) => (a.clientName || '').localeCompare(b.clientName || '', 'pt-BR'));
}

export function cacheRegularizationEntries(entries) {
  saveLocalEntries(entries);
}

function toRegularizationEntry(row) {
  return {
    id: row.id,
    rowKey: row.row_key || '',
    clientCode: row.client_code || '',
    storeCode: row.store_code || '',
    clientName: row.client_name || '',
    accumulatedValue: Number(row.accumulated_value || 0),
    phone: row.phone || '',
    mobile: row.mobile || '',
    invoiceEmail: row.invoice_email || '',
    contractEmail: row.contract_email || '',
    commercialEmail: row.commercial_email || '',
    seller: row.seller || '',
    status: row.status || 'priority_not_sent',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function toRow(entry) {
  const row = {};
  if ('id' in entry) row.id = entry.id;
  if ('rowKey' in entry) row.row_key = entry.rowKey || '';
  if ('clientCode' in entry) row.client_code = entry.clientCode || '';
  if ('storeCode' in entry) row.store_code = entry.storeCode || '';
  if ('clientName' in entry) row.client_name = entry.clientName || '';
  if ('accumulatedValue' in entry) row.accumulated_value = Number(entry.accumulatedValue || 0);
  if ('phone' in entry) row.phone = entry.phone || '';
  if ('mobile' in entry) row.mobile = entry.mobile || '';
  if ('invoiceEmail' in entry) row.invoice_email = entry.invoiceEmail || '';
  if ('contractEmail' in entry) row.contract_email = entry.contractEmail || '';
  if ('commercialEmail' in entry) row.commercial_email = entry.commercialEmail || '';
  if ('seller' in entry) row.seller = entry.seller || '';
  if ('status' in entry) row.status = entry.status || 'priority_not_sent';
  if ('createdAt' in entry) row.created_at = entry.createdAt;
  if ('updatedAt' in entry) row.updated_at = entry.updatedAt;
  return row;
}

function shouldRepairAccumulatedValue(existingEntry, uploadEntry) {
  const existingValue = Number(existingEntry?.accumulatedValue || 0);
  const uploadValue = Number(uploadEntry?.accumulatedValue || 0);
  const isLegacyCorruptedValue = existingValue >= CORRUPTED_ACCUMULATED_VALUE_THRESHOLD;
  const isDecimalShiftedValue =
    existingValue >= DECIMAL_SHIFT_REPAIR_MIN_VALUE &&
    uploadValue > 0 &&
    DECIMAL_SHIFT_REPAIR_FACTORS.some(
      (factor) => Math.abs(existingValue - uploadValue * factor) <= DECIMAL_SHIFT_TOLERANCE,
    );

  return (
    Number.isFinite(existingValue) &&
    Number.isFinite(uploadValue) &&
    (isLegacyCorruptedValue || isDecimalShiftedValue) &&
    uploadValue >= 0 &&
    uploadValue < CORRUPTED_ACCUMULATED_VALUE_THRESHOLD
  );
}

function getRegularizationUpsertChanges(existingEntry, uploadEntry, now) {
  const nextStatus = existingEntry.status === 'signed' ? 'priority_not_sent' : existingEntry.status;
  const nextEntry = {
    ...existingEntry,
    accumulatedValue: uploadEntry.accumulatedValue,
    clientCode: uploadEntry.clientCode,
    clientName: uploadEntry.clientName,
    commercialEmail: uploadEntry.commercialEmail,
    contractEmail: uploadEntry.contractEmail,
    invoiceEmail: uploadEntry.invoiceEmail,
    mobile: uploadEntry.mobile,
    phone: uploadEntry.phone,
    seller: uploadEntry.seller,
    status: nextStatus,
    storeCode: uploadEntry.storeCode,
  };
  const changed = [
    'accumulatedValue',
    'clientCode',
    'clientName',
    'commercialEmail',
    'contractEmail',
    'invoiceEmail',
    'mobile',
    'phone',
    'seller',
    'status',
    'storeCode',
  ].some((key) => existingEntry[key] !== nextEntry[key]);

  return changed ? { ...nextEntry, updatedAt: now } : existingEntry;
}

function mergeLocalRegularizationEntries(existingEntries, uploadRows, now, options = {}) {
  const finalizeMissingSellers = new Set(options.finalizeMissingSellers || []);
  const existingByKey = new Map(existingEntries.map((entry) => [entry.rowKey, entry]));
  const uploadByKey = new Map(uploadRows.map((entry) => [entry.rowKey, entry]));
  const newEntries = uploadRows
    .filter((entry) => !existingByKey.has(entry.rowKey))
    .map((entry) => ({ ...entry, createdAt: now, updatedAt: now }));
  const mergedExistingEntries = existingEntries.map((entry) => {
    const uploadEntry = uploadByKey.get(entry.rowKey);
    if (uploadEntry) return getRegularizationUpsertChanges(entry, uploadEntry, now);
    if (finalizeMissingSellers.has(entry.seller) && entry.status !== 'signed') {
      return { ...entry, status: 'signed', updatedAt: now };
    }
    return entry;
  });
  const changedExistingCount = mergedExistingEntries.filter((entry, index) => entry !== existingEntries[index]).length;
  const finalizedMissingCount = mergedExistingEntries.filter(
    (entry, index) => entry !== existingEntries[index] && entry.status === 'signed' && existingEntries[index]?.status !== 'signed',
  ).length;
  const entries = sortRegularizationEntries([...mergedExistingEntries, ...newEntries]);
  saveLocalEntries(entries);

  return {
    entries,
    finalizedMissingCount,
    insertedCount: newEntries.length,
    repairedCount: 0,
    skippedCount: uploadRows.length - newEntries.length,
    updatedCount: changedExistingCount - finalizedMissingCount,
  };
}

export async function loadRegularizationEntries() {
  if (!supabase) {
    return { entries: sortRegularizationEntries(loadLocalEntries()), mode: 'local' };
  }

  const { data, error } = await supabase
    .from('regularization_entries')
    .select('*')
    .order('client_name', { ascending: true });

  if (error) {
    if (isMissingTableError(error)) {
      return { entries: sortRegularizationEntries(loadLocalEntries()), mode: 'local' };
    }
    throw error;
  }

  const entries = sortRegularizationEntries((data || []).map(toRegularizationEntry));
  saveLocalEntries(entries);
  return { entries, mode: 'supabase' };
}

export async function mergeRegularizationEntries(uploadRows, options = {}) {
  const now = new Date().toISOString();
  const finalizeMissingSellers = new Set(options.finalizeMissingSellers || []);

  if (!supabase) {
    return mergeLocalRegularizationEntries(loadLocalEntries(), uploadRows, now, options);
  }

  const { data: existingData, error: existingError } = await supabase.from('regularization_entries').select('*');
  if (existingError) {
    if (!isMissingTableError(existingError)) throw existingError;
    return mergeLocalRegularizationEntries(loadLocalEntries(), uploadRows, now, options);
  }

  const existingEntries = (existingData || []).map(toRegularizationEntry);
  const existingByKey = new Map(existingEntries.map((entry) => [entry.rowKey, entry]));
  const uploadByKey = new Map(uploadRows.map((entry) => [entry.rowKey, entry]));
  const newEntries = uploadRows
    .filter((entry) => !existingByKey.has(entry.rowKey))
    .map((entry) => ({ ...entry, createdAt: now, updatedAt: now }));
  const updateRows = uploadRows
    .filter((entry) => existingByKey.has(entry.rowKey))
    .map((entry) => getRegularizationUpsertChanges(existingByKey.get(entry.rowKey), entry, now))
    .filter((entry) => entry !== existingByKey.get(entry.rowKey));
  const finalizeRows = existingEntries.filter(
    (entry) => finalizeMissingSellers.has(entry.seller) && entry.status !== 'signed' && !uploadByKey.has(entry.rowKey),
  );

  if (newEntries.length === 0 && updateRows.length === 0 && finalizeRows.length === 0) {
    const entries = sortRegularizationEntries(existingEntries);
    saveLocalEntries(entries);
    return { entries, finalizedMissingCount: 0, insertedCount: 0, repairedCount: 0, skippedCount: uploadRows.length, updatedCount: 0 };
  }

  const updatedEntries = [];
  for (const row of updateRows) {
    const { data, error } = await supabase
      .from('regularization_entries')
      .update(toRow(row))
      .eq('id', row.id)
      .select('*')
      .single();
    if (error) throw error;
    updatedEntries.push(toRegularizationEntry(data));
  }

  const finalizedEntries = [];
  for (const row of finalizeRows) {
    const { data, error } = await supabase
      .from('regularization_entries')
      .update(toRow({ status: 'signed', updatedAt: now }))
      .eq('id', row.id)
      .select('*')
      .single();
    if (error) throw error;
    finalizedEntries.push(toRegularizationEntry(data));
  }

  let savedEntries = [];
  if (newEntries.length > 0) {
    const { data, error } = await supabase
      .from('regularization_entries')
      .insert(newEntries.map(toRow))
      .select('*');
    if (error) throw error;
    savedEntries = (data || []).map(toRegularizationEntry);
  }

  const changedById = new Map([...updatedEntries, ...finalizedEntries].map((entry) => [entry.id, entry]));
  const entries = sortRegularizationEntries([
    ...existingEntries.map((entry) => changedById.get(entry.id) || entry),
    ...savedEntries,
  ]);
  saveLocalEntries(entries);
  return {
    entries,
    finalizedMissingCount: finalizedEntries.length,
    insertedCount: savedEntries.length,
    repairedCount: 0,
    skippedCount: uploadRows.length - savedEntries.length,
    updatedCount: updatedEntries.length,
  };
}

export async function updateRegularizationEntry(id, changes) {
  const nextChanges = { ...changes, updatedAt: new Date().toISOString() };

  if (!supabase) {
    const entries = loadLocalEntries().map((entry) => (entry.id === id ? { ...entry, ...nextChanges } : entry));
    saveLocalEntries(entries);
    return entries.find((entry) => entry.id === id);
  }

  const { data, error } = await supabase
    .from('regularization_entries')
    .update(toRow(nextChanges))
    .eq('id', id)
    .select('*')
    .single();
  if (error) throw error;

  const savedEntry = toRegularizationEntry(data);
  saveLocalEntries(sortRegularizationEntries(loadLocalEntries().map((entry) => (entry.id === id ? savedEntry : entry))));
  return savedEntry;
}

export async function deleteRegularizationEntry(id) {
  if (!supabase) {
    saveLocalEntries(loadLocalEntries().filter((entry) => entry.id !== id));
    return;
  }

  const { error } = await supabase.from('regularization_entries').delete().eq('id', id);
  if (error) throw error;

  saveLocalEntries(loadLocalEntries().filter((entry) => entry.id !== id));
}

export function subscribeToRegularizationChanges(onChange) {
  if (!supabase) return () => {};

  const channel = supabase
    .channel('public:regularization_entries')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'regularization_entries' }, (payload) => {
      onChange({
        eventType: payload.eventType,
        entry: payload.new?.id ? toRegularizationEntry(payload.new) : null,
        oldId: payload.old?.id,
      });
    })
    .subscribe();

  return () => {
    supabase.removeChannel(channel);
  };
}
