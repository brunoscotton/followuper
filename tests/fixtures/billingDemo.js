const source = (number, prefix = 'BOL') => ({ 'Cliente Código': '000001', 'Cliente Nome': `Cliente demonstração ${number}`, 'Título Prefixo': prefix, 'Título Numero': `000${number}`, 'Título Parcela': '01', 'Pedido': '001234', 'Data Emissão': '2026-12-01', 'Vencimento': '2026-12-20', 'Valores Atual': 1234.56, 'Dias em aberto': 15 });
export const tags = [{ id: 'blue', name: 'Aguardando retorno', color: '#2563eb' }, { id: 'yellow', name: 'Conferir documentos', color: '#facc15' }];
export const entries = [
  { id: 'demo-main', seller: 'Bruno', rowKey: 'main', rowData: source('101'), notes: 'Cliente solicitou prazo para conferência dos documentos.\nRetornar amanhã com a confirmação e verificar os dados do comprovante antes de encerrar o atendimento.', tagIds: ['blue'], orderIndex: 0 },
  { id: 'demo-main-2', seller: 'Bruno', rowKey: 'main-2', rowData: source('102', 'NF'), notes: '', tagIds: [], orderIndex: 1 },
  { id: 'demo-pending', seller: 'Bruno', rowKey: 'pending', rowData: source('103'), notes: 'Pendência em acompanhamento.', isPending: true, pendingFinalized: false, tagIds: ['yellow'], orderIndex: 2 },
  { id: 'demo-finalized', seller: 'Bruno', rowKey: 'finalized', rowData: source('104', 'NF'), notes: 'Título ausente no último arquivo.', isPending: true, pendingFinalized: true, tagIds: [], orderIndex: 3 },
  { id: 'demo-elton', seller: 'Elton', rowKey: 'elton', rowData: source('201'), notes: 'Observação do Elton.', tagIds: [], orderIndex: 0 },
  { id: 'demo-stephanie', seller: 'Stephanie', rowKey: 'stephanie', rowData: source('301'), notes: 'Observação da Stephanie.', tagIds: [], orderIndex: 0 },
];
