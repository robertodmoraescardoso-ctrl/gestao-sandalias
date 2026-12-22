-- ===========================================================================
-- 0014 — Cupom NATAL, 20% ate 25/12, sem comissao a pagar
--
-- -------------------------------------------------------------------------
-- O PROBLEMA QUE ESTA MIGRACAO RESOLVE JUNTO, E POR QUE ELE EXISTE
-- -------------------------------------------------------------------------
-- A tabela cupons nasceu na 0008 para influenciador: quem divulga ganha
-- comissao por par vendido. A comissao vem de comissao_produto, que tem valor
-- para TODOS os produtos (R$ 8,00 ou R$ 10,00, definidos em 01/12/2026), e a
-- criar_pedido credita assim:
--
--     if v_cupom_id is not null then
--       v_comissao := v_comissao + (coalesce(
--         (select valor from comissao_produto where produto_id = v_prod.id), 0) * v_qtd);
--     end if;
--
-- Repare: a unica condicao e "tem cupom". A funcao nao pergunta se o cupom e
-- de influenciador ou da propria loja. Entao um cupom de campanha como o
-- NATAL geraria comissao do mesmo jeito — para ninguem.
--
-- O estrago nao seria na loja, seria nos numeros:
--   - fn_dashboard trata comissao como custo (0011). O lucro apareceria
--     R$ 8 a R$ 10 menor por par vendido, sem ninguem ter recebido nada.
--   - v_comissao_por_influenciador listaria "comissao em aberto" no nome da
--     campanha, como se houvesse divida.
--   - fn_sugestao_retirada reserva caixa para comissao em aberto, entao ela
--     mandaria segurar dinheiro que nao e de ninguem.
--
-- Num par de R$ 69,00 isso soma R$ 13,80 de desconto real mais R$ 10,00 de
-- comissao fantasma: o painel mostraria R$ 23,80 saindo de uma venda onde so
-- sairam R$ 13,80.
--
-- -------------------------------------------------------------------------
-- POR QUE UM GATILHO E NAO UM CREATE OR REPLACE NA criar_pedido
-- -------------------------------------------------------------------------
-- O certo seria a criar_pedido perguntar pelo cupom antes de creditar. Mas
-- trocar a criar_pedido exige reescrever a funcao inteira, e a unica fonte
-- que eu tenho dela e o arquivo 0008 — que, como diz o CLAUDE.md, nao
-- descreve necessariamente o banco de hoje. Reescrever por cima do que esta
-- no arquivo apagaria qualquer ajuste feito a mao no SQL Editor desde
-- setembro, inclusive na parte de estoque e de travamento de linha.
--
-- Entao a correcao entra por fora, como gatilho BEFORE na tabela pedidos: a
-- criar_pedido continua calculando o que calcula hoje, e o gatilho zera a
-- comissao quando o cupom e de campanha. Aditivo, pequeno, e nao encosta na
-- funcao que baixa estoque.
--
-- CUSTO: nenhum. RISCO: baixo — o gatilho so escreve em new.comissao_valor,
-- e so quando o cupom estiver marcado como gera_comissao = false. Cupom de
-- influenciador (MATHEUS) nasce com gera_comissao = true e nao muda nada.
-- ===========================================================================


-- ---------------------------------------------------------------------------
-- 1. Marca no cupom: este paga comissao a alguem, ou e campanha da loja?
-- ---------------------------------------------------------------------------
alter table public.cupons
  add column if not exists gera_comissao boolean not null default true;

comment on column public.cupons.gera_comissao is
  'Verdadeiro = cupom de influenciador, acumula comissao. Falso = campanha da propria loja, ninguem recebe.';


-- ---------------------------------------------------------------------------
-- 2. Gatilho que zera a comissao de cupom de campanha
--
-- security definer porque le a tabela cupons, que tem RLS so para
-- authenticated: sem isso o gatilho falharia quando a loja (anon, por dentro
-- da criar_pedido) gravasse o pedido.
-- ---------------------------------------------------------------------------
create or replace function public.trg_pedido_comissao()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
begin
  if new.cupom_id is not null
     and not coalesce((select c.gera_comissao from public.cupons c where c.id = new.cupom_id), true)
  then
    new.comissao_valor := 0;
  end if;
  return new;
end;
$function$;

drop trigger if exists pedido_comissao on public.pedidos;
create trigger pedido_comissao
  before insert or update on public.pedidos
  for each row execute function public.trg_pedido_comissao();


-- ---------------------------------------------------------------------------
-- 3. O cupom NATAL
--
-- validade e o ultimo dia valido, inclusive (comentario da 0008). 25/12 para
-- pegar quem compra no proprio dia de Natal.
--
-- Nao uso "on conflict" aqui: o indice unico de cupons e sobre a EXPRESSAO
-- fn_norm_cupom(codigo), e inferencia de conflito sobre indice de expressao
-- falha com mensagem obscura quando a expressao nao casa exatamente. O bloco
-- abaixo faz o mesmo de forma explicita: se o NATAL ja existir, atualiza; se
-- nao, insere. Rodar duas vezes nao duplica e nao apaga nada.
-- ---------------------------------------------------------------------------
do $do$
declare
  v_id bigint;
begin
  select id into v_id
    from public.cupons
   where public.fn_norm_cupom(codigo) = 'NATAL';

  if v_id is null then
    insert into public.cupons
      (codigo, influenciador, contato, desconto_pct, ativo, validade, gera_comissao, observacao)
    values
      ('NATAL', 'Campanha de Natal da loja', null, 20, true, date '2026-12-25', false,
       'Campanha propria, nao e influenciador. Nao ha comissao a pagar. Criado em 22/12/2026.');
    raise notice 'cupom NATAL criado';
  else
    update public.cupons
       set desconto_pct  = 20,
           ativo         = true,
           validade      = date '2026-12-25',
           gera_comissao = false,
           observacao    = 'Campanha propria, nao e influenciador. Nao ha comissao a pagar. Atualizado em 22/12/2026.'
     where id = v_id;
    raise notice 'cupom NATAL ja existia, atualizado';
  end if;
end
$do$;


-- ---------------------------------------------------------------------------
-- 4. Conferencia
-- ---------------------------------------------------------------------------
select codigo, desconto_pct, ativo, validade, gera_comissao
  from public.cupons
 where public.fn_norm_cupom(codigo) = 'NATAL';

select * from public.fn_validar_cupom('natal');
