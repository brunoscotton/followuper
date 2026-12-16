export const FINALIZED_BILLING_TAG = { id: '__finalized', name: 'FINALIZADA', color: '#166534' };
export const normalizeBillingText = value => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();

export function validateBillingTag(name, color) {
  const cleanName = String(name || '').trim().replace(/\s+/g, ' ');
  if (!cleanName || cleanName.length > 50) throw new Error('Informe um nome de tag com até 50 caracteres.');
  if (normalizeBillingText(cleanName) === 'finalizada') throw new Error('FINALIZADA é uma tag automática do sistema.');
  if (!/^#[0-9a-f]{6}$/i.test(color || '')) throw new Error('Escolha uma cor válida para a tag.');
  return { name: cleanName, color: color.toLowerCase() };
}

export function getBillingPrefix(entry) {
  return String(Object.entries(entry.rowData || {}).find(([key]) => {
    const label = normalizeBillingText(key);
    return label.includes('titulo') && label.includes('prefixo');
  })?.[1] ?? '').trim();
}

function billingTitleIdentity(entry) {
  const values = (fragments) => Object.entries(entry.rowData || {}).find(([key]) => fragments.every(f => normalizeBillingText(key).includes(f)))?.[1];
  const client = values(['cliente']);
  const number = values(['titulo', 'numero']);
  if (client == null || number == null || String(number).trim() === '') return '';
  return JSON.stringify([client, values(['titulo', 'prefixo']), number, values(['titulo', 'parcela'])].map(normalizeBillingText));
}

export function getEntryBillingTags(entry, tags) {
  const selected = new Set(entry.tagIds || []);
  return [...tags.filter(tag => selected.has(tag.id)), ...(entry.isPending && entry.pendingFinalized ? [FINALIZED_BILLING_TAG] : [])];
}

export function billingTagTextColor(color) {
  const value = color.replace('#', '');
  const [r, g, b] = [0, 2, 4].map(i => parseInt(value.slice(i, i + 2), 16));
  const luminance = [r, g, b].map(c => c / 255).map(c => c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4);
  return luminance[0] * .2126 + luminance[1] * .7152 + luminance[2] * .0722 > .179 ? '#000000' : '#ffffff';
}

// Called locally and used to prepare cloud uploads; the SQL RPC rechecks persisted
// workflow state under a seller lock, so a stale browser cannot undo Pendências.
export function mergeBillingRows(seller, rows, existingRows, { retainMissingPending = true } = {}) {
  const now = new Date().toISOString();
  const byKey = new Map(existingRows.map(entry => [entry.rowKey, entry]));
  const byTitle = new Map();
  for (const entry of existingRows) {
    const key = billingTitleIdentity(entry);
    if (key) byTitle.set(key, byTitle.has(key) ? null : entry);
  }
  const used = new Set();
  const merged = rows.map((row, index) => {
    let existing = byKey.get(row.rowKey);
    if (existing && used.has(existing.id)) existing = undefined;
    if (!existing && row.legacyRowKey) {
      const legacy = byKey.get(row.legacyRowKey);
      if (legacy && !used.has(legacy.id)) existing = legacy;
    }
    if (!existing) {
      const sameTitle = byTitle.get(billingTitleIdentity(row));
      if (sameTitle && !used.has(sameTitle.id)) existing = sameTitle;
    }
    if (existing) used.add(existing.id);
    return {
      id: existing?.id || `${seller}-${row.rowKey}`, seller, rowKey: row.rowKey,
      rowData: row.rowData, notes: existing?.notes || '', orderIndex: index,
      isPending: existing?.isPending === true, pendingFinalized: false,
      tagIds: [...(existing?.tagIds || [])], createdAt: existing?.createdAt || now, updatedAt: now,
    };
  });
  if (retainMissingPending) {
    for (const existing of existingRows) {
      if (existing.isPending && !used.has(existing.id)) {
        merged.push({ ...existing, pendingFinalized: true, orderIndex: merged.length, updatedAt: now });
      }
    }
  }
  return merged;
}
