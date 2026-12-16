import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Download, FileText, MoreHorizontal, RefreshCw, Search, Upload } from 'lucide-react';
import { BillingTagsModal } from './BillingTagsModal';
import { billingTagTextColor, getBillingPrefix, getEntryBillingTags, normalizeBillingText } from '../services/billingWorkflow';
import { exportBillingWorkbook } from '../services/billingExport';

export function BillingWorkspacePanel({ activeSeller, entries, uploads, tags, sellers, isUploading, isRestoring, noteDrafts,
  onChangeNote, onRemoveEntry, onRestoreUpload, onSaveNote, onSelectSeller, onUpload, onUpdateEntry, onCreateTag, helpers }) {
  const { currency, activityDate, displayValue, sortKey, sortValue, numericValue, searchText, ignoreColumn } = helpers;
  const [views, setViews] = useState({});
  const [queries, setQueries] = useState({});
  const [prefixes, setPrefixes] = useState({});
  const [sorts, setSorts] = useState({});
  const [expanded, setExpanded] = useState([]);
  const [menu, setMenu] = useState(null);
  const [editing, setEditing] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const menuRef = useRef(null);
  const tableRef = useRef(null);
  const topRef = useRef(null);
  const wrapRef = useRef(null);
  const [scrollWidth, setScrollWidth] = useState(0);
  const [tableViewportWidth, setTableViewportWidth] = useState(400);
  const pending = views[activeSeller] === 'pending';
  const query = queries[activeSeller] || '';
  const prefix = prefixes[activeSeller] || '';
  const sort = sorts[activeSeller] || { key: '', direction: 'asc' };
  const sellerEntries = useMemo(() => entries.filter(entry => entry.seller === activeSeller), [entries, activeSeller]);
  const columnNames = useMemo(() => [...new Set(sellerEntries.flatMap(entry => Object.keys(entry.rowData || {})))].filter(label => !ignoreColumn(label)), [sellerEntries, ignoreColumn]);
  const prefixOptions = [...new Set(sellerEntries.map(getBillingPrefix))].filter(Boolean).sort((a, b) => a.localeCompare(b, 'pt-BR', { numeric: true }));
  const effectivePrefix = prefixOptions.includes(prefix) ? prefix : '';
  const scoped = sellerEntries.filter(entry => Boolean(entry.isPending) === pending);
  const visible = scoped.filter(entry => (!effectivePrefix || getBillingPrefix(entry) === effectivePrefix) &&
    (!query || normalizeBillingText(searchText(entry) + ' ' + getEntryBillingTags(entry, tags).map(tag => tag.name).join(' ')).includes(normalizeBillingText(query))));
  if (sort.key) visible.sort((a, b) => {
    const first = sortValue(a, sort.key); const second = sortValue(b, sort.key);
    const result = sort.key === 'name' ? String(first).localeCompare(String(second), 'pt-BR') : Number(first || 0) - Number(second || 0);
    return (sort.direction === 'desc' ? -result : result) || (a.orderIndex || 0) - (b.orderIndex || 0);
  });
  const upload = uploads.find(item => item.seller === activeSeller);
  useEffect(() => { setMenu(null); setError(''); }, [activeSeller, pending]);
  useEffect(() => {
    if (!menu) return undefined;
    const close = event => { if (!menuRef.current?.contains(event.target)) setMenu(null); };
    const key = event => { if (event.key === 'Escape') setMenu(null); };
    document.addEventListener('pointerdown', close); document.addEventListener('keydown', key);
    window.addEventListener('resize', close);
    return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', key); window.removeEventListener('resize', close); };
  }, [menu]);
  useEffect(() => {
    const update = () => { setScrollWidth(tableRef.current?.scrollWidth || 0); setTableViewportWidth(wrapRef.current?.clientWidth || 400); };
    update(); const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(update) : null;
    if (tableRef.current) observer?.observe(tableRef.current);
    if (wrapRef.current) observer?.observe(wrapRef.current);
    window.addEventListener('resize', update);
    return () => { observer?.disconnect(); window.removeEventListener('resize', update); };
  }, [columnNames.length, visible.length]);
  function changeSort(key) {
    setSorts(current => ({ ...current, [activeSeller]: { key, direction: sort.key === key && sort.direction === 'asc' ? 'desc' : 'asc' } }));
  }
  function toggle(entry) { setExpanded(current => current.includes(entry.id) ? current.filter(id => id !== entry.id) : [...current, entry.id]); }
  async function action(callback) {
    setMenu(null); setBusy(true); setError('');
    try { await callback(); } catch (err) { setError(err.message); } finally { setBusy(false); }
  }
  async function exportFile() {
    await action(async () => {
      const data = sellerEntries.map(entry => ({ ...entry, notes: noteDrafts[entry.id] ?? entry.notes }));
      const blob = await exportBillingWorkbook(activeSeller, data, tags);
      const url = URL.createObjectURL(blob); const link = document.createElement('a');
      link.href = url; link.download = `cobrancas-${activeSeller.toLowerCase()}-${new Date().toISOString().slice(0, 10)}.xlsx`; link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 60000);
    });
  }
  return <section className="billing-panel">
    <div className="panel-toolbar">
      <div className="section-title"><FileText size={20} /><h2>Cobrança</h2></div>
      <div className="panel-actions">
        <label className="secondary-button compact file-button"><Upload size={16} />{isUploading ? 'Importando…' : `Upload ${activeSeller}`}
          <input type="file" hidden accept=".xlsx" disabled={isUploading || busy || isRestoring} onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; if (file) onUpload(file, activeSeller); }} /></label>
        <button type="button" className="secondary-button compact" disabled={busy || isUploading || isRestoring} onClick={exportFile} title="Exporta todos os títulos do vendedor: Cobranças e Pendências, sem limitar aos filtros"><Download size={16} />Exportar XLSX · {activeSeller}</button>
        <button type="button" className="danger-button compact" disabled={isUploading || isRestoring || busy || !upload?.canRestore} onClick={() => onRestoreUpload(activeSeller)}><RefreshCw size={16} />{isRestoring ? 'Restaurando…' : 'Excluir último upload'}</button>
        {upload && <span className="billing-last-upload">Último upload: {activityDate(upload.uploadedAt)} por {upload.userName || upload.userEmail}</span>}
      </div>
    </div>
    <div className="tabs billing-tabs" role="tablist" aria-label="Vendedores cobrança">{sellers.map(seller => {
      const current = entries.filter(entry => entry.seller === seller && !entry.isPending);
      return <button type="button" role="tab" aria-selected={activeSeller === seller} className={activeSeller === seller ? 'tab active' : 'tab'} key={seller} onClick={() => onSelectSeller(seller)}>
        {seller}<span>{currency(current.reduce((sum, entry) => sum + numericValue(entry), 0))}</span><strong>{current.length}</strong>
      </button>;
    })}</div>
    <div className="tabs billing-subtabs" role="tablist" aria-label={`Listas de ${activeSeller}`}>
      <button type="button" role="tab" aria-selected={!pending} className={!pending ? 'tab active' : 'tab'} onClick={() => setViews(current => ({ ...current, [activeSeller]: 'main' }))}>Cobranças <strong>{sellerEntries.filter(entry => !entry.isPending).length}</strong></button>
      <button type="button" role="tab" aria-selected={pending} className={pending ? 'tab active' : 'tab'} onClick={() => setViews(current => ({ ...current, [activeSeller]: 'pending' }))}>Pendências <strong>{sellerEntries.filter(entry => entry.isPending).length}</strong></button>
    </div>
    <div className="billing-table-tools">
      <label className="search-box billing-search-box"><Search size={18} /><input value={query} onChange={event => setQueries(current => ({ ...current, [activeSeller]: event.target.value }))} placeholder="Buscar por nome, Nº pedido ou título número" /></label>
      <label>Título prefixo<select value={effectivePrefix} onChange={event => setPrefixes(current => ({ ...current, [activeSeller]: event.target.value }))}><option value="">Todos os prefixos</option>{prefixOptions.map(value => <option key={value} value={value}>{value}</option>)}</select></label>
      <span>{visible.length} título(s) · {currency(visible.filter(entry => !entry.pendingFinalized).reduce((sum, entry) => sum + numericValue(entry), 0))} em acompanhamento</span>
    </div>
    {pending && <p className="billing-pending-hint">FINALIZADA significa que o título não veio no último upload. Ele permanece aqui para consulta; isso não confirma pagamento.</p>}
    {error && <p role="alert">{error}</p>}
    <div className="table-top-scroll" ref={topRef} onScroll={event => { if (wrapRef.current) wrapRef.current.scrollLeft = event.currentTarget.scrollLeft; }} aria-label="Mover tabela lateralmente"><div style={{ width: scrollWidth }} /></div>
    <div className="table-wrap billing-table-wrap" ref={wrapRef} onScroll={event => { if (topRef.current) topRef.current.scrollLeft = event.currentTarget.scrollLeft; setMenu(null); }}>
      <table className="quote-table billing-table" ref={tableRef}>
        <thead><tr>{columnNames.map(column => <th key={column}>{sortKey(column) ? <button type="button" className="sortable-header-button" onClick={() => changeSort(sortKey(column))}>{column} {sort.key === sortKey(column) ? sort.direction === 'asc' ? '↑' : '↓' : ''}</button> : column}</th>)}<th>Observação / Tags</th><th>Ações</th></tr></thead>
        <tbody>{visible.map(entry => <React.Fragment key={entry.id}>
          <tr className="quote-row billing-clickable-row" tabIndex={0} aria-expanded={expanded.includes(entry.id)} aria-label={`Expandir observação da cobrança ${entry.rowKey}`} onClick={() => toggle(entry)} onKeyDown={event => { if (event.target === event.currentTarget && ['Enter', ' '].includes(event.key)) { event.preventDefault(); toggle(entry); } }}>
            {columnNames.map(column => <td key={column}>{displayValue(column, entry.rowData?.[column])}</td>)}
            <td className="billing-note-cell" onClick={event => event.stopPropagation()}><div>{getEntryBillingTags(entry, tags).map(tag => <span className="billing-tag" key={tag.id} style={{ backgroundColor: tag.color, color: billingTagTextColor(tag.color) }}>{tag.name}</span>)}</div><textarea className="billing-note-input" aria-label={`Observação ${entry.rowKey}`} value={noteDrafts[entry.id] ?? entry.notes ?? ''} onBlur={() => onSaveNote(entry)} onChange={event => onChangeNote(entry.id, event.target.value)} placeholder="Observação" rows={2} /></td>
            <td onClick={event => event.stopPropagation()}><button type="button" className="icon-button billing-row-actions" aria-label={`Ações da cobrança ${entry.rowKey}`} aria-haspopup="menu" aria-expanded={menu?.entry.id === entry.id} disabled={busy || isUploading || isRestoring} onClick={event => {
              if (menu?.entry.id === entry.id) { setMenu(null); return; }
              const rect = event.currentTarget.getBoundingClientRect();
              setMenu({ entry, left: Math.max(8, Math.min(rect.right - 220, window.innerWidth - 228)), top: Math.max(8, Math.min(rect.bottom + 4, window.innerHeight - 170)) });
            }}><MoreHorizontal size={20} /></button></td>
          </tr>
          {expanded.includes(entry.id) && <tr className="billing-observation-row"><td colSpan={columnNames.length + 2}><div className="billing-expanded-note" style={{ width: Math.max(120, Math.min(900, tableViewportWidth - 40)) }}><strong>Observação completa</strong><p>{(noteDrafts[entry.id] ?? entry.notes) || 'Sem observações.'}</p></div></td></tr>}
        </React.Fragment>)}</tbody>
      </table>
    </div>
    {!visible.length && <div className="empty-state"><FileText size={28} /><p>{scoped.length ? 'Nenhuma cobrança encontrada para os filtros atuais.' : `Nenhuma ${pending ? 'pendência' : 'cobrança'} para ${activeSeller}.`}</p></div>}
    {menu && <div className="billing-entry-menu" role="menu" ref={menuRef} style={{ top: menu.top, left: menu.left }}>
      <button type="button" role="menuitem" onClick={() => { setEditing(menu.entry); setMenu(null); }}>Editar</button>
      <button type="button" role="menuitem" disabled={menu.entry.pendingFinalized} onClick={() => action(() => onUpdateEntry(menu.entry, { isPending: !menu.entry.isPending }))}>{menu.entry.isPending ? 'Voltar para cobranças' : 'Mover para Pendências'}</button>
      <button type="button" role="menuitem" className="billing-delete-action" onClick={() => { const entry = menu.entry; if (window.confirm('Excluir esta cobrança? Esta ação não pode ser desfeita.')) action(() => onRemoveEntry(entry)); }}>Excluir</button>
    </div>}
    {editing && <BillingTagsModal entry={editing} tags={tags} onCreate={onCreateTag} onSave={onUpdateEntry} onClose={() => setEditing(null)} />}
  </section>;
}
