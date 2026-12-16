import { useState } from 'react';
import { billingTagTextColor } from '../services/billingWorkflow';

export function BillingTagsModal({ entry, tags, onCreate, onSave, onClose }) {
  const [selected, setSelected] = useState(entry.tagIds || []);
  const [name, setName] = useState('');
  const [color, setColor] = useState('#2563eb');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function create() {
    setBusy(true); setError('');
    try { const tag = await onCreate(name, color); setSelected(current => [...new Set([...current, tag.id])]); setName(''); }
    catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }
  async function save(event) {
    event.preventDefault(); setBusy(true); setError('');
    try { await onSave(entry, { tagIds: selected }); onClose(); }
    catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }
  return <div className="modal-backdrop">
    <form className="close-modal billing-tags-modal" role="dialog" aria-modal="true" aria-labelledby="billing-tags-title" onSubmit={save}>
      <h2 id="billing-tags-title">Editar tags da cobrança</h2>
      <p>Selecione tags existentes ou crie uma nova. As tags ficam disponíveis para todos os vendedores.</p>
      <fieldset disabled={busy}>
        <legend>Tags existentes</legend>
        <div className="billing-tags-choices">{tags.map(tag => <label key={tag.id}>
          <input type="checkbox" checked={selected.includes(tag.id)} onChange={event => setSelected(current => event.target.checked ? [...current, tag.id] : current.filter(id => id !== tag.id))} />
          <span className="billing-tag" style={{ backgroundColor: tag.color, color: billingTagTextColor(tag.color) }}>{tag.name}</span>
        </label>)}</div>
        {!tags.length && <p>Nenhuma tag criada ainda.</p>}
      </fieldset>
      <fieldset disabled={busy}>
        <legend>Nova tag</legend>
        <label>Nome da tag<input value={name} maxLength={50} onChange={event => setName(event.target.value)} placeholder="Ex.: Aguardando retorno" /></label>
        <label>Cor da tag<input type="color" value={color} onChange={event => setColor(event.target.value)} /><code>{color.toUpperCase()}</code></label>
        <span className="billing-tag" style={{ backgroundColor: color, color: billingTagTextColor(color) }}>{name.trim() || 'Prévia da tag'}</span>
        <button className="secondary-button" type="button" disabled={!name.trim()} onClick={create}>Criar tag</button>
      </fieldset>
      {entry.pendingFinalized && <p>FINALIZADA é automática: o título não veio no último upload. Não indica confirmação de pagamento.</p>}
      {error && <p role="alert">{error}</p>}
      <div className="modal-actions">
        <button className="secondary-button" type="button" onClick={onClose} disabled={busy}>Cancelar</button>
        <button className="primary-button" disabled={busy}>{busy ? 'Salvando…' : 'Salvar tags'}</button>
      </div>
    </form>
  </div>;
}
