# Imperatriz — Sistema de Gestão Corporativa

Aplicação web para controle de produção industrial (serralheria): substitui a planilha
de Excel por um sistema com pedidos, itens, processos configuráveis, importação de
planilha com prévia e histórico completo de alterações.

O sistema se chama **Imperatriz** (menu superior e aba do navegador, com o brasão
`/logo_imperatriz.png` ao lado do nome).

## Stack

| Camada | Tecnologia |
| --- | --- |
| Framework | Next.js 16 (App Router) + React 19 |
| Linguagem | TypeScript (strict) |
| Estilos | Tailwind CSS v4 + componentes shadcn/ui |
| Banco / Auth | Supabase (PostgreSQL + RLS + Auth) |
| Formulários | react-hook-form + zod |
| Planilha | xlsx (SheetJS) |
| PDF (OF A1) | pdfjs-dist (extração de texto por coordenadas) |
| Testes | Vitest + PGlite (Postgres em WASM) |
| Deploy | Vercel |

## Como rodar localmente

```bash
# 1. dependências
npm install

# 2. variáveis de ambiente
cp .env.example .env.local
# preencha NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY
# (Supabase > Project Settings > API)

# 3. banco de dados (Supabase CLI ou SQL Editor)
#    rode as migrations em ordem:
#    supabase/migrations/001_initial_schema.sql
#    supabase/migrations/002_rls.sql
#    supabase/migrations/003_indexes.sql
#    supabase/migrations/004_seed_processes.sql
#    supabase/migrations/005_import_tables.sql
#    supabase/migrations/006_functions.sql
#    supabase/migrations/007_column_filters.sql
#    supabase/migrations/008_process_planning.sql
#    supabase/migrations/009_process_reorder.sql
#    supabase/migrations/010_process_backfill.sql
#    supabase/migrations/011_order_item_materials.sql
#    supabase/migrations/012_profiles_active.sql
#    supabase/migrations/013_order_item_op.sql
#    supabase/migrations/014_delivery_period.sql
#    supabase/migrations/015_import_kg_total_metaleira.sql
#    supabase/migrations/016_of_structure_import.sql
#    supabase/migrations/017_weight_total.sql
#    supabase/migrations/018_qty_total.sql
#    supabase/migrations/019_overdue_totals.sql
#    supabase/migrations/020_expedition_stats.sql
#    supabase/migrations/021_mp_process.sql
#    supabase/migrations/022_order_process_defaults.sql
#    supabase/migrations/023_weight_total_derived.sql
#    supabase/migrations/024_totals_and_performance.sql
#    supabase/migrations/025_production_rows_by_order.sql
#    supabase/migrations/026_profile_write_grants.sql
#    supabase/migrations/027_apply_of_import_process_defaults.sql
#    supabase/migrations/028_import_process_material_rules.sql
#    supabase/migrations/029_process_status_simplification.sql
#    supabase/migrations/030_ch_prefix_marks_laser.sql
#    supabase/migrations/031_process_completed_at.sql
#    supabase/migrations/032_import_process_final_chain.sql
#    supabase/migrations/033_get_child_item_groups.sql
#    supabase/migrations/034_import_material_prefix_serra.sql
#    supabase/migrations/035_card_family_totals.sql
#    supabase/migrations/036_order_item_seq.sql
#    supabase/migrations/037_family_totals_by_card.sql
#    supabase/migrations/038_column_filters_and_seq.sql
#    supabase/migrations/039_kit_aggregation.sql
#    supabase/migrations/040_import_material_prefix_serra_laser.sql
#    supabase/migrations/041_filtered_overdue_expedition_totals.sql
#    supabase/migrations/042_romaneio.sql
#    supabase/migrations/043_column_sorting.sql
#    supabase/migrations/044_romaneio_customers.sql
#    supabase/migrations/045_romaneio_flow.sql
#    supabase/migrations/046_romaneio_open_status.sql
#    supabase/migrations/047_romaneio_column_filters.sql
#    supabase/migrations/048_romaneio_conference_form.sql
#    supabase/migrations/049_romaneio_process_columns.sql
#    supabase/migrations/050_romaneio_weight_from_materials.sql
#    supabase/migrations/051_backfill_material_unit_kg.sql
#    supabase/migrations/052_romaneio_conference_upsert.sql
#    supabase/migrations/053_nf_industrializacao_messages.sql
#    supabase/migrations/054_pending_shipped_totals.sql
#    supabase/migrations/055_role_fabrica_split.sql
#    supabase/migrations/056_mp_receipt.sql
#    supabase/migrations/057_mp_receipt_child_items.sql
#    supabase/migrations/058_mp_receipt_legacy_recovery.sql
#    supabase/migrations/059_mp_entry_notes.sql
#    supabase/migrations/060_mp_receipt_free_items.sql
#    supabase/migrations/061_romaneio_exp_gate_in_load.sql
#
#    via CLI:  supabase db push   (após `supabase link`)

# 4. (opcional) dados de demonstração
psql "$SUPABASE_DB_URL" -f supabase/seed_demo.sql

# 4b. (opcional) limpar TODO o movimento para reimportar/testar
#     (apaga pedidos, itens, materiais, produção e histórico de importação;
#      preserva usuários e catálogo de processos — ver "Limpar a base")
psql "$SUPABASE_DB_URL" -f supabase/clear_data.sql

# 5. desenvolvimento
npm run dev
# http://localhost:3000
```

### Primeiro acesso

1. Crie o usuário em **Authentication > Users > Add user** (ou pela UI do Supabase).
2. Entre na aplicação: o perfil nasce como **Operador**.
3. O primeiro usuário da instância vira **Administrador** pelo banner exibido no painel
   (função `claim_first_admin`, segura para múltiplas pessoas: só o primeiro conquista).
4. A partir daí os demais usuários são criados pelo ADMIN em **Configurações > Novo
   usuário** (com senha temporária — ver "Gestão de usuários").

## Scripts

| Comando | Descrição |
| --- | --- |
| `npm run dev` | servidor de desenvolvimento |
| `npm run build` | build de produção |
| `npm run lint` | ESLint |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run test` | testes (Vitest + PGlite) |
| `npm run validate` | typecheck + lint + testes |

## Estrutura

```
src/
  app/
    (auth)/login            tela de autenticação (com "Esqueci minha senha")
    (auth)/redefinir-senha/ destino do link de recuperação de senha
    (dashboard)/            casca autenticada (menu superior)
      gestao-entregas/        tabela por OF × processo (consolidada, 025; rota /gestao-entregas; /producao redireciona)
      fabrica-1/            lista de itens filhos com matérias-primas (rota /fabrica-1)
      fabrica-2/            réplica da gestão com código próprio (rota /fabrica-2; ADMIN/GESTOR)
      pedidos/              CRUD de pedidos
        [id]/               detalhes da OF (itens pai + filhos aninhados, processos e MP)
        [id]/editar/        formulário de edição
      romaneio/             romaneio de expedição (ABERTO → CONFERIDO → CONFIRMADO → CANCELADO)
        novo/               seletor em cascata cliente → OFs + data de saída + itens da remessa (um rascunho por OF)
        [id]/conferencia/   folha de conferência imprimível da carga
        [id]/               detalhe: itens da carga e devolução de MP (totalizadores + preview ao vivo)
      dashboard/            KPIs, janelas de entrega, carga por processo
      importacao/           assistente de importação (Excel, listas de peças ou PDF da A1)
      processos/            catálogo de processos (fluxo fabril)
      configuracoes/        usuários e permissões
    api/importacao/         análise / prévia / execução + modelo .xlsx (aceita .pdf)
    api/export/             .xlsx da lista filtrada INTEIRA (5 rotas GET: gestão, F2, F1, pedidos, romaneio — a de romaneio aceita ?id= para o documento único)
  components/               ui (shadcn) + producao/fabrica1/fabrica2/pedidos/romaneio/dashboard/…
  lib/
    actions/                Server Actions (única porta de escrita)
    services/               regras de negócio (server-only)
    repositories/           acesso a dados (Supabase)
    validators/             schemas zod
    import/                 parser/estrutura/diferenças/plano da importação
                            excel-parser (SheetJS; layout OF, lista de peças e lista do projeto),
                            of-structure/of-structure-parts/of-structure-project + of-pdf/pdf-text
    export/                 colunas/workbook das planilhas de exportação (SheetJS)
    utils/                  datas, formatação, filtros, regras de produção
    supabase/               clientes: server (anon + RLS), client (browser), admin (service role)
supabase/
  migrations/               001..060 (ordem obrigatória)
  seed_demo.sql             OF 001..OF 008 (opcional)
  clear_data.sql            limpa todo o movimento para reimportar/testar (manual)
tests/                      testes de migrations, RLS, RPC, importação, regras, usuários
```

## Regras de negócio centrais

- **Processos são dados**: a tabela `processes` define as colunas da tela de gestão de
  entregas
  (LASER, DB_CH, SERRA, DB_TB, PUNC, FICEP, KIT, PRE_MTG, SOLDA, ACAB, QUALITY, EXP).
  Adicionar um processo é um `INSERT` — nenhuma mudança de estrutura.
  **Invariante**: todo item possui linha em `production_processes` para todo processo
  ativo (a ausência de linha nunca é intencional — "não se aplica" é o status
  `NAO_APLICAVEL`), senão a célula fica "—" sem data. O **backfill** (RPC
  `backfill_process`, migração 010/022) roda na própria migração e ao criar/reativar
  processo em `/processos`, sempre cobrindo o catálogo inteiro; a importação nova
  garante o catálogo pela própria RPC `apply_of_import` (nível pai e filho).
- **Seleção de processos no pedido** (migração 022): no formulário os processos nascem
  **desmarcados** e quem marca é o usuário — só o **MP** vem marcado (é pré-requisito
  para iniciar a produção). Ao salvar, o plano grava **uma linha por processo ativo**:
  o marcado mantém o status que já roda (ou nasce `NAO_INICIADO`, e um `NAO_APLICAVEL`
  re-marcado volta para `NAO_INICIADO`) e o desmarcado vira `NAO_APLICAVEL` — criado
  inclusive quando a linha ainda não existia. Na edição, marcado = linha existente e
  não `NAO_APLICAVEL`. Ao reabrir, o que foi desmarcado continua desmarcado.
  Processo **novo no catálogo** entra como `NAO_APLICAVEL` nos itens existentes (MP
  é a exceção: nasce `NAO_INICIADO`). Cada item precisa de ao menos um processo
  aplicável, senão o status derivado dele seria `CONCLUIDO`.
- **Ordem da cadeia**: `display_order` — no cadastro o processo entra ao final
  (máximo + 1, automático) e em `/processos` a lista reordena por arrastar-e-soltar
  (RPC `reorder_processes`, migração 009, tudo em uma transação). A ordem define as
  colunas da gestão de OF e as janelas de execução previstas. O **código**
  (LASER, SOLDA…) nunca muda: é a chave dos filtros e do histórico.
- **Coluna MP (matéria-prima)**: a cadeia da Fábrica 1 (LASER, DB CH, SERRA, DB TB,
  PUNC, METALEIRA, FICEP) não abre coluna na gestão de OF — a primeira coluna de
  processos é a **MP** (migração 021), controlada como as demais (célula clicável,
  quantidades, observações e histórico), mas com **apenas duas situações: não iniciado
  ou concluído**. Os demais processos seguem com coluna própria. Como é o **pré-requisito
  para iniciar a produção**, o MP vem sempre marcado no formulário do pedido (caixa
  desabilitada), o `saveOrder` o força como selecionado e o "Nec." da folha do processo
  fica travado (migração 022). **Data efetiva de recebimento** (031): com o MP
  concluído, a célula/linha mostra a data em que a MP foi efetivamente recebida
  (`production_processes.completed_at`, formatada no fuso do negócio), sem os
  rótulos no visível (o `title`/hover traz os nomes com ano) — em todas as listas
  (gestão de OF, Fábrica 2 e Fábrica 1, desktop e mobile), **em cima da data
  prevista**. Na Fábrica 1 o valor herdado vem do **item pai**
  (entrega + status do pai), já que a coluna MP é herdada dele — na linha agrupada
  (033) os **pais do grupo** agregam: pior situação, menor entrega e a data efetiva
  mais recente entre os concluídos. No detalhe da OF a
  linha do processo mantém `recebida dd/MM` ao lado da janela prevista.
- **Datas previstas**: cada processo tem `location` (ex.: Fábrica 1) e `duration_days`
  (dias úteis — seg a sex, 1 a 365). As janelas de execução são contadas de TRÁS para
  FRENTE da **entrega efetiva do item — a do pedido quando o item não tem própria**
  (`lib/utils/process-schedule.ts`; mesma regra da Fábrica 1, do detalhe da OF e da
  migração 022 na gestão de OF), somente em dias úteis:
  a **expedição acontece no dia útil anterior à entrega** (entrega no fim de semana →
  expedição na sexta anterior) e cada etapa anterior termina no dia útil anterior ao
  início da seguinte — nunca agenda fim de semana (feriados ainda não são considerados).
  Processos **desmarcados no pedido** (`NAO_APLICAVEL`) ficam de fora do cálculo: não
  ocupam dias na contagem regressiva (senão empurravam as janelas dos demais para datas
  antigas, como se o trabalho fosse acontecer) e **não ganham data prevista** na célula.
  Nada é gravado: as janelas são calculadas na leitura, então valem igual para pedido
  manual e para OF importada (a importação grava entrega em todo registro; o formulário
  grava no item a data do pedido quando ele vem em branco).
  Aparece como **dd/MM na célula** — com a janela completa no tooltip (células,
  chips mobile e tooltips das Fábricas 1 e 2, da gestão de OF e do detalhe do
  pedido) e a data completa na folha de detalhes (rótulo "Previsão de execução"
  e janela "De X a Y", junto do campo de entrega). Datas já vencidas ficam em
  **vermelho**: a
  **entrega** apenas quando a expedição ainda não concluiu (a mesma regra de
  atraso) e as datas de **processo** (MP e células), exceto o processo já concluído.
- **Data de proposta (DP)**: nas telas **Gestão de OF** e **Pedidos** (coluna **DP**,
  ao lado da Ent.) e **nas planilhas do botão Exportar Excel** — responde "se a
  matéria-prima chegar **hoje**, para quando podemos entregar?". **As telas da
  Fábrica 1 e da Fábrica 2 não têm a coluna DP** (nem no desktop nem no card
  mobile) — lá o cenário com a MP pendente não é repassado ao chão de fábrica.
  Enquanto o **MP do item/OF não está concluído**, a
  DP é **hoje + a soma das `duration_days` dos processos APLICÁVEIS, exceto o
  próprio MP** (quem chega hoje não ocupa tempo; processos já concluídos
  continuam contando), contada **em dias úteis** com a mesma convenção das
  janelas (seg–sex, feriados não considerados; partida em fim de semana rola
  para a segunda). Com MP concluído, sem MP aplicável ou sem registro de MP, a
  célula é **"—"** — não há cenário a propor. O escopo da soma espelha cada
  fonte: na **gestão de OF** e em **Pedidos** vale o da RPC
  `get_production_rows_by_order` (039 — cadeia F1+KIT vêm dos filhos, MP e
  pós-KIT dos itens raiz; Pedidos agrega as células crus com o mesmo filtro e
  entrega o mapa por pedido em `getOrdersProposal`); nas **planilhas da
  Fábrica 2** somam as
  células do próprio item; na da **Fábrica 1** soma a cadeia do filho (o MP
  herdado do pai abre o cenário e o KIT encerra). Cálculo puro em
  `lib/utils/proposal-date.ts` (avanço em `addBusinessDays`,
  `lib/utils/dates.ts`), testado em `tests/proposal-date.test.ts` e nas
  colunas das planilhas (`tests/export-columns.test.ts`).
- **Edição manual da entrega**: a data de entrega de um item pode ser alterada na
  própria coluna **Ent.** da gestão de OF (popover com data + Salvar) e na
  folha do processo (campo **Entrega**, com a prévia recalculando ao digitar) — sempre
  por perfil com `orders.edit` (ADMIN/GESTOR). As janelas previstas são **derivadas
  da data em toda leitura**, então gravar a nova data recalcula as previsões de
  todos os processos e a regra de atraso sem nenhuma gravação extra (a ação chama
  `updateItemDeliveryDateAction` e o refresh da página refaz a conta). Vazio limpa
  a entrega: a linha fica "sem data de entrega — não há como calcular as datas".
- **Situações**: `NAO_INICIADO`, `CONCLUIDO`, `NAO_APLICAVEL` (migração 029 —
  `EM_ANDAMENTO` e `BLOQUEADO` foram removidos e os dados gravados viraram
  `NAO_INICIADO`).
  Nada avança de etapa por conta própria, **exceto a cascata da linha do
  tempo** (regra 62 revisada, vale na edição unitária e na em lote): concluir
  um processo conclui automaticamente os **predecessores não iniciados** —
  do mesmo item e, desde a 090, **atravessando as fábricas**: a cadeia da
  Fábrica 1 (LASER…FICEP) e o KIT vivem nos itens filhos, então concluir um
  processo de Fábrica 2 na gestão de OF puxa também essas etapas dos filhos.
  Devolvê-lo a `NAO_INICIADO` **reinicia a linha**: os concluídos antes e
  depois dele voltam a `NAO_INICIADO` **no próprio item** (o trabalho da
  outra fábrica não é desfeito). `NAO_APLICAVEL` nunca é tocado, quantidades
  e observações são preservadas e cada ajuste gera seu `production_event` com
  nota de automação (`predecessorsToComplete`/`concludedProcessesToReset` em
  `lib/utils/production.ts`; cadeia conjunta raiz+filhos em
  `getItemProcessChainWithChildren`). O **MP** aceita apenas
  `NAO_INICIADO` e `CONCLUIDO`: a folha de edição lista só essas duas opções e o
  serviço rejeita as demais (`allowedProcessStatuses`, `lib/utils/production.ts`)
  — e ele fica **fora da cascata**, por ser espelho do Recebimento de MP
  (`/recebimento-mp`).
- **Ordem de Produção (OP)** (`order_items.op`, migração 013): código da OP por
  sub-item (1–50 caracteres, `null` = em espera) — preenchido no formulário do pedido,
  exibido no detalhe `/pedidos/[id]` e na coluna **OP** da gestão de OF. O campo
  **Situação** do pedido saiu do formulário: tanto o status do item quanto o da OF são
  **derivados no servidor** e gravados em uma única transação (`apply_import`):
  1. todos os processos aplicáveis concluídos → `CONCLUIDO` (o progresso vence);
  2. OP em branco → `PLANEJADO` ("Em espera"), **mesmo** com processo ativo;
  3. OP preenchida → `EM_PRODUCAO`.
  A OF acompanha os itens (todos concluídos → Concluído; algum em produção → Em
  produção; senão Em espera) e `CANCELADO` nunca é sobrescrito pela derivação. Na
  gestão, o recálculo passa pela RPC `refresh_order_statuses` (SECURITY DEFINER com
  checagem de papel) porque a RLS de `orders`/`order_items` é só ADMIN/GESTOR, enquanto
  o OPERADOR tem `production.update_status` (055: hoje, os operadores F1/F2). **Sem backfill**: as OFs existentes ficam
  com a OP em branco até o código ser preenchido. A numeração/gestão das OPs (módulo
  completo, estados finais e eventos dedicados) fica para a fase 2 — a planilha de
  importação também não tem coluna de OP (item importado nasce sem OP).
- **Atraso**: `delivery_date < hoje` **e** processo `EXP <> CONCLUIDO`
  ("hoje" calculado no fuso do negócio, `America/Sao_Paulo`). É a regra da
  coluna Entrega das telas de produção (gestão, Fábrica 2, dashboard); os cards
  **Atrasados** da Fábrica 1 e da Fábrica 2 têm regra própria — a data da coluna
  **KIT** (F1) e a data da coluna **ACAB** (F2) do conjunto filtrado (ver as
  telas). **Desde a 041** os cards **Atrasados** e **Expedição** são calculados
  sobre o **conjunto filtrado** (na gestão: contam **itens** das OFs que passam
  no filtro; na Fábrica 2 o terceiro card é o **Acabamento** — 065) — só o
  dashboard continua global.
- **Importação (layout novo — estrutura OF)**: o arquivo da fábrica **substitui** a
  planilha antiga de 22 colunas. Ele traz a árvore completa — **OF → itens pai
  (`ps_idPos`) → itens filhos (`cp_comp`) → matéria-prima por item** — reconhecida
  **pelo nome técnico da coluna** (`of_idOF`, `ps_Descr`, `cp_compdescr`, …), sem
  etapa de mapeamento manual; colunas extras (obra, área, desenhos) entram na lista
  de ignoradas e o `os_NMCliente` do arquivo é descartado: **cliente e data de entrega
  são digitados no formulário da importação** e valem para todos os registros (OF,
  pais e filhos). O arquivo **não traz processos**: o catálogo completo é criado para
  pai e filho exatamente como no pedido manual — só o **MP** nasce marcado
  (`NAO_INICIADO`, obrigatório) e os demais nascem desmarcados (`NAO_APLICAVEL`,
  migração 027). O prefixo do material decide mais no nascer da linha: **TB** nas duas
  primeiras letras marca **SERRA** e **DB TB**; **CH** marca **DB CH** e **LASER**
  (migração 030, corrigindo o CH da 028); **L**, **F**, **P**, **T** ou **B** na primeira letra
  marca só **SERRA** (migração 034) e **C** na primeira letra marca só **LASER** (migração 040 —
  pai e filho como as demais regras; DB CH só com o prefixo CH e DB TB só com o prefixo TB —
  sem backfill: re-importação não altera status já gravado). A **cadeia final** também nasce
  marcada, por tipo de item (migração 032): no **pai**, `PRE_MTG`, `SOLDA`,
  `ACAB`, `QUALITY` e `EXP` (o kit montado acontece nele); no **filho**, o
  `KIT` (encerra a cadeia da Fábrica 1) — os dois entram assim na previsão de
  datas, enquanto `LASER`/`PUNC`/`METALEIRA`/`FICEP` seguem manuais.
  `cp_compqtdetotal` é a quantidade do filho **por posição**: ao gravar,
  multiplica pela `ps_Qtde` do pai para a Fábrica 1 fechar com Gestão/Fábrica 2
  (a validação de `cp_comppesototal` continua por posição). A migração 065
  corrige o mesmo dado histórico de forma idempotente, sem alterar os pais nem
  kg já recebidos. `parent_order_item_id` liga filho ao pai
  (migração 016; toda linha com `ps_Tipo` = X é descartada — o material direto vem
  de linha sem filhos e sem X).
  Nunca grava sem prévia e confirmação; cada OF já existente exige uma decisão —
  **Atualizar / Manter / Ignorar** (RPC transacional `apply_of_import`: atualizar
  preserva status e OP, troca os materiais e remove do banco o que sumiu do arquivo;
  OF com erro fica inteira de fora, alertas não bloqueiam e qualquer falha faz
  rollback completo). A RPC antiga `apply_import` continua no formulário de pedidos
  (formato item único). A gestão de OF mostra **uma linha por OF** (consolidada,
  migração 025) — os itens pai e filho aparecem em `/pedidos/[id]` (cards aninhados com
  processos e MP) e na Fábrica 2, que segue **por item**.
  Pesos são **derivados**: `total_weight_kg` = quantidade × peso unitário, gravado por
  trigger (migração 023); `pos_PesoTotal`/`cp_comppesototal` da planilha só serve para
  **avisar na prévia** quando divergir da fórmula (migração 015);
  `METALEIRA` segue como processo próprio do catálogo (ordem 55, entre `PUNC` e
  `FICEP`). Cada lote fica em `import_batches` com os erros linha a linha em
  `import_batch_errors` (o histórico abaixo do assistente atualiza sozinho quando uma
  importação é concluída); fixture real em `tests/fixtures/of-107482-novo-layout.xlsx`
  (7 pais, 62 filhos, 62 materiais).
- **Importação via PDF (OF da A1 Engenharia)**: além do Excel, o assistente aceita o
  **PDF da Ordem de Fabricação** e extrai a seção **COMPOSIÇÃO DOS CONJUNTOS** para
  montar a **mesma árvore** (`OF → pai → filho → MP`), reaproveitando prévia, plano,
  decisões e lote sem mudança (`pdfjs-dist`, texto por coordenadas). O parser
  (`lib/import/of-pdf.ts`) lê o **código da OF** e a **descrição** das linhas de
  cabeçalho antes da seção (o texto do pdf.js traz o acento correto via ToUnicode); na
  seção, cada **conjunto** é um pai (código, descrição, `N PÇS` e o **Peso Unitário** na
  mesma linha), e **filho** (peça `… CJ`) e **matéria-prima** vêm em linhas separadas,
  pareados pelo **peso coincidente** no bloco (tolerância 0,01; com fallback de ordem e
  aviso se sobrar material órfão — vai para o pai). **Cliente e data de entrega também
  vêm só do formulário** (não do PDF). A quantidade da MP vira o **peso em KG** e a
  medida dimensional (`0,335M`/`0,053M2`) e as dimensões (`Dim. 230x230`) vão para as
  observações; a **soma dos pesos dos filhos** é conferida contra o Peso Unitário do
  cabeçalho (aviso quando diverge). PDF ilegível, sem a seção ou com outra seção geram
  erro amigável (entrada do usuário). Fixture real reduzida em
  `tests/fixtures/of-2615-aa-4.pdf` (77 pais, 154 filhos, 154 materiais).
- **Importação da lista de peças e conjuntos (3ª fonte)**: o assistente aceita também a
  **lista de peças e conjuntos de cliente** — 7 colunas `CONJUNTO | PEÇA | QTDE | PERFIL |
  MATERIAL | COMPR.(mm) | MASSA(Kg)` detectadas pelo cabeçalho (`detectHeaderRow` devolve
  `format: "lista-pecas"` ao lado de `"layout-of"`; `assertSheetStructure` valida colunas
  condicional ao formato). A **linha-mãe** (CONJUNTO com nome e PEÇA vazia) vira **item pai**:
  `PERFIL` é o **tipo do produto** (GUARDA-CORPO → família GC) e `MASSA` o peso total do
  conjunto; as linhas logo abaixo (`CONJUNTO` = `#`) viram **filhos** — `PEÇA` o código,
  `QTDE` a quantidade **por conjunto**, `PERFIL` a **matéria-prima** (papel do `cp_DesMaterial`),
  `MATERIAL` a qualidade do aço e `MASSA` o peso unitário, com `COMPR.(mm)` entrando na
  observação da MP (`DIN 2440 · 995 mm`); a `QTDE` dos filhos é **por conjunto** e é
  multiplicada pela QTDE da linha-mãe ao gravar (massa e materiais também escalam; o peso
  do pai continua sendo calculado por conjunto antes da escala); filho sem PERFIL cai para o código como descrição
  e avisa "sem matéria-prima". O **código da OF não vem do arquivo**: é **gerado do nome do
  arquivo sem a extensão** (`orderCodeFromFileName` — `TT10.xlsx` → `OF TT10`,
  `tt4 gc (5) (1).xlsx` → `OF TT4-GC-5-1`), determinístico de propósito (reimportar o MESMO
  arquivo gera o mesmo código e cai na decisão Atualizar/Mantir/Ignorar em vez de criar OF
  nova); nomes diferentes geram OFs diferentes (renomear o arquivo cria outra OF). O wizard
  mostra o código que será gerado (mesma regra no client). Pesos
  derivam igual ao layout da fábrica (unitário do pai = Σ peça unit × qtd;
  total = qtd × unit, 023) e a `MASSA` da linha-mãe só **avisa** quando diverge da fórmula
  (tolerância 0,5% — a lista arredonda a massa para 1 casa). Avisos e erros: conjunto sem
  peças (aviso), peça/conjunto repetido (aviso, 1ª ocorrência mantida), linha órfã ou sem
  identificação (erro), quantidade ≤ 0 (erro) e números inválidos (aviso); nada muda na
  prévia, diffs, decisões, lote e RPC `apply_of_import` — testes sintéticos em
  `tests/import-parts.test.ts` (a planilha-exemplo do cliente fica fora do repositório).
- **Importação da lista de peças do projeto (4ª fonte)**: o assistente aceita também a
  **lista de peças do projeto** de cliente (arquivos TUCUMANN GC GERAL) — 6 colunas
  `GT/MD | PEÇA | CÓDIGO DA PEÇA | PEÇA PRINCIPAL | QUANTIDADE EM PROJETO | MASSA TOTAL DO
  PROJETO (KG)` com **uma linha por peça**, detectadas pelo cabeçalho (`detectHeaderRow`
  devolve `format: "lista-projeto"`; núcleo `GT/MD` + `CÓDIGO DA PEÇA`). Cada **valor
  distinto de GT/MD** (escada/torre) vira **item pai** com quantidade 1 — `PEÇA` é o tipo do
  produto (GUARDA CORPO → família GC) e o peso unitário do pai deriva dos filhos (Σ filho
  unit × qtd; total = qtd × unit, 023); cada **linha** vira **filho** — `CÓDIGO DA PEÇA` o
  código, `QUANTIDADE EM PROJETO` a quantidade e a `MASSA TOTAL ÷ QUANTIDADE` o peso
  unitário (total recalculado pela fórmula); `PEÇA PRINCIPAL` é a **matéria-prima** do filho
  (papel do `cp_DesMaterial`, ex.: `TB.RED.DN32_DIN`) com a quantidade do filho e unidade
  `UN`, e linha sem PEÇA PRINCIPAL avisa "sem matéria-prima". O **código da OF segue a
  MESMA estratégia centralizada da lista de peças** (`orderCodeFromFileName` em
  `lib/utils/order-code.ts` — nome do arquivo sem a extensão; único ponto de geração de
  código do sistema). Avisos e erros: peça
  repetida no grupo (aviso, 1ª mantida), linha sem grupo ou sem código (erro), quantidade
  ausente/≤ 0 (erro), números inválidos (aviso) e grupo sem tipo do produto (aviso); nada
  muda na prévia, diffs, decisões, lote e RPC `apply_of_import` — testes em
  `tests/import-project.test.ts`, incluindo ponta a ponta com o arquivo real em
  `tests/fixtures/tucumann-gc-geral.xlsx` (6 conjuntos, 172 peças).
- **Matérias-primas** (`order_item_materials`, migração 011): insumo do **sub-item**
  (descrição, quantidade, unidade e observação) — sem processos próprios e fora da grade
  de produção. Sempre gravadas em lote pela RPC `replace_item_materials` (troca a lista
  do item em uma transação, máx. 50), por ADMIN/GESTOR, no formulário do pedido ou na
  tela de detalhes.
- **Fábrica 1** (`/fabrica-1`): lista de **itens filhos agrupados por código dentro da
  mesma OF** (033) com suas **matérias-primas e quantidades somadas** — visão de
  insumos/compras: o mesmo componente repetido entre os pais da OF vira **UMA linha**
  (Σ de quantidade, peso total Σ, entrega = menor dos membros; peso unitário = **maior**
  entre os membros, e "—" só quando nenhum tem peso). Colunas, nesta ordem:
  **Seq.** (036 — prioridade do planejamento definida na tela de Sequenciamento: o MENOR
  seq dos membros; somente leitura aqui), OF (link para `/pedidos/[id]`),
  **filho** (somente o **código** em badge — sem descrição e sem multiplicador `×N`,
  para não poluir a lista; código vazio cai para a descrição, que é a chave do grupo;
  a coluna **Item pai** foi ocultada da tabela do desktop — o código do pai continua no
  card mobile, e o filtro `itempai` segue aceito na URL),
  **matérias-primas** mescladas por descrição + unidade, exibindo **só a descrição** de
  cada material (ex.: `CH6.30 CIVIL350` — sem quantidade/unidade e sem a linha de
  observações, para não poluir; **grupo sem material aparece sinalizado** —
  "Nenhum material cadastrado"), quantidade (Σ), **peso unitário**, **peso total**
  (Σ qtd × peso unit. — coluna derivada `total_weight_kg`, migração 023; sem peso em
  nenhum membro não mostra total), entrega (menor dos membros) e **processos**
  (`fabrica1ItemProcesses`: **MP primeiro**, depois os aplicáveis em ordem fabril **até
  o KIT — o que vem depois dele fica oculto** (pré-montagem, solda, acabamento, qualidade
  e expedição); cada processo exibe símbolo + código + **situação agregada do grupo** —
  `CONCLUIDO` só quando todos os membros aplicáveis concluíram, `—` (não aplicável) só
  quando nenhum se aplica, e no meio `NAO_INICIADO` com Σconcluído/Σplanejado dos
  aplicáveis; nunca só cor). A **MP herdada agrega os pais do grupo** (pior situação,
  menor entrega, data efetiva mais recente entre os concluídos). Acima da
  lista, três **cards de resumo** (038 — mesmos chips da Fábrica 2):
  **Eventos** com Registros = nº de linhas agrupadas, Qtd. total e Peso total do
  **conjunto filtrado inteiro** e, pelo mesmo conjunto, o card **Atrasados** (regra do KIT): os grupos cuja
  **janela da coluna KIT** — o INÍCIO previsto (`plan.start`, calculado no servidor;
  o mesmo valor que a célula exibe em vermelho) — é **anterior à data de
  referência** e cujo KIT ainda
  **não concluiu**. O resumo de atrasados é carregado em segundo plano após a lista:
  a RPC agregada `get_child_items_kit_overdue_totals` (migração 063) calcula os números
  do conjunto filtrado inteiro sem buscar páginas ou embeds, sem bloquear a lista;
  Registros/Qtd./Peso somam só esses grupos, e linha **sem janela de KIT** (sem entrega,
  KIT desmarcado `NAO_APLICAVEL` ou sem processo KIT) não conta. O card **KIT** segue
  **global** (na Fábrica 1 o card da EXPEDIÇÃO do item raiz se resolve no KIT — objeto
  `expedition` da RPC `get_production_stats`, migração 020 — contam **itens raiz**,
  onde a expedição vale; os filhos da cadeia não têm expedição própria). **Desde a 038 os cards não exibem
  mais a lista Famílias** (a quebra por TP saiu das três telas; os campos
  `families`/`family_totals`/`overdueFamilies`/`expeditionFamilies` seguem saindo
  das RPCs, sem leitura no front).
  A lista normal usa **`get_child_item_groups`** e **`get_child_items_totals`**. Quando
  um recorte de atraso é ativado, `get_child_item_groups_page` (migrações 062/064) aplica os
  filtros, calcula os totais, filtra e pagina no banco. Grupos **nunca atravessam OFs**;
  os membros da página
  são buscados em seguida e montados no servidor (`lib/utils/child-item-groups.ts`).
  Clicar numa célula de grupo com N membros abre a folha em modo lote: **só a situação
  é aplicada a todos os itens do grupo** (ação `updateProcessBatchAction` com escopo
  `orderItemIds` — uma situação por item, evento e cascata 62 por item, `NAO_APLICAVEL`
  intocado; quantidades, observações, entrega e histórico ficam por item na Fábrica 2 e
  no detalhe da OF). Grupo de 1 membro edita exatamente como antes.
  Filtros na URL: busca (descrição/código do filho), OF/OS e material (com
  `order_item_materials!inner` — o filtro escolhe quais LINHAS são membros e a célula
  mostra só os materiais correspondentes), e os **filtros por coluna do cabeçalho**
  (038 — desktop): **Seq.** (igualdade sobre o MENOR seq do grupo), **Qtd.** e
  **Peso total** (faixa De/Até sobre Σ dos membros), **Peso un.** (faixa sobre o peso
  unitário EXIBIDO — maior peso dos membros; grupos sem peso ficam fora da faixa) e **uma
  situação por coluna de processo** (o backend aceita um filtro de processo por vez;
  ativar numa coluna substitui o de outra).
  **052 — filtros de processo com a opção "Atrasados"**: os três filtros de processo
  da tela (funil de CADA coluna de processo, funil do grupo **PROCESSOS** e o
  seletor "Situação do processo" da barra do mobile) passaram a oferecer, além das
  três situações, a opção **⚠ Atrasados** — itens cujo **início previsto** da
  janela daquele processo é anterior a hoje e que **ainda não concluíram** (a MESMA
  regra que deixa a data da célula em vermelho; processo `CONCLUIDO`,
  `NAO_APLICAVEL`/ausente no grupo e grupo sem entrega ficam de fora). No funil do
  grupo o recorte vale para **qualquer etapa editável** (o MP fica de fora — a coluna
  MP mostra o status do pai). Segue a regra de **um valor por filtro de processo**:
  escolher "Atrasados" zera a situação e vice-versa (URL `procsatrasado=1` junto de
  `processo=` — mesma chave da Fábrica 2, chip próprio — "LASER: Atrasados" ou
  "Atrasados (qualquer processo)" — e a chave some ao desligar). A RPC calcula as
  janelas em dias úteis no banco e aplica os recortes (combinando **por E** com o
  recorte do card `atrasados=1`, regra do KIT) **antes da paginação**; a exportação
  `.xlsx` usa o mesmo recorte. Só a Fábrica 1 aplica — a Gestão de OF e a
  Fábrica 2 usam chaves próprias.
  **Ordenação por coluna** (043 — o cabeçalho do grupo passou a ser ordenável por
  link; antes era a ordenação fixa abaixo): **Seq.** (igualdade sobre o MENOR seq do
  grupo) é o **default** (asc; sem número por último; entrega como desempate → chave) e
  as demais colunas (**OF/OS**, **Cliente**, **Filho**, **Matérias-primas**, **Qtd.**,
  **Peso un.**, **Peso total**, **Entrega** e uma coluna de processo — MP ordena pelo
  pior rank entre os **pais** distintos, os demais por rank agregado do grupo — viram
  `p_sort` na RPC `get_child_item_groups_page` (via `?ordem=&direcao=`, ordenação server-side).
  A ordenação fixa (seq → entrega → chave) era a forma anterior e segue como default.
  no rodapé, **"Por página"** (padrão **50**; opções **50/100/200**; o teto de
  1000 vale para qualquer valor vindo da URL e as leituras da página rodam em **lotes de
  250 ids** no `.in()`, para não estourar o limite de URL do PostgREST) — trocar o tamanho
  ou o filtro preserva o restante da URL e volta para a página 1. Menu visível para **todos os
  perfis** (`menu.fabrica1`), página protegida por
  `orders.view`; a lista é server-rendered e só o card de atrasos usa um componente
  client para carregar o resumo agregado sem bloquear a página.
- **Fábrica 2** (`/fabrica-2`): **réplica da gestão de OF com código próprio** —
  página em `app/(dashboard)/fabrica-2/` e cópia dos componentes em
  `components/fabrica2/` (`Fabrica2*`), de propósito: alterações futuras na gestão não
  podem vazar para cá (nem o contrário). Continua lendo pelos mesmos services/filtros/
  actions compartilhados (`parseProductionFilters`, actions de produção/pedidos/processos
  — que revalidam `/fabrica-2` junto de `/gestao-entregas`), então dados e regras de
  negócio seguem iguais; só a camada de tela é duplicada. A primeira coluna é a
  **Seq.** (036): o número da prioridade do item, definido na tela de Sequenciamento e
  exibido somente para leitura, ordenável pelo cabeçalho — é também o **default da
  tela** (seq sem número por último, entrega como desempate). **Desde a consolidação da
  gestão por OF (025) as duas telas divergem de propósito na granularidade da leitura**:
  gestão usa a RPC nova `get_production_rows_by_order` (uma linha por pedido) e a
  Fábrica 2 mantém `get_production_rows` (via `getProductionPage`, uma linha por item pai) — as duas RPCs
  coexistem Diferenças
  em relação ao original: **cabeçalho sem botões** (sem "Novo pedido" nem "Importar Excel")
  e acesso restrito a **ADMIN/GESTOR/OPERADOR_F2** (`menu.fabrica2` no item de menu,
  `fabrica2.view` no guard da página — VISUALIZADOR e OPERADOR_F1 caem em "Acesso negado"
  mesmo por URL).
  Os três cards (038) são só números — a lista **Famílias** saiu dos cards das
  três telas; os chips clicáveis continuam aplicando os mesmos filtros. **Desde a 041**
  os cards **Atrasados** e **Expedição** são calculados sobre o **conjunto filtrado**,
  e não mais do KPI global. Na Fábrica 2 o card **Atrasados** usa a **data da coluna
  ACAB** (acabamento): o item conta quando o **início previsto** da janela do ACAB é
  anterior a hoje **e o processo ainda não concluído** (ACAB `CONCLUIDO`/`NAO_APLICAVEL`
  fica fora) — a janela é calculada
  **em memória**, então o serviço varre o conjunto filtrado inteiro antes de paginar,
  e o clique no card (`entrega=OVERDUE`) usa exatamente o mesmo recorte na lista e na
  exportação. **065 — o card "Expedição" saiu da Fábrica 2**: o terceiro card passou a
  se chamar **Acabamento** (ícone de pincel) e conta, sobre o **MESMO conjunto filtrado
  varrido**, os itens com o processo **ACAB marcado como concluído** (a data da janela
  não importa); ele também é clicável e aplica `processo=ACAB&situacao=CONCLUIDO`
  (fica destacado com o filtro ativo). As colunas `expedition_*` que a
  `get_production_rows` ainda devolve ficaram **sem leitor** (a gestão de OF tem as
  suas na RPC por OF) — o cálculo da F2 é em memória, sem migration nova. As colunas
  ganharam filtros de cabeçalho (038 — mesmos da gestão): Seq., TP ("contém"), OP
  ("contém"), Qtd./Peso/Peso un. (faixas) e situação por coluna de processo.
  **051 — filtros de processo com a opção "Atrasados"**: os três filtros de processo
  da tela (funil de CADA coluna de processo, funil do grupo **PROCESSOS** e o
  seletor "Situação do processo" da barra do mobile) passaram a oferecer, além das
  três situações, a opção **⚠ Atrasados** — itens cujo **início previsto** da
  janela daquele processo é anterior a hoje e que **ainda não concluíram** (a MESMA
  regra que deixa a data da célula em vermelho; processo `CONCLUIDO`,
  `NAO_APLICAVEL`/ausente no item e item sem entrega ficam de fora). No funil do
  grupo o recorte vale para **qualquer** processo aplicável do item. Segue a regra
  de **um valor por filtro de processo**: escolher "Atrasados" zera a situação e
  vice-versa (URL `procsatrasado=1` junto de `processo=`, chip próprio — "SOLDA:
  Atrasados" ou "Atrasados (qualquer processo)" — e a chave some ao desligar). Como
  a janela não existe no banco, o corte acontece **em memória**: o serviço varre o
  conjunto filtrado inteiro, recorta (combinando **por E** com o
  `entrega=OVERDUE` do ACAB) e só então pagina; os cards "Atrasados"/"Acabamento" e
  a exportação `.xlsx` usam o MESMO recorte. Só a Fábrica 2 aplica — a Gestão de OF
  ignora a chave e a RPC nunca a vê.
- **Gestão como hub**: o código da OF/OS na tabela de entregas (desktop e mobile) abre a
  tela de detalhes `/pedidos/[id]` — sub-itens, processos e materiais num só lugar; a
  criação termina lá e o menu superior não expõe "Pedidos" (a lista `/pedidos` segue como
  apoio para editar/excluir). O **cliente é obrigatório** no cadastro manual (validação
  zod no client e no servidor — `orderSchema`; já era obrigatório na importação). Pedido
  antigo salvo sem cliente exige preencher o cliente ao reabrir o formulário para edição.
  O **código é normalizado** para o padrão da importação — `<TIPO> <número>` com espaço
  (ex.: digitando `107482`, `of-1234` ou `OF1234` sai `OF 107482`/`OF 1234`; o prefixo
  digitado vence o tipo do select). É a mesma regra do `buildOrderCode` da importação,
  agora centralizada em `lib/utils/order-code.ts` (`normalizeOrderCode`) — o formulário
  mostra "Será salvo como: OF 1234" antes de salvar. Assim o código manual casa com a
  chave de dedupe da reimportação.
- **Gestão de OF = uma linha por OF** (025): a tela consolidada mostra um registro
  por pedido — colunas **Seq.** (036 — a prioridade do planejamento no nível OF, definida
  na tela de Sequenciamento: MENOR seq entre os itens raiz; somente leitura aqui),
  **OF/OS** (link para `/pedidos/[id]`), **Cliente**, **Qtd. total**
  (soma das quantidades dos itens raiz), **Peso total** (soma do `total_weight_kg`) e
  **Entrega** (= data do PEDIDO, `orders.delivery_date`), seguidas de **TODAS as etapas
  do catálogo** em colunas próprias (a cadeia da Fábrica 1 — LASER…FICEP — que antes
  ficava oculta aqui, agora aparece agregada). Cada célula de processo traz a **pior
  situação** entre os itens aplicáveis (NAO_INICIADO > CONCLUIDO) + o contador
  "feito/aplicável" (ex.: 3/5); a fonte por código espelha a
  gravação: **a cadeia F1 lê os ITENS FILHOS e os demais (MP, KIT, PRÉ-MTG…EXPEDIÇÃO)
  os ITENS RAIZ**. Processo 100% não aplicável vira "—" (não editável). **Clicar numa
  célula abre a edição EM LOTE** (`ProcessBatchEditor`, capacidade
  `production.update_status`): a nova situação vale para todos os itens aplicáveis da
  OF — cada item gera seu evento no histórico e re-deriva o status do item/OF; quantidades
  e observações por item não mudam aqui (continuam na Fábrica 2 e no detalhe do pedido).
  A **Entrega** é editável inline (`updateOrderDeliveryDateAction`, capacidade
  `orders.edit`) e as janelas previstas de todos os processos são recalculadas a partir
  dela no refresh — itens com data própria (override) mantêm a deles. **Atraso por OF**:
  entrega do pedido vencida e algum item raiz ainda sem EXPEDIÇÃO concluída. Tudo vem da
  RPC nova `get_production_rows_by_order` (migração 025 — mesmos filtros, paginação e
  permissões da antiga); a Fábrica 2 continua na `get_production_rows`, por item.
- **Sequência de fabricação** (`order_items.seq`, migração 036): número inteiro ≥ 1 (check
  no banco; `null` = sem número) que define a prioridade da fabricação. A **tela de
  Sequenciamento** é a única origem da gravação: `saveProcessScheduleAction` (capacidade
  `production.edit`, ADMIN/GESTOR) salva a ordem global e grava o número em TODOS os itens
  de cada OF. As três telas de produção (Fábrica 1, Fábrica 2 e Gestão de OF) exibem a
  coluna **Seq.** **somente para leitura** — F2 mostra o seq do próprio item; F1, o menor
  seq do grupo; Gestão, o menor seq da OF. O seq é o **default de ordenação** da Fábrica 1,
  da Fábrica 2 e da Gestão: numeração ascendente com as linhas sem número por último,
  entrega como desempate (sem número em lugar nenhum = ordem de sempre). A importação não
  toca na coluna: a re-importação preserva o número e itens novos nascem sem seq.
  **Unicidade por OF (038)**: o número é exclusivo ENTRE OFs — trigger em `order_items`
  (insert ou update de seq) recusa seq em uso por outra OF com mensagem pt-BR; dentro da
  MESMA OF a repetição segue permitida (o sequenciamento grava o mesmo número em todos os
  itens da OF; o agrupamento usa o menor).
  Redefinidas
  pela 036 (e novamente pela **038**, acrescentando `p_seq`): `get_child_item_groups`, `get_production_rows` e `get_production_rows_by_order`.
- **Quebra por família nos cards — removida da UI** (migração 037, saída na **038**):
  a lista **Famílias** que aparecia sob os cards das três telas (Fábrica 1, Fábrica 2 e
  Gestão) foi retirada — os cards viraram só os três números (F1: Eventos, Atrasados e
  **KIT**; F2: Eventos, Atrasados e **Acabamento** (065); Gestão: Eventos, Atrasados e
  Expedição). Os campos `families` (035),
  `family_totals` (037) e `overdueFamilies`/`expeditionFamilies` continuam saindo das
  RPCs sem leitura no front — dá para reutilizá-los sem nova migration.
- **Filtros por coluna em TODAS as listas** (038): no desktop cada coluna do cabeçalho
  ganha o seu funil (as barras de filtro do mobile ficaram como estavam):
  - **Gestão e Fábrica 2** — "contém" nas colunas de texto (OF/OS, Cliente, item pai,
    descrição, TP e — só na F2 — coluna **OP**); faixas De/Até de **Qtd.** e **Peso**
    (sobre os totais da OF na gestão, sobre o item na F2) e **Peso un.** na F2;
    **Seq.** por igualdade; **uma situação por coluna de processo** (ativar numa
    coluna substitui o par processo+situação de outra — o backend só aceita um filtro
    de processo por vez). Na **Fábrica 2** a lista de situações de processo ganhou a
    opção **⚠ Atrasados** (051 — início previsto vencido; coluna, grupo e barra do
    mobile, recorte em memória, um valor por filtro; ver a tela Fábrica 2).
  - **Fábrica 1** — Seq. (menor seq do grupo), Qtd. e Peso total (faixa sobre Σ dos
    membros), Peso un. (sobre o peso exibido — só quando os membros coincidem) e
    situação por coluna de processo. Na **Fábrica 1** a lista de situações de
    processo também ganhou a opção **⚠ Atrasados** (052 — início previsto vencido;
    coluna, grupo e barra do mobile, recorte em memória combinando por E com o card
    do KIT, um valor por filtro; ver a tela Fábrica 1).
  - **Pedidos** — OF/OS e Cliente ("contém"), Entrega (período inclusivo De → Até,
    migração 014) e Situação (menu). A coluna **Itens** fica informativa, sem filtro.
  Tudo mora na query string (link compartilhável), volta para a página 1 ao aplicar e
  vira chip em "filtros ativos". No backend as RPCs de produção cresceram com `p_seq`
  (igualdade; `p_op` "contém" na F2) e com as faixas de Qtd./Peso/Peso un. sobre os
  **agregados do grupo** na Fábrica 1 — `get_child_items_totals` passou a agrupar por
  (OF, código do filho) com o MESMO HAVING da lista, para os cards casarem com as
  linhas (sem filtro de grupo ela segue na passada rápida da 035); `listOrders` ganhou
  `code`/`customer`/`deliveryFrom`/`deliveryTo` (ilike + período). Ver a migração 038.
- **Filtros da gestão de OF**: busca, situação, processos, colunas (contém/faixas —
  as faixas de quantidade e peso valem sobre os **totais da OF**; **Seq.** por
  igualdade sobre o MENOR seq da OF), janelas de entrega
  (Atrasado, Hoje, Próx. 7/30 dias) e **período De → Até pela data de entrega do PEDIDO**
  (migração 014 — inclusivo nos dois limites, lados opcionais, combina em E com as
  janelas; pedido sem data fica de fora quando o período está ativo). A busca genérica
  casa o código do pedido, o cliente e a **descrição/item pai/família de qualquer item
  da OF** (a OF aparece se bater). Tudo mora na query
  string (link compartilhável, validado no client) e vira chip em "filtros ativos", com
  um filtro por chip e "Limpar filtros" para zerar tudo.
- **Ordenação por coluna em TODAS as listas** (043): padrão **server-side via URL** —
  o cabeçalho grava `?ordem=&direcao=`, o parser valida contra whitelist e a RPC ordena
  com `p_sort`/`p_sort_dir`. Nunca client-side: a paginação é server-side, então o sort
  acompanha a página.
  - **Fábrica 1** — colunas de grupo + processos (códigos do catálogo; MP = pior rank
    entre os pais, demais = pior rank agregado; default `seq` asc);
  - **Fábrica 2 / Gestão** — `Seq.`, **OF/OS**, **Cliente**, **Qtd.**, **Peso**, **Entrega**,
    **Atrasado** e colunas de processo; a **DP** (data de proposta) é calculada no banco
    via `add_business_days` (migração 043);
  - **Romaneio** (lista em `/romaneio`) — **Nº** (faixa), **Situação**, **uma coluna por
    processo da Fábrica 2** (049 — regra da tela F2: catálogo ativo menos a cadeia F1,
    **menos MP e KIT**; célula com **só o símbolo** da pior situação entre os **itens da
    carga**), OF/OS, Cliente, Saída, **Peso** (faixa — Σ da utilizada em KG da carga,
    050), **NF ind./devolução**;
    em `/romaneio/novo` o seletor em cascata
    (cliente → OFs do cliente, com filtro por digitação) substitui a tabela;
  Defaults preservados (zero mudança visual sem clique): F1 = `seq` asc; F2/Gestão = `seq`/
  `delivery_date` asc; Romaneio lista = nº desc.

- **Resumo com três números**: os cards **OFs**, **Atrasados** e
  **Expedição** ocupam duas colunas cada e reúnem contagem, **Qtd. total**
  e **Peso total** (soma do **peso total** — qtd × peso unit.,
  coluna derivada `total_weight_kg`, migrações 023 e 024):
  - **OFs** — nº de pedidos da lista filtrada inteira, em qualquer página (janelas da
    RPC `get_production_rows_by_order`, migração 025), com a soma das quantidades e
    dos pesos das OFs;
  - **Atrasados** (041 — antes era o KPI global do `get_production_stats`, migração 019)
    — **itens** das OFs filtradas com entrega vencida + expedição pendente: a MESMA
    RPC da lista devolve os totais sobre o conjunto filtrado inteiro (colunas
    `overdue_count`/`overdue_qty`/`overdue_weight`, janela antes da paginação);
  - **Expedição** (041 — antes o objeto `expedition` da mesma RPC global, migração 020)
    — **itens** das OFs filtradas com EXPEDIÇÃO **concluída** (colunas
    `expedition_count`/`expedition_qty`/`expedition_weight`).
  sem a lista Famílias (a quebra por TP saiu dos cards na 038).
  Os três números vêm da MESMA consulta da lista (migração 041), então
  **acompanham qualquer filtro** — a Fábrica 2 faz o mesmo com
  `get_production_rows`, com DUAS exceções calculadas **em memória** sobre o
  conjunto filtrado varrido: o card **Atrasados**, que segue a **data da
  coluna ACAB** (início previsto anterior a hoje **e** processo ainda não
  concluído), e o card **Acabamento** (065 — na Fábrica 2 substituiu o
  **Expedição**), que conta os itens com **ACAB concluído** e aplica
  `processo=ACAB&situacao=CONCLUIDO` no clique.
  Atenção às unidades: o card **OFs conta PEDIDOS** (a lista é por OF) e
  Atrasados / Expedição (Acabamento na Fábrica 2) contam **ITENS** (escopo dos
  antigos chips de entrega,
  que saíram junto com "Em produção" e "Concluídos"); os dois são clicáveis e aplicam
  o filtro correspondente na lista. Itens sem peso ou sem quantidade entram
  como 0.
- **Histórico**: toda mutação de produção gera linha em `production_events`;
  o histórico é somente inserção (nunca é apagado).

## Romaneio de expedição (migrações 042, 045, 046, 047, 048, 049 e 050)

- **O que é**: a tela `/romaneio` organiza a expedição **por OF** — monta a carga (itens +
  quantidades), auxilia a emissão da NF (registro dos números, a nota sai no emissor
  externo) e registra a **devolução de matéria-prima não utilizada**. Fluxo por romaneio
  (045/046 — o cenário de "simulação" saiu do produto):
  `ABERTO → CONFERIDO → CONFIRMADO` (+ `CANCELADO`, terminal).
- **Criação em /romaneio/novo**: o seletor em cascata mostra primeiro os **clientes com OFs
  disponíveis** e, ao escolher um, as **OFs daquele cliente** (filtro por digitação nos dois
  campos; OFs canceladas, sem itens raiz ou totalmente expedidas ficam de fora, e as OFs já
  com rascunho aparecem com o selo "Romaneio aberto"). A **data de saída é obrigatória**;
  "Listar itens" carrega os itens raiz da OF (com EXP e já expedido) e o usuário **marca as
  quantidades desta remessa**; "Confirmar romaneio" cria o romaneio **já com os itens**
  (status ABERTO) e abre a tela de detalhe. OF com rascunho existente vira "Abrir romaneio
  existente" (a data vigente do rascunho é preservada). Cada OF tem **no máximo UM romaneio
  em aberto** (índice único parcial `(order_id) WHERE status = 'ABERTO'`, migrações 045/046) e
  **múltiplos romaneios confirmados** (expedição parcial em cargas sucessivas). Em aberto
  dá para montar a carga mesmo com itens não concluídos — é rascunho.
- **Conferência como formulário** (048): a ação **Conferência** da lista abre
  `/romaneio/[id]/conferencia` — a folha **imprimível** (`window.print()`,
  estilos `print:`) virou **formulário**: checkbox de marcação por item, quantidade
  **recebida** da devolução (a **utilizada é derivada dos itens da carga** e não vira
  coluna na ficha — dela só sai o **Peso (kg)** de cada linha; na ficha só se informa a
  recebida) e observação do aceite. As listas da ficha **espelham as do detalhe** (itens
  com ✔ + Família, Item pai, Descrição, Qtd OF, Já expedida, Pendência, Nesta carga e
  Peso carga (kg) — sem as colunas de processo, que moram só no detalhe; devolução com
  Material, Unidade, Peso (kg), **Recebida** e o **Peso total da carga** ao pé). **Salvar
  rascunho**
  grava tudo
  sem mudar a situação (dá para pausar a conferência); **Marcar como conferida** grava e
  move para **CONFERIDO**, exigindo todos os itens marcados (RPC
  `save_romaneio_conference` — rascunho e concluir na MESMA transação; a marcação mora em
  `romaneio_items.conference_checked` e a `save_romaneio` a preserva ao editar os itens;
  os materiais são gravados em **upsert** pela chave descrição+unidade, migração **052** —
  uma linha da ficha que ainda não existisse no banco NASCE ali, em vez de ser ignorada em
  silêncio).
  Também dá para **imprimir em branco**, conferir no papel e lançar depois. Depois de
  CONFERIDO a ficha vira somente leitura (correção = cancelar e recriar) e os materiais do
  detalhe são somente leitura — o lançamento é na ficha.
- **Ações na LISTA** (`/romaneio`, na ordem do fluxo): **Conferência → Emitir NF → Abrir**.
  O botão **Emitir NF** só nasce em **CONFERIDO** e monta `RomaneioEmissionDialog` em modo
  **emit**: ao abrir ele chama `getRomaneioEmissionAction` (reusa `getRomaneioView` →
  `checkRomaneioConfirmation`, sem migration nova), mostra o **checklist "Para emitir,
  falta:"** e os campos **Nota de industrialização (obrigatória)** + **NF devolução (opcional)**; com
  tudo atendido grava as NFs (`saveRomaneioNfAction`) e emite (`confirmRomaneioAction`).
  Em **CONFIRMADO** o mesmo diálogo abre em modo **edit** ("NFs") para só ajustar os
  números. Tudo exige a capacidade `romaneio.edit` (a página passa `canEdit` para
  `RomaneioList`); **Conferência/Abrir** continuam para quem só lê.
- **Detalhe enxuto** (`/romaneio/[id]`): Situação (com timestamps do aceite/confirmado),
  Carga, Itens da carga e a devolução de matéria-prima — **sem** seção de conferência,
  **sem** seção de NFs e **sem** o botão/checklist de confirmação (tudo migrou para a
  lista). As ações que sobram são **Salvar / Excluir / Cancelar**. Itens, previsto,
  linhas e pesos da seção de matéria-prima se **atualizam sozinhos** ao alterar as
  quantidades dos itens (preview local — o Salvar grava e o refresh do servidor só
  confirma).
- **Confirmação** (RPC `confirm_romaneio`, validada NO BANCO): exige (1) romaneio em
  CONFERIDO, (2) OF não cancelada, (3) **nota de industrialização registrada**, (4) ao menos um item
  incluído, (5) **EXP = CONCLUIDO nos itens raiz INCLUÍDOS na carga** (itens fora do
  romaneio podem seguir em produção — 061) e (6) **Σ (este + já confirmados) ≤ quantidade
  do item**. Confirmar é o
  momento da **BAIXA**: as quantidades passam a contar como expedidas na pendência de
  expedição da OF. Os gates viram checklist no **diálogo Emitir NF da lista**
  (`checkRomaneioConfirmation`, espelho puro da RPC, em `lib/utils/romaneio.ts`).
- **Baixa derivada, cancelamento reversível**: a expedição **nunca decrementa
  `order_items.quantity`** (o campo é o PLANEJADO, lido por todos os relatórios de produção)
  — o expedido é **derivado a cada leitura** como Σ dos itens de romaneios CONFIRMADOS.
  Cancelar um CONFIRMADO o exclui do somatório e a pendência se restaura **sozinha** em todo
  o sistema, sem contador persistido que possa divergir.
- **Devolução de MP**: saldo = **recebida do cliente − utilizada na produção**, por material
  (descrição + unidade). A alocação do "previsto" a cada carga é **proporcional**
  (`ratio = qtd nesta carga ÷ qtd total do item raiz`, materiais do raiz e de todos os
  seus filhos × ratio — `allocateRomaneioMaterials`). A **UTILIZADA É DERIVADA** da mesma
  alocação (é o que a produção consumiu para ESTES itens): em ABERTO nasce igual ao
  alocado, muda junto com os itens e **não é digitável** — nem no detalhe nem na ficha;
  o único lançamento é a **RECEBIDA**, na ficha de conferência, e ela **nunca fica abaixo
  da utilizada** (no merge `received = max(gravado, usado)` e o saldo zera nesse caso).
  Linha gravada que **saiu da alocação** (item removido da carga) é mantida: previsto e
  utilizada zeram e a recebida vira tudo a devolver — nada se perde, nada inventa.
  A **NF de devolução** só entra com a nota de industrialização e todas as linhas com
  recebida/utilizada preenchidas.
  Em ABERTO o detalhe mostra o merge do alocado fresco com o já informado **e recalcula
  AO VIVO a cada tecla nas quantidades dos itens** (`previewRomaneioMaterials`, espelho
  cliente do serviço: a `RomaneioView` leva `allocationItems` + `storedMaterials` e o
  cliente refaz alocação+merge com o MESMO parser do salvamento — o que se vê é o que o
  Salvar grava, e o refresh do servidor só confirma); conferido/confirmado/cancelado o
  registro **congela** (só o gravado). O pé da tabela fecha com o **TOTAL DA CARGA**
  (soma das linhas visíveis de Previsto/Utilizada/Saldo — linha sem informação fica de
  fora e a célula sai "—") e a visão da **OF inteira** (Σ de todos os romaneios não
  cancelados) mora **só na nota abaixo**.
- **Peso da carga (050)**: **UMA fonte só** — o peso é a **Σ da coluna "Utilizada" nas
  linhas em unidade de PESO** (KG vale o valor; G ÷ 1000; `sumUsedWeightKg`), com o
  **peso dos itens** (Σ qtd × peso unitário) só como fallback quando a carga não tem
  NENHUMA linha em KG/G; sem nada de peso, "—". Esse número fecha **cabeçalho, tabela de
  materiais ("Peso total da carga"), tabela de itens raiz (rodapé da coluna "Peso carga
  (kg)") e a ficha** — `resolveRomaneioWeights` roda no servidor (`getRomaneioView`) e
  de novo no cliente a cada tecla. O **peso POR ITEM** é derivado dos materiais em KG
  da **subárvore** do item × razão (`allocateRomaneioItemWeightsKg` — mesma alocação do
  previsto; sem material em peso, volta ao qtd × peso unitário; item sem peso nenhum
  fica "—", conta 0). No **detalhe** a tabela de materiais **perdeu a coluna "Recebida
  do cliente"** (só Material, Unidade, Previsto, Utilizada e Saldo — a recebida continua
  vindo da ficha) e a listagem de peso **por item** saiu da tela: sobram **três
  totalizadores** — as linhas **Total da carga** e **Peso total da carga** no pé da
  tabela de materiais (e as duas compactas no mobile) e o **tfoot da tabela de itens
  raiz**, que fecha a coluna "Peso carga (kg)" com o **mesmo** peso total do cabeçalho.
  A **ficha** passou a **espelhar as listas do detalhe**: os itens saem com as mesmas
  colunas (✔ + Família, Item pai, Descrição, Qtd OF, Já expedida, Pendência, Nesta carga
  e Peso carga (kg) — sem as colunas de processo) e a devolução com Material, Unidade,
  Peso (kg), **Recebida** e o **Peso total da carga** ao pé; a `RomaneioItemsWeightTable`
  (listagem de peso **por item**) foi **removida** — não existe mais em nenhuma tela — e
  a ficha continua sendo o **único** lugar com a coluna recebida. A lista
  `/romaneio` (coluna **Peso** + filtro por faixa) e a exportação `.xlsx` usam o MESMO
  número, calculado na RPC pela migração **050** (`mat_weight`: Σ da utilizada em KG/G;
  sem linha em peso, regra antiga qtd × peso unitário, NULL se algum item não tem peso).
  Sem migração de dados: o valor antigo da lista só muda no **próximo Salvar** do
  romaneio (detalhe/ficha já mostram o derivado antes de gravar).
- **Exclusão × cancelamento**: ABERTO (antes da conferência) pode ser **excluído
  definitivamente** (RPC `delete_romaneio` — sem registro no histórico; o número não
  retorna); CONFERIDO/CONFIRMADO só **cancelam** (RPC `cancel_romaneio` — mantém o histórico
  e reverte a baixa derivada). Não há mais o bloqueio de cancelamento por nota de industrialização.
- **Escrita**: sempre pelas Server Actions de `lib/actions/romaneio.actions.ts` →
  serviço → RPCs transacionais `save_romaneio` / `save_romaneio_conference` /
  `confirm_romaneio` / `delete_romaneio` / `cancel_romaneio` (plpgsql `security invoker`,
  mesmas portas de escrita do padrão `replace_item_materials`/`apply_of_import`); gravação
  direta de NF por UPDATE no repositório. RLS ADMIN/GESTOR para escrita (operadores só leem).
- **Filtros em TODAS as colunas** (047 + 049): a lista `/romaneio` filtra por **busca genérica**
  (nº, OF/OS ou cliente), **Situação** (coluna própria com funil + ordenação), **uma coluna
  de processo da Fábrica 2 por vez** (049 — par `processo`+`procsituacao` na URL; `situacao`
  continua sendo a situação DO ROMANEIO; par incompleto é zerado no parser e o chip limpa os
  dois; **MP e KIT não têm coluna** na lista, então o parser também zera o par e o `ordem=`
  deles; no mobile, seletor de **Processo (F2)** + **Situação do processo**), **OF/OS** e
  **Cliente** (contém), **Saída** (período De → Até), **Nº** (faixa), **Peso** (faixa) e os
  dois números de **NF** (contém). Tudo mora na query string (`situacao`, `numerode/ate`,
  `pesode/ate`, `nfsaida`, `nfdev` — link compartilhável), volta para a página 1 ao aplicar
  e vira chip em "filtros ativos"; a barra de filtros do mobile tem os mesmos campos. As
  faixas são inclusivas com lados opcionais; o **Peso** (coluna e faixa, 050) é a **Σ da
  utilizada em unidade de peso** (KG/G) da carga — sem nenhuma linha em KG/G cai no
  qtd × peso unitário e, se algum item não tem peso, o peso fica **NULL e fica FORA do
  filtro de peso** (não conta como 0). Os filtros
  são aplicados pela RPC `get_romaneios_page` (assinatura nova — DROP da antiga é
  obrigatório, senão o PostgREST fica com duas homônimas) e, de forma idêntica, pela
  **`get_romaneio_summary`** (nova), que devolve **1 linha** com os cartões
  `total_count`/`open_count`/`conferred_count`/`confirmed_count`: `total_count`
  **respeita** a situação filtrada (bate com o total da lista paginada) e os três
  contadores são o **breakdown por situação que a IGNORA** (senão os outros dois
  cartões zerariam) — antes eram 3 contagens em PostgREST, que não alcançavam o filtro
  de peso agregado. Ver as migrações 047, 049 e 050.
  - **Ordenação por processo** (049): o `?ordem=` também aceita **código de processo** do
    catálogo exibido na lista (pior situação, `asc` = melhor primeiro; NAO_APLICAVEL fica
    de fora do rank mas vira valor na célula; chave ausente = "—"), validado em `processes`
    + `quote_literal` (padrão da 041) — fora do catálogo ou em **MP/KIT** (sem coluna)
    cai no default (nº desc).
- **Exportação**: `GET /api/export/romaneio` devolve a **lista filtrada inteira** (mesmas
  colunas da tela, inclusive **Peso** com a regra 050) e, com `?id=<uuid>`, o
  **documento do romaneio** (cabeçalho da carga,
  itens e devolução com o Σ da OF inteira — a coluna **"Peso carga (kg)"** usa o peso
  alocado por item, `loadWeightKg`) — botões em `/romaneio` e em `/romaneio/[id]`.
- **Conhecidos/v1 aceitos**: reimportar a OF (cascade) apaga as linhas do romaneio;
  confirmação simultânea de dois usuários na mesma OF não tem trava além do índice único de
  em aberto + o teto validado na RPC; materiais congelam ao conferir (edição posterior exige
  excluir/cancelar e recriar); não há controle de estoque — é um documento de expedição,
  não inventário.

## Gestão de usuários

- **Perfis** (5, desde a 055): `ADMIN`, `GESTOR`, `OPERADOR_F1`, `OPERADOR_F2`,
  `VISUALIZADOR` — o que cada um vê/edita está em `lib/auth/permissions.ts`;
  `users.manage` (criar, ativar/desativar, trocar perfil, gerar link) é exclusivo de
  `ADMIN`. **Menus por perfil** (capacidades `menu.*`): ADMIN vê tudo; GESTOR vê tudo
  **menos Configurações**; VISUALIZADOR vê **Gestão de OF, Fábrica 1 e Romaneio**;
  OPERADOR_F1 vê **apenas a Fábrica 1** (`menu.gestao` fica com ADMIN/GESTOR/VISUALIZADOR
  — o operador não vê o menu **nem entra por URL** na gestão, que segue guardada por
  `production.view`; a atualização de status dele acontece pela folha do processo em
  `/pedidos/[id]`, alcançável pelo link da OF na Fábrica 1); OPERADOR_F2 vê **apenas a
  Fábrica 2** (mesmo corte por URL, sem dashboard/RH/romaneio). **Fábrica 2**
  (`/fabrica-2`) fica com **ADMIN, GESTOR e OPERADOR_F2** — item de menu
  (`menu.fabrica2`) e página (`fabrica2.view`) negados aos demais. Dashboard, Processos e
  Configurações negam acesso direto por URL aos demais perfis; a **Importação não é mais
  item de menu** — o acesso ao assistente `/importacao` é pelo botão "Importar Excel" do
  cabeçalho da gestão de OF (guardado por `import.access`). O menu do usuário (nome
  na barra) reúne perfil, alterar senha, configurações (só ADMIN) e sair.
  **Romaneio** (`/romaneio`, capacidades `romaneio.view`/`romaneio.edit`/`menu.romaneio`):
  ADMIN e GESTOR criam, conferem e confirmam; VISUALIZADOR entra pelo menu em modo leitura;
  OPERADOR_F1 só consulta pela URL (sem item de menu); OPERADOR_F2 não acessa.
- **Criação com senha temporária** (Configurações > Novo usuário): a conta nasce
  confirmada no Auth com senha temporária de 12 caracteres (sem ambíguos, gerada por
  CSPRNG), exibida **uma única vez** com botão de copiar — o ADMIN entrega fora do app.
  O `must_change_password` (migração 012) obriga a troca na primeira entrada (banner
  fixo no painel, some após a troca). Nenhum e-mail é enviado nesse fluxo (funciona sem SMTP).
- **Ativação/desativação**: só existe desativar, **nunca excluir** (o histórico referencia
  o usuário e `production_events.user_id` é `ON DELETE RESTRICT`). `active = false` derruba
  o login **e** as sessões abertas (`getSessionUser` passa a devolver `null` na hora).
- **Proteções de servidor** (serviço + gatilho da migração 012): ninguém altera o próprio
  perfil/status; o último administrador **ativo** não é rebaixado nem desativado; colunas
  `role`/`active`/`email` só mudam por ADMIN (ou papel `super`/`bypassrls`), bloqueando a
  auto-promoção via API.
- **Redefinição de senha**:
  - autoatendimento no login ("Esqueci minha senha" → e-mail do Supabase, depende do
    **SMTP configurado** em Authentication > SMTP Settings);
  - fallback sem SMTP: o ADMIN gera um **link copiável** na tabela de usuários
    (`auth.admin.generateLink`) e entrega por canal seguro; o destino é
    `/redefinir-senha` nos dois casos;
  - qualquer perfil troca a própria senha pelo menu do topo (ícone de chave).

## Segurança

- **RLS sempre ativa** — a aplicação lê e escreve dados operacionais apenas com o cliente
  anon + RLS. A `SUPABASE_SERVICE_ROLE_KEY` é usada **só** em `lib/supabase/admin.ts`
  (server-only) para o Auth admin de gestão de usuários: criar conta, listar último acesso
  e gerar link de recuperação — sempre atrás de `requireCapability("users.manage")`, e
  nunca importada por componente React.
- Toda escrita passa por **Server Actions → serviço → repositório**, com verificação de
  capacidade (`ADMIN`, `GESTOR`, `OPERADOR_F1`, `OPERADOR_F2`, `VISUALIZADOR`) antes de tocar no banco.
- Upload com validação de extensão/MIME/tamanho (20 MB), parsing apenas no servidor,
  sem execução de macros/fórmulas.

## Limpar a base para reimportar/testar

Para zerar o movimento (reimportar planilhas do zero ou testar o fluxo completo de
pedidos manuais — quantidades, pesos etc.) existe o script manual
`supabase/clear_data.sql`:

```bash
psql "$SUPABASE_DB_URL" -f supabase/clear_data.sql
# ou: colar o conteúdo no SQL Editor do Supabase
```

- **Apaga** (irreversível): pedidos (`orders`) e, em cascata, itens filhos,
  matérias-primas, processos de produção e eventos; além do histórico de importação
  (`import_batches` → `import_errors`).
- **Preserva**: usuários (`profiles`), catálogo de processos (`processes`), RLS e RPCs.
- É **manual por design** (fora de `migrations/`, como o `seed_demo.sql`) — rode no
  banco de desenvolvimento para testar; em produção só quando for de fato zerar o
  movimento. Em ambos os casos, aponte `SUPABASE_DB_URL`/projeto para o banco alvo.
- Depois da limpeza, refaça as importações e crie pedidos novos pela UI (ou rode
  `supabase/seed_demo.sql` para o demo de volta). Testado em `tests/clear_data.test.ts`.

## Recebimento de MP por NOTA DE ENTRADA (migração 059)

A tela **`/recebimento-mp`** passou a ser **por MATÉRIA-PRIMA**, e não mais por item
filho. A unidade da tela e a unidade da verdade são a mesma:

- uma **linha por material** da OF (os itens que consomem o mesmo material somam
  numa linha só), com **UM**, **Peso total** (somado) e **Saldo** (o que falta);
- o registro é uma **NOTA DE ENTRADA** — **nº** (digitado) + **data** — com o peso
  recebido de cada material da nota;
- **n notas** por OF: os recebimentos parciais somam entre si (o saldo cai a cada
  nota).

O grão do banco mudou junto: `mp_receipts` virou o **cabeçalho da nota**
(`entry_number`, `entry_date`) e a nova tabela **`mp_receipt_materials`** guarda o
peso de cada material da nota (a antiga `mp_receipt_items`, por item, foi
convertida e removida).

**O espelho por ITEM (a coluna MP das telas) continua funcionando** — é ele que
libera a produção — mas passa a ser **derivado do material** pelo
**preenchimento sequencial**: o material recebido vai cobrindo os itens na ordem de
produção (seq do grupo, seq do item, código). Item coberto por completo = verde
(`CONCLUIDO`); parcial = amarelo; nada = estado padrão. Assim dá para começar a
produzir com parte do material.

- Item **sem material em peso** cai num grupo **sintético** (a própria descrição do
  item, em KG) com o peso planejado dele — ele continua sendo recebível.
- Os campos de peso **começam zerados (0)**: a nota leva só o que foi digitado (material
  sem valor não entra no registro e não aparece no histórico). Não há preenchimento
  automático do saldo — o usuário digita quanto chegou.
- A data efetiva da célula MP ("recebida em DD/MM") é a **data da nota que cobriu
  o material**.
- Toda a agregação fica no **Postgres** (`mp_order_materials`,
  `mp_order_material_allocation`) — o app não recalcula peso.

```sql
-- Materiais da OF (o que a tela mostra)
select * from public.mp_order_materials('<uuid da OF>');
```

## Material FORA DA OF na nota de entrada (migração 060)

A mesma nota de entrada aceita, **de forma opcional**, uma lista de **material fora da
OF** — matéria-prima que chegou mas não pertence à OF em conferência. Cada linha tem
**descrição + unidade de medida + quantidade** (a UM é a lista do projeto: kg, g, m,
m², m³, l, un, cx, sc).

- A lista fica num bloco próprio abaixo dos materiais da OF, com **"Adicionar item fora
  da OF"**; o usuário só a usa quando precisa.
- A nota pode ter **só materiais da OF**, **só itens fora da OF** ou **os dois** — mas
  não pode ficar vazia.
- É **só registro**: o item livre **não** entra em `mp_order_materials`,
  `mp_order_material_plan` nem `mp_order_material_allocation`. Ele **não mexe no saldo**
  da OF nem no **espelho da coluna MP** (o portão da produção) — serve de rastro do que
  entrou, e aparece na coluna **"Fora da OF"** do histórico.
- No banco, a tabela **`mp_receipt_free_items`** guarda as linhas da nota (chave
  normalizada = descrição + unidade, sem repetir o mesmo item na mesma nota). Excluir a
  nota apaga os itens livres em cascata.
- A RPC `save_mp_receipt` ganhou o 6º parâmetro `p_free_items` (default `[]`); o
  overload antigo de 5 parâmetros foi removido.

## Recebimento de MP sem timeout (migração 116)

Em OFs grandes a RPC `save_mp_receipt` podia ser cancelada pelo `statement_timeout`
do Postgres (SQLSTATE 57014). O custo vinha de trabalho repetido:

- `mp_order_material_plan(p_order_id)` era reconstruído **para cada material** da nota
  só para validar se a chave pertence à OF (até 500 vezes); `update_mp_receipt` tinha o
  mesmo defeito;
- o plano usava subconsultas correlacionadas por item (`parent_code` e `group_seq`);
- `mp_receipt_sync_order` reconstruía o plano mais **duas** vezes (alocação e datas
  efetivas) e aplicava o espelho **item a item** (`SELECT` + `UPDATE`/`INSERT` por item).

A partir da 116:

- o plano é carregado **uma vez** no save/update e a validação por linha é uma busca
  O(1) num mapa `jsonb` de chaves;
- `mp_order_material_plan` calcula `group_seq` numa **única agregação** e `parent_code`
  por LEFT JOIN — mesma saída e mesma ordem de `fill_seq` (nada muda na distribuição);
- o espelho é recalculado com o plano carregado uma vez e aplicado **em lote** por fase
  (itens elegíveis e depois pais, como na 059);
- o recálculo é serializado **por OF** com `pg_advisory_xact_lock` transacional: duas
  notas concorrentes na mesma OF não calculam sobre snapshots diferentes;
- `production_events` continua sendo gravado **somente** quando status ou quantidade
  mudam (o planejado sozinho não gera evento).

Coberto por `tests/mp-receipt.test.ts` (OF com 120 itens, recebimento parcial, agregado
do pai, eventos e edição da nota).

## Importação de OF grande sem timeout (migração 118)

O PDF real da OF 2627-CA-7 (**122 pais + 364 filhos = 486 itens** e 6.804 linhas de
processo) era cancelado pelo `statement_timeout` do Postgres (SQLSTATE 57014) na
gravação: a RPC `apply_of_import` percorria o plano **item a item** (SELECT/INSERT/
UPDATE/DELETE por pai, filho e material) e recriava a cadeia de `production_processes`
por item.

A partir da 118 a RPC mantém a **mesma assinatura, formato de plano, regras
(028/030/032/034/040) e resultado**, mas grava em lote:

- **pais e filhos**: `INSERT ... SELECT` só dos ausentes + `UPDATE ... FROM` apenas dos
  que já existiam (o que nasce já entra com os valores do arquivo, como no laço antigo);
- **processos**: um único `INSERT ... SELECT` por OF, com o status calculado pelo
  prefixo da matéria-prima de cada item;
- **materiais**: `DELETE` em lote + `INSERT ... SELECT`;
- **itens que sumiram do arquivo**: um único `DELETE` final (como antes).

O progresso existente continua intocado (status/OP do item, processos já concluídos) e a
importação segue **atômica**: uma falha reverte tudo. A gravação da MESMA OF é
serializada com `pg_advisory_xact_lock` (mesma estratégia da 116) — duas importações
concorrentes não criam itens duplicados (não há unique em `(order_id, parent_item)`).
A função também fixa `statement_timeout = '60s'` **só para ela** (recurso documentado
pelo Supabase): a role `authenticated` corta qualquer statement em 8 s, e a gravação da
OF inteira é um único comando em lote — as demais consultas seguem com o limite normal.
Código de item vazio passa a ser recusado: antes cada reimportação inseria outra linha com
`parent_item` nulo (o `=` nunca casa com NULL). Coberto por
`tests/import-of-timeout.test.ts` (480 itens sintéticos, reimportação sem duplicar,
preservação de progresso e rollback). No banco de teste (PGlite, 486 itens) a
reimportação caiu de ~2,7 s para ~1,2 s e a criação de ~7,1 s para ~5,8 s.
Rollback: `supabase/rollback_118_import_of_timeout.sql` restaura a definição da 071.

## Peso concluído: MP pelas notas de entrada (migração 080)

O painel **Peso concluído por processo** do dashboard (`get_completed_weight_stats`)
calcula os processos normais como `quantidade concluída × peso unitário`. O **MP é a
exceção**: no espelho, a quantidade concluída **já é o peso recebido em kg** — multiplicá-la
pelo peso unitário elevava o recebimento ao quadrado (uma nota de 30,54 kg aparecia como
932,69 kg) e a data ainda voltava um dia.

A partir da 080:

- a coluna **MP** soma `mp_receipt_materials.quantity_kg` das notas de `mp_receipts`,
  agrupadas por **`entry_date`** — os mesmos números de `/recebimento-mp`;
- a data da célula é a **data da nota**, sem conversão de fuso;
- MP não tem peças: `quantity` fica **0** e a coluna "Peças" da exportação sai como "—";
  `cells` conta as linhas de material da nota e `items`, as OFs;
- nota **parcial aparece mesmo com o espelho pendente**, e item fora da OF
  (`mp_receipt_free_items`) continua fora do painel (não tem OF/família);
- o espelho (`mp_receipt_apply`) passa a gravar ao **meio-dia UTC** da data da nota, e a
  migração move para 12:00 UTC as linhas antigas gravadas exatamente à meia-noite UTC.

A soma das células do dia é igual ao total do processo, e a soma dos processos é igual ao
total do período (coberto por `tests/completed-weight-stats.test.ts`).

## Recuperar as marcas de MP perdidas na 057 (migração 058)

A migração **057** (§7, "backfill silêncioso") recalculou a célula MP dos itens
**PAIS** a partir dos recibos — que estavam vazios — e **zerou** as marcas de
"matéria-prima recebida" que o usuário havia feito à mão na Gestão de OF. Como o
backfill não grava `production_events`, a marcação sumiu sem rastro no banco (a
célula MP das listas e o status derivado da OF foram junto).

A migração **058** traz a recuperação. Ela lê as marcas do **histórico**
(`production_events`) e devolve o dado na forma **nova** — **recibos** — que é a
única forma de a célula ficar verde de novo (mexer direto em
`production_processes` seria apagado no próximo recebimento da OF).

```sql
-- 1) relatório (não grava nada) — rode antes de aplicar
select public.mp_receipt_recover_legacy(true);

-- 2) aplicar
select public.mp_receipt_recover_legacy(false);

-- 2b) aplicar só uma OF (recomendado em produção: 25 OFs, ~3.200 marcas)
select public.mp_receipt_recover_legacy(false, 'todas', '<uuid da OF>');
```

- **Escopo**: `'todas'` (padrão) restaura todas as marcas; `'manual'` só as
  feitas à mão na Gestão de OF (as de cascata — `Concluído automaticamente ao
  concluir X` — vinham da regra 62 antiga, em que o MP era pré-requisito de todo
  processo e era concluído junto).
- **Como vira recibo**: um item marcado vira **nota de entrada** dos **materiais**
  dos filhos (o verde do pai é o agregado deles — 057/059); o kg é o **saldo** que
  falta (planejado − recebido; o peso do próprio item quando ele não tem material
  cadastrado). Uma nota por (OF, data da marcação), com a **data original**
  preservada (a lista mostra "recebida em DD/MM").
- **O que a 058 restaura**: a data **EFETIVA** do recebimento ("recebida em
  DD/MM" na coluna MP). A data **PREVISTA** (a janela do processo — quando a
  matéria-prima deveria ter chegado) **não precisa** de restauração: ela nunca
  foi gravada no banco, é **derivada a cada leitura** a partir da data de
  entrega (`computeProcessSchedule`). Por isso ela nunca se perdeu na 057 — o
  que faltava era exibi-la na coluna MP da Gestão de OF, corrigido agora
  (desktop e card mobile).
- **Idempotente**: o saldo é calculado sobre o que já foi recebido — rodar de
  novo não duplica nada. Itens que já têm recibo do fluxo novo ficam de fora
  (o fluxo novo é a fonte da verdade atual).
- **Rollback**: `select public.mp_receipt_rollback_legacy();` (ou
  `psql "$SUPABASE_DB_URL" -f supabase/rollback_058_mp_receipt.sql`) apaga os
  recibos da recuperação e restaura as células do backup
  (`mp_recovery_backup_058`). O histórico de eventos é append-only e fica como
  está.
- Aplicar a migration **058** cria as tabelas de auditoria e as funções — a
  recuperação em si **só roda quando você chamar** a função.

## Deploy (Vercel)

1. Push do repositório para o GitHub.
2. Import do projeto em [vercel.com](https://vercel.com) (framework: Next.js).
3. Variáveis de ambiente no Vercel:
   `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`.
4. Redirecionamentos de auth: em **Supabase > Authentication > URL Configuration**, informe
   a URL do site (ex.: `https://seu-app.vercel.app`).
5. Deploy — migrations são aplicadas no Supabase, não na Vercel.
