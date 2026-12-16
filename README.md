# FollowUper

Dashboard para acompanhamento de cotações, follow-ups e mudanças de status.

## Como rodar

```bash
npm install
npm run dev
```

Sem variáveis de ambiente, o app salva as cotações no armazenamento local do navegador.
Com Supabase configurado, o app exige login e salva tudo no banco.

## Supabase

1. Crie um projeto no Supabase.
2. Abra SQL Editor e execute `supabase/schema.sql`.
3. Em Authentication > Providers, deixe Email habilitado.
4. Em Authentication > Users, crie os usuários que poderão acessar o sistema.
5. Em Project Settings > API, copie a Project URL e a anon public key.

Sempre que `supabase/schema.sql` mudar, execute o arquivo novamente no SQL Editor. Ele e idempotente e tambem habilita realtime para inclusoes, alteracoes e exclusoes.

O schema cria tres tabelas:

- `quotes`: cotações e dados de fechamento.
- `tracking_entries`: rastreios gerados automaticamente quando uma cotação e finalizada, alem de rastreios avulsos.
- `info_blocks`: blocos do Painel de informacoes, com texto, titulo, listas, alternantes e divisores.

As cotações usam campos de follow-up por unidade (`days`, `hours`, `minutes`) e arquivamento. Depois de atualizar o projeto, execute o schema antes de usar o deploy em produção.

## Variáveis de ambiente

Crie um `.env.local` para desenvolvimento:

```bash
VITE_SUPABASE_URL=https://seu-projeto.supabase.co
VITE_SUPABASE_ANON_KEY=sua-chave-anon-public
```

No Vercel, cadastre as mesmas variáveis em Project Settings > Environment Variables.

## Correios

O botao `Atualizar Status Correio` usa uma rota serverless em `/api/correios/update-tracking`. Configure as variaveis abaixo no Vercel para consultar a API Rastro sem expor credenciais no navegador:

```bash
CORREIOS_USERNAME=seu_usuario_cws
CORREIOS_ACCESS_CODE=sua_chave_de_acesso_cws
CORREIOS_POST_CARD=seu_cartao_de_postagem
CORREIOS_CONTRACT=seu_numero_de_contrato
CORREIOS_DR=sua_dr_ou_superintendencia
```

Por padrao, o sistema usa `CORREIOS_AUTH_MODE=cartaopostagem`, enviando o cartao de postagem e, se configurados, tambem contrato e DR. Se os Correios liberarem por contrato, use:

```bash
CORREIOS_AUTH_MODE=contrato
CORREIOS_CONTRACT=seu_numero_de_contrato
CORREIOS_DR=sua_dr_ou_superintendencia
```

Se a API Rastro estiver liberada diretamente para o usuario idCorreios, use:

```bash
CORREIOS_AUTH_MODE=usuario
```

Opcionalmente, para testes com token ja emitido:

```bash
CORREIOS_API_TOKEN=token_bearer_dos_correios
```

Endpoints padrao usados pela integracao:

```bash
CORREIOS_BASE_URL=https://api.correios.com.br
CORREIOS_TOKEN_ENDPOINT=https://api.correios.com.br/token/v1/autentica/cartaopostagem
CORREIOS_RASTRO_ENDPOINT=https://api.correios.com.br/srorastro/v1/objetos
```

Se o contrato usar endpoint diferente no CWS, cadastre `CORREIOS_TOKEN_ENDPOINT` e `CORREIOS_RASTRO_ENDPOINT` conforme o Swagger liberado pelos Correios.

## Cobranças: Pendências, tags e exportação XLSX

Antes de publicar esta versão em um banco existente, executar no SQL Editor do
Supabase o arquivo `supabase/migrations/20261216_billing_pending_tags.sql` inteiro.
A migração é transacional e repetível. Adiciona campos às cobranças existentes,
cria o catálogo compartilhado `billing_tags` (somente usuários autenticados) e
atualiza os procedimentos de upload e restauração. Não apaga cobranças durante
a migração. Para instalação nova, o `supabase/schema.sql` já contém as alterações.
Não publicar a interface antes de concluir essa etapa.

- Cada vendedor tem as listas Cobranças e Pendências; o menu de três pontos permite
  editar tags, mover entre listas e excluir com confirmação.
- Uploads mantêm IDs, observações, tags e a localização em Pendências. O título é
  identificado por sua chave e, quando necessário e inequívoco, por cliente,
  prefixo, número e parcela, inclusive se o vencimento mudar.
- Pendências ausentes no arquivo permanecem salvas com a tag automática FINALIZADA.
  Essa tag significa ausência no último relatório, não pagamento confirmado.
  Ao reaparecerem, continuam em Pendências e perdem apenas a tag automática.
- Uploads de outros vendedores não afetam a lista. A restauração recupera também
  os campos de pendência e as tags existentes antes do último upload.
- Tags e cores são compartilhadas entre vendedores e não desaparecem quando uma
  cobrança é excluída ou uma tag deixa de estar associada a um título.
- Exportar XLSX gera duas abas, Cobranças e Pendências, com todos os títulos do
  vendedor selecionado, independentemente dos filtros. Inclui as observações
  atuais (inclusive o texto em edição), tags, códigos de cores e situação.
  Identificadores são texto; valores numéricos e datas mantêm seus tipos.

Validação local: `npm test` e `npm run build`. Para testar o SQL em PostgreSQL
embarcado, definir `PGLITE_MODULE_PATH` para o módulo `@electric-sql/pglite` instalado
no ambiente de testes e executar `node --test tests/billingSql.test.cjs`.
O teste SQL não usa o banco de produção. A página `/tests/billing-demo.html` no
servidor de desenvolvimento prepara dados fictícios somente em localhost.
