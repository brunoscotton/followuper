import { supabase } from './supabaseClient';
import { parseIdLabel } from './idLabelParser';

const STORAGE_KEY = 'followuper.idRecords.v1';

function loadLocalRecords() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
  } catch {
    return [];
  }
}

function saveLocalRecords(records) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(sortIdRecords(records)));
}

export function cacheIdRecords(records) {
  saveLocalRecords(records);
}

export function sortIdRecords(records) {
  return [...records].sort((a, b) => {
    const dateOrder = String(b.creationDate || '').localeCompare(String(a.creationDate || ''));
    return dateOrder || String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
  });
}

function toIdRecord(row) {
  return {
    id: row.id,
    partNumber: row.part_number || '',
    idCode: row.id_code || '',
    creationDate: row.creation_date,
    quoteNumber: row.quote_number || '',
    orderNumber: row.order_number || '',
    createdAt: row.created_at,
  };
}

function toRow(record) {
  return {
    id: record.id,
    part_number: record.partNumber,
    id_code: record.idCode,
    creation_date: record.creationDate,
    quote_number: record.quoteNumber || null,
    order_number: record.orderNumber || null,
  };
}

export async function loadIdRecords() {
  if (!supabase) return { records: sortIdRecords(loadLocalRecords()), mode: 'local' };

  const { data, error } = await supabase.from('id_records').select('*').order('creation_date', { ascending: false });
  if (error) throw error;
  const records = sortIdRecords(data.map(toIdRecord));
  saveLocalRecords(records);
  return { records, mode: 'supabase' };
}

export async function createIdRecord(record) {
  if (!supabase) {
    const records = sortIdRecords([...loadLocalRecords(), record]);
    saveLocalRecords(records);
    return record;
  }

  const { data, error } = await supabase.from('id_records').insert(toRow(record)).select('*').single();
  if (error) throw error;
  const savedRecord = toIdRecord(data);
  saveLocalRecords([...loadLocalRecords().filter((item) => item.id !== savedRecord.id), savedRecord]);
  return savedRecord;
}

export async function updateIdRecord(id, record) {
  const updatedRecord = { ...record, id };
  if (!supabase) {
    const records = sortIdRecords(loadLocalRecords().map((item) => (item.id === id ? { ...item, ...updatedRecord } : item)));
    saveLocalRecords(records);
    return records.find((item) => item.id === id);
  }

  const { data, error } = await supabase.from('id_records').update(toRow(updatedRecord)).eq('id', id).select('*').single();
  if (error) throw error;
  const savedRecord = toIdRecord(data);
  saveLocalRecords([...loadLocalRecords().filter((item) => item.id !== id), savedRecord]);
  return savedRecord;
}

export async function deleteIdRecord(id) {
  if (!supabase) {
    saveLocalRecords(loadLocalRecords().filter((item) => item.id !== id));
    return;
  }

  const { error } = await supabase.from('id_records').delete().eq('id', id);
  if (error) throw error;
  saveLocalRecords(loadLocalRecords().filter((item) => item.id !== id));
}

export function subscribeToIdRecordChanges(onChange) {
  if (!supabase) return () => {};
  const channel = supabase
    .channel('public:id_records')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'id_records' }, (payload) => {
      onChange({
        eventType: payload.eventType,
        record: payload.new?.id ? toIdRecord(payload.new) : null,
        oldId: payload.old?.id,
      });
    })
    .subscribe();
  return () => supabase.removeChannel(channel);
}
