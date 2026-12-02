-- ===========================================================================
-- 0011 — Comissao e desconto de cupom entram no resultado
--
-- Ate aqui o cupom existia mas nao aparecia na conta do lucro, e eram DOIS
-- erros, os dois inflando o resultado:
--
--   1. A comissao nao era custo em lugar nenhum. O dinheiro que vai para o
--      influenciador simplesmente sumia da conta.
--
--   2. O faturamento e somado dos itens (qtd x preco_unit), que e o valor
--      CHEIO. Os 10% de desconto nunca eram subtraidos, entao o painel
--      registrava uma receita que nunca entrou.
--
-- Exemplo real, pedido BB45755392: R$ 144,90 contabilizados como receita
-- integral, zero de comissao. O certo e R$ 144,90 menos o que se deve ao
-- Matheus — e, se o desconto tivesse sido aplicado, menos os 10%.
--
-- -------------------------------------------------------------------------
-- COMISSAO DEVIDA x COMISSAO PAGA
-- -------------------------------------------------------------------------
-- Para o LUCRO, a comissao e custo no momento da venda: foi ali que a
-- obrigacao nasceu.
--
-- Para o CAIXA, ela so sai quando e paga. Por isso a tabela de pagamentos:
-- sem ela, a sugestao de retirada teria que reservar toda a comissao desde
-- sempre, e depois do primeiro acerto o numero ficaria errado para sempre.
--
-- A fn_sugestao_retirada passa a reservar apenas a comissao EM ABERTO, junto
-- das contas a pagar. Dinheiro que ja tem dono nao entra na retirada.
-- ===========================================================================


-- ---------------------------------------------------------------------------
-- 0. Rede de seguranca: garante as colunas da 0007 caso ela nao tenha rodado.
--    "if not exists" torna isso inofensivo se ela ja rodou.
-- ---------------------------------------------------------------------------
alter table public.retiradas_socios
  add column if not exists cancelada        boolean not null default false,
  add column if not exists cancelada_em     timestamptz,
  add column if not exists cancelada_motivo text;


-- ---------------------------------------------------------------------------
-- 1. Pagamentos de comissao
-- ---------------------------------------------------------------------------
create table if not exists public.comissao_pagamentos (
  id             bigint generated always as identity primary key,
  cupom_id       bigint        not null references public.cupons(id),
  valor          numeric(10,2) not null check (valor > 0),
  periodo_inicio date,
  periodo_fim    date,
  data_pagamento date          not null default current_date,
  observacao     text,
  criado_em      timestamptz   not null default now()
);

create index if not exists comissao_pagamentos_cupom on public.comissao_pagamentos (cupom_id);

comment on table public.comissao_pagamentos is
  'Cada acerto feito com um influenciador. O que esta aqui sai da comissao em aberto.';


-- ---------------------------------------------------------------------------
-- 2. v_comissoes agora separa devido, pago e em aberto
-- ---------------------------------------------------------------------------
-- Regra 4 do CLAUDE.md: trocar a lista de colunas de uma view exige DROP antes.
-- "create or replace view" so aceita acrescentar coluna no fim; aqui as duas
-- novas entram no meio, e o Postgres recusa com
-- "cannot change name of view column".
drop view if exists public.v_comissoes;

create view public.v_comissoes as
with venda as (
  select p.cupom_id,
         count(*)                           as pedidos,
         coalesce(sum(p.total), 0)          as faturamento,
         coalesce(sum(p.desconto_valor), 0) as desconto_dado,
         coalesce(sum(p.comissao_valor), 0) as comissao_total,
         max(p.criado_em)                   as ultima_venda
    from pedidos p
   where p.cupom_id is not null
     and p.status in ('pago_declarado','confirmado','enviado','entregue')
   group by p.cupom_id
), pago as (
  select cupom_id,
         coalesce(sum(valor), 0) as comissao_paga,
         max(data_pagamento)     as ultimo_pagamento
    from comissao_pagamentos
   group by cupom_id
)
select c.id                                            as cupom_id,
       public.fn_norm_cupom(c.codigo)                  as codigo,
       c.influenciador,
       c.contato,
       c.ativo,
       coalesce(v.pedidos, 0)                          as pedidos,
       coalesce(v.faturamento, 0)                      as faturamento,
       coalesce(v.desconto_dado, 0)                    as desconto_dado,
       coalesce(v.comissao_total, 0)                   as comissao_total,
       coalesce(g.comissao_paga, 0)                    as comissao_paga,
       coalesce(v.comissao_total, 0)
         - coalesce(g.comissao_paga, 0)                as comissao_aberta,
       v.ultima_venda,
       g.ultimo_pagamento
  from cupons c
  left join venda v on v.cupom_id = c.id
  left join pago  g on g.cupom_id = c.id;

comment on view public.v_comissoes is
  'Devido, pago e em aberto por influenciador. So venda confirmada gera comissao.';


-- ---------------------------------------------------------------------------
-- 3. fn_dashboard — desconto sai da receita, comissao vira custo
--
-- Copia da versao em producao. As unicas mudancas sao as marcadas com 0011.
-- ---------------------------------------------------------------------------
-- Regra 4 do CLAUDE.md: DROP antes do CREATE. Nao da para confiar que o nome
-- dos parametros em producao e identico ao desta copia; se divergir, o
-- "create or replace" falha com "cannot change name of input parameter".
-- Os grants sao reaplicados no fim desta migracao.
drop function if exists public.fn_dashboard(date, date);

create function public.fn_dashboard(p_inicio date, p_fim date)
 returns json
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare v_fat numeric:=0; v_cmv numeric:=0; v_pares int:=0; v_num int:=0;
  v_desp numeric:=0; v_ativ numeric:=0; v_ret numeric:=0; v_est_c numeric:=0; v_est_p numeric:=0;
  v_apagar numeric:=0; v_venc numeric:=0; v_v7 numeric:=0; v_v30 numeric:=0; v_pago numeric:=0;
  v_compra_vendidos numeric:=0; v_compra_estoque numeric:=0;
  v_taxas numeric:=0; v_liq numeric:=0;
  v_desc_cupom numeric:=0; v_comissao numeric:=0;   -- 0011
begin
  with validas as (
    select * from pedidos where status in ('pago_declarado','confirmado','enviado','entregue')
       and criado_em::date between p_inicio and p_fim
  ), itens as (
    select (i->>'cod') as cod, (i->>'qtd')::int as qtd, (i->>'preco_unit')::numeric as preco
    from validas p, jsonb_array_elements(p.itens) i
  )
  select coalesce(sum(it.qtd*it.preco),0),
         coalesce(sum(it.qtd*(coalesce(pr.custo_produto,0)+coalesce(pr.custo_frete,0)+coalesce(pr.custo_embalagem,0))),0),
         coalesce(sum(it.qtd),0),
         coalesce(sum(it.qtd*coalesce(pr.custo_produto,0)),0)
    into v_fat, v_cmv, v_pares, v_compra_vendidos
    from itens it left join produtos pr on pr.cod = it.cod;

  -- Taxa retida pela InfinitePay nas vendas do periodo.
  select coalesce(sum(taxa_valor),0) into v_taxas
    from pedidos
   where status in ('pago_declarado','confirmado','enviado','entregue')
     and criado_em::date between p_inicio and p_fim;

  -- 0011: desconto de cupom e comissao do periodo.
  -- O desconto sai da receita porque o faturamento acima e somado dos itens,
  -- a preco cheio: esse dinheiro nunca entrou.
  select coalesce(sum(desconto_valor),0), coalesce(sum(comissao_valor),0)
    into v_desc_cupom, v_comissao
    from pedidos
   where status in ('pago_declarado','confirmado','enviado','entregue')
     and criado_em::date between p_inicio and p_fim;

  -- Faturamento que de fato entra: produtos, menos a taxa do cartao,
  -- menos o desconto concedido no cupom.
  v_liq := v_fat - v_taxas - v_desc_cupom;   -- 0011

  select count(*) into v_num from pedidos where status in ('pago_declarado','confirmado','enviado','entregue') and criado_em::date between p_inicio and p_fim;
  select coalesce(sum(valor),0) into v_desp from despesas where data between p_inicio and p_fim;
  select coalesce(sum(valor_pago),0) into v_ativ from ativacoes where data between p_inicio and p_fim;
  v_ativ := v_ativ + coalesce((select sum(ai.quantidade*(coalesce(pr.custo_produto,0)+coalesce(pr.custo_frete,0)+coalesce(pr.custo_embalagem,0)))
     from ativacao_itens ai join ativacoes a on a.id=ai.ativacao_id join produtos pr on pr.id=ai.produto_id
     where a.data between p_inicio and p_fim),0);
  select coalesce(sum(valor),0) into v_ret from retiradas_socios
   where data between p_inicio and p_fim and not coalesce(cancelada,false);
  select coalesce(sum(tot.qtd*(coalesce(p.custo_produto,0)+coalesce(p.custo_frete,0)+coalesce(p.custo_embalagem,0))),0),
         coalesce(sum(tot.qtd*p.preco),0),
         coalesce(sum(tot.qtd*coalesce(p.custo_produto,0)),0)
    into v_est_c, v_est_p, v_compra_estoque
    from produtos p, lateral (select coalesce(sum(v::int),0) as qtd from jsonb_each_text(p.estoque) e(k,v)) tot where p.ativo;
  select coalesce(sum(valor),0) into v_apagar from contas_pagar where status='pendente';
  select coalesce(sum(valor),0) into v_venc from contas_pagar where status='pendente' and data_vencimento < current_date;
  select coalesce(sum(valor),0) into v_v7 from contas_pagar where status='pendente' and data_vencimento between current_date and current_date+7;
  select coalesce(sum(valor),0) into v_v30 from contas_pagar where status='pendente' and data_vencimento between current_date and current_date+30;
  select coalesce(sum(valor),0) into v_pago from contas_pagar where status='pago' and data_pagamento between p_inicio and p_fim;

  return json_build_object('faturamento',v_liq,'faturamento_bruto',v_fat,'taxas_cartao',v_taxas,
    'desconto_cupom',v_desc_cupom,'comissao',v_comissao,
    'cmv',v_cmv,'lucro_bruto',v_liq-v_cmv,
    'despesas',v_desp,'ativacoes',v_ativ,'retiradas',v_ret,
    'lucro_geral',v_liq-v_cmv-v_desp-v_ativ-v_comissao,
    'qtd_vendida',v_pares,'num_vendas',v_num,'ticket_medio',case when v_num>0 then round(v_liq/v_num,2) else 0 end,
    'estoque_custo',v_est_c,'estoque_potencial',v_est_p,'mercadoria_transito',0,
    'compra_vendidos',v_compra_vendidos,'compra_estoque',v_compra_estoque,
    'lucro_total',v_liq-v_compra_vendidos-v_compra_estoque-v_comissao,
    'total_a_pagar',v_apagar,'total_vencido',v_venc,'vence_7',v_v7,'vence_30',v_v30,'total_pago',v_pago);
end $function$;


-- ---------------------------------------------------------------------------
-- 4. fn_sugestao_retirada — comissao em aberto fica reservada no caixa
-- ---------------------------------------------------------------------------
drop function if exists public.fn_sugestao_retirada(numeric, numeric, numeric);

create function public.fn_sugestao_retirada(p_pct_lucro numeric default 50, p_pct_reserva numeric default 15, p_saldo_real numeric default null::numeric)
 returns json
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  v_tudo json; v_30 json;
  v_entradas numeric; v_pago_forn numeric; v_desp numeric; v_ativ numeric; v_ret numeric;
  v_caixa_est numeric; v_caixa numeric;
  v_pend numeric; v_fat30 numeric; v_lucro30 numeric; v_ret30 numeric;
  v_reserva numeric; v_manter numeric; v_livre numeric; v_teto numeric; v_sug numeric;
  v_repo numeric;
  v_com_paga numeric; v_com_aberta numeric;   -- 0011
begin
  v_tudo := fn_dashboard('2000-01-01'::date, current_date);
  v_30   := fn_dashboard(current_date - 29, current_date);

  v_entradas  := coalesce((v_tudo->>'faturamento')::numeric, 0);
  select coalesce(sum(valor),0) into v_pago_forn from contas_pagar where status = 'pago';
  select coalesce(sum(valor),0) into v_desp from despesas where data <= current_date;
  select coalesce(sum(valor_pago),0) into v_ativ from ativacoes where data <= current_date;
  select coalesce(sum(valor),0) into v_ret from retiradas_socios
   where data <= current_date and not coalesce(cancelada,false);

  -- 0011: comissao ja paga saiu do caixa; a em aberto ainda vai sair.
  select coalesce(sum(valor),0) into v_com_paga from comissao_pagamentos;
  select coalesce(sum(comissao_aberta),0) into v_com_aberta from v_comissoes;

  v_caixa_est := v_entradas - v_pago_forn - v_desp - v_ativ - v_ret - v_com_paga;   -- 0011
  v_caixa     := coalesce(p_saldo_real, v_caixa_est);

  select coalesce(sum(valor),0) into v_pend from contas_pagar where status = 'pendente';
  v_fat30   := coalesce((v_30->>'faturamento')::numeric, 0);
  v_lucro30 := coalesce((v_30->>'lucro_geral')::numeric, 0);
  select coalesce(sum(valor),0) into v_ret30 from retiradas_socios
   where data between current_date - 29 and current_date and not coalesce(cancelada,false);

  select coalesce(sum(custo_sugestao) filter (where sugestao > 0),0) into v_repo
    from fn_reposicao(30, 30);

  v_reserva := round(v_fat30 * p_pct_reserva / 100, 2);
  -- 0011: comissao em aberto tem dono. Nao entra na retirada.
  v_manter  := v_pend + v_reserva + v_com_aberta;
  v_livre   := v_caixa - v_manter;
  v_teto    := greatest(0, round(v_lucro30 * p_pct_lucro / 100, 2) - v_ret30);
  v_sug     := floor(greatest(0, least(v_livre, v_teto)) / 10) * 10;

  return json_build_object(
    'entradas', v_entradas, 'pago_fornecedores', v_pago_forn, 'despesas', v_desp,
    'ativacoes', v_ativ, 'retiradas', v_ret,
    'comissao_paga', v_com_paga, 'comissao_aberta', v_com_aberta,
    'caixa_estimado', round(v_caixa_est,2), 'caixa', round(v_caixa,2),
    'usou_saldo_real', p_saldo_real is not null,
    'contas_pendentes', v_pend, 'reserva_seguranca', v_reserva,
    'manter_no_caixa', round(v_manter,2), 'livre', round(v_livre,2),
    'faturamento_30d', v_fat30, 'lucro_30d', v_lucro30, 'retirado_30d', v_ret30,
    'teto_lucro', v_teto, 'sugestao', v_sug,
    'caixa_apos_retirada', round(v_caixa - v_sug, 2),
    'reposicao_30d', v_repo,
    'pct_lucro', p_pct_lucro, 'pct_reserva', p_pct_reserva);
end $function$;


-- ---------------------------------------------------------------------------
-- 5. Permissoes — licao 3
-- ---------------------------------------------------------------------------
alter table public.comissao_pagamentos enable row level security;
drop policy if exists comissao_pag_auth on public.comissao_pagamentos;
create policy comissao_pag_auth on public.comissao_pagamentos
  for all to authenticated using (true) with check (true);

revoke all on public.comissao_pagamentos from public, anon;
grant  all on public.comissao_pagamentos to authenticated, service_role;

revoke all    on public.v_comissoes from public, anon;
grant  select on public.v_comissoes to authenticated, service_role;

revoke execute on function public.fn_dashboard(date, date) from public, anon;
grant  execute on function public.fn_dashboard(date, date) to authenticated, service_role;

revoke execute on function public.fn_sugestao_retirada(numeric, numeric, numeric) from public, anon;
grant  execute on function public.fn_sugestao_retirada(numeric, numeric, numeric) to authenticated, service_role;
