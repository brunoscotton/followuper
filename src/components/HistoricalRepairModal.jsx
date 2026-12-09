import { useRef, useState } from 'react';
import { loadQuotes, updateQuote } from '../services/quotesRepository';
import { loadTrackingEntries, deleteUntouchedHistoricalTracking } from '../services/trackingRepository';
import { buildHistoricalRepairPlan } from '../services/historicalRepair';

export function HistoricalRepairModal({ rows, onClose, onComplete }) {
  const [day, setDay] = useState('');
  const [plan, setPlan] = useState(null);
  const [busy, setBusy] = useState(false);
  const [backedUp, setBackedUp] = useState(false);
  const [message, setMessage] = useState('');
  const running = useRef(false);
  async function analyze() {
    if (running.current) return;
    setBusy(true);
    setBackedUp(false);
    setPlan(null);
    try {
      const [{ quotes }, { entries }] = await Promise.all([loadQuotes(), loadTrackingEntries()]);
      setPlan(buildHistoricalRepairPlan(rows, quotes, entries, day));
      setMessage('Análise concluída. Confira os totais e salve a cópia antes de aplicar.');
    } catch (error) { setMessage(error.message); }
    finally { setBusy(false); }
  }
  function backup() {
    const url = URL.createObjectURL(new Blob([JSON.stringify({ version: 1, createdAt: new Date().toISOString(), ...plan }, null, 2)], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `followuper-backup-correcao-${day}.json`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 60000);
    setBackedUp(true);
  }
  async function repair() {
    if (running.current || !plan || !backedUp) return;
    running.current = true;
    setBusy(true);
    let classified = 0;
    let removed = 0;
    let protectedCount = plan.protected.length;
    try {
      const [{ quotes }, { entries }] = await Promise.all([loadQuotes(), loadTrackingEntries()]);
      const fresh = buildHistoricalRepairPlan(rows, quotes, entries, day);
      if (JSON.stringify(fresh) !== JSON.stringify(plan)) {
        setPlan(fresh);
        setBackedUp(false);
        throw new Error('Os dados mudaram após a análise. Confira a nova prévia e baixe outra cópia. Nada foi alterado.');
      }
      for (let offset = 0; offset < fresh.quotes.length; offset += 4) {
        const results = await Promise.allSettled(fresh.quotes.slice(offset, offset + 4).map(async quote => {
        if (!quote.closeDetails?.historicalImport) {
          await updateQuote(quote.id, {
            closeDetails: { ...quote.closeDetails, historicalImport: true },
            history: [...(quote.history || []), {
              id: crypto.randomUUID(), type: 'historical-import', createdAt: new Date().toISOString(),
              label: 'Importação antiga corrigida: pedido somente para consulta', details: { importDay: day },
            }],
          });
        }
        classified++;
        setMessage(`Pedidos corrigidos: ${classified}/${fresh.quotes.length}. Rastreios removidos: ${removed}.`);
        }));
        const failed = results.find(result => result.status === 'rejected');
        if (failed) throw failed.reason;
      }
      for (let offset = 0; offset < fresh.removable.length; offset += 4) {
        const results = await Promise.allSettled(fresh.removable.slice(offset, offset + 4).map(async entry => {
        if (await deleteUntouchedHistoricalTracking(entry)) removed++;
        else protectedCount++;
        setMessage(`Pedidos corrigidos: ${classified}. Rastreios removidos: ${removed}/${fresh.removable.length}.`);
        }));
        const failed = results.find(result => result.status === 'rejected');
        if (failed) throw failed.reason;
      }
      const [quoteResult, trackingResult] = await Promise.all([loadQuotes(), loadTrackingEntries()]);
      const remaining = buildHistoricalRepairPlan(rows, quoteResult.quotes, trackingResult.entries, day);
      if (remaining.removable.length) throw new Error(`Ainda restam ${remaining.removable.length} rastreios candidatos. Reanalise antes de continuar.`);
      onComplete({ quotes: quoteResult.quotes, entries: trackingResult.entries,
        message: `Correção concluída: ${classified} pedidos somente para consulta, ${removed} rastreios vazios removidos e ${protectedCount} rastreios preservados.` });
    } catch (error) {
      setMessage(`${error.message} Pedidos confirmados: ${classified}; exclusões confirmadas: ${removed}.`);
      setBackedUp(false);
    } finally { running.current = false; setBusy(false); }
  }
  return <div className="modal-backdrop">
    <section className="close-modal" role="dialog" aria-modal="true" aria-labelledby="historical-repair-title">
      <h2 id="historical-repair-title">Corrigir importação histórica existente</h2>
      <p>Somente pedidos deste arquivo, emitidos antes do mês do upload, criados e fechados automaticamente nesse mesmo upload. Vendas manuais e pedidos do mês são preservados.</p>
      <label>Data do upload incorreto<input type="date" value={day} disabled={busy} onChange={event => { setDay(event.target.value); setPlan(null); setBackedUp(false); }} /></label>
      <button className="secondary-button" disabled={busy || !day} onClick={analyze}>Analisar registros existentes</button>
      {plan && <>
        <p>Pedidos para consulta: {plan.quotes.length}. Rastreios vazios sem alterações: {plan.removable.length}. Rastreios protegidos: {plan.protected.length}.</p>
        <p>Serão removidos apenas rastreios sem nota, código, frete, transportadora, observação ou movimentação e nunca editados. As cotações não serão excluídas.</p>
        <button className="secondary-button" disabled={busy} onClick={backup}>Baixar cópia dos registros afetados</button>
      </>}
      <p role="status">{message}</p>
      <div className="modal-actions">
        <button className="secondary-button" disabled={busy} onClick={onClose}>Fechar</button>
        <button className="primary-button" disabled={busy || !backedUp || !plan?.quotes.length} onClick={repair}>Aplicar correção e remover rastreios vazios</button>
      </div>
    </section>
  </div>;
}
