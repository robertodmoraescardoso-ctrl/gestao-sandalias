-- ===========================================================================
-- 0016 — Cupom VIRADA20, 20% ate 31/12, sem comissao a pagar
--
-- Campanha propria da loja para a virada do ano, no mesmo molde do NATAL
-- (0014). Decisao do Roberto em 28/12/2026.
--
-- -------------------------------------------------------------------------
-- POR QUE SQL E NAO O FORMULARIO "NOVO CUPOM" DO PAINEL
-- -------------------------------------------------------------------------
-- A tela Cupons.jsx grava codigo, influenciador, contato, desconto_pct,
-- validade e observacao. Ela NAO grava gera_comissao, e a coluna nasce com
-- default true (0014). Um cupom de campanha criado por la seria tratado como
-- cupom de influenciador:
--
--   - a criar_pedido credita comissao_produto (R$ 8,00 ou R$ 10,00 por par);
--   - fn_dashboard conta isso como custo e o lucro aparece menor;
--   - v_comissoes lista "comissao em aberto" no nome da campanha;
--   - fn_sugestao_retirada segura caixa para pagar uma divida que nao existe.
--
-- Num par de R$ 69,00 seriam R$ 13,80 de desconto real mais R$ 10,00 de
-- comissao fantasma. Com gera_comissao = false o gatilho pedido_comissao
-- (0014) zera a comissao do pedido, e o numero fica certo.
--
-- -------------------------------------------------------------------------
-- A ARTE E O BANCO TEM QUE BATER
-- -------------------------------------------------------------------------
-- Licao da 0015: o selo do cupom esta DESENHADO nas artes do carrossel e dos
-- stories. As artes da virada anunciam 20% e o codigo VIRADA20, com validade
-- 31/12. Se mudar o percentual ou a data aqui, as artes tem que ser
-- regeradas no mesmo dia, senao o cliente conta um desconto e o carrinho
-- cobra outro.
--
-- CUSTO: nenhum. RISCO: baixo — insere uma linha em cupons e nao encosta em
-- nenhuma funcao. Rodar duas vezes nao duplica.
-- ===========================================================================


-- ---------------------------------------------------------------------------
-- 1. O cupom
--
-- validade e o ultimo dia valido, inclusive (comentario da 0008). 31/12 para
-- pegar quem compra no proprio dia da virada.
--
-- Sem "on conflict": o indice unico de cupons e sobre a EXPRESSAO
-- fn_norm_cupom(codigo), e a inferencia de conflito sobre indice de expressao
-- falha com mensagem obscura. O bloco abaixo faz o mesmo de forma explicita.
-- ---------------------------------------------------------------------------
do $do$
declare
  v_id bigint;
begin
  select id into v_id
    from public.cupons
   where public.fn_norm_cupom(codigo) = 'VIRADA20';

  if v_id is null then
    insert into public.cupons
      (codigo, influenciador, contato, desconto_pct, ativo, validade, gera_comissao, observacao)
    values
      ('VIRADA20', 'Campanha de virada de ano da loja', null, 20, true, date '2026-12-31', false,
       'Campanha propria, nao e influenciador. Nao ha comissao a pagar. Criado em 28/12/2026.');
    raise notice 'cupom VIRADA20 criado';
  else
    update public.cupons
       set desconto_pct  = 20,
           ativo         = true,
           validade      = date '2026-12-31',
           gera_comissao = false,
           observacao    = 'Campanha propria, nao e influenciador. Nao ha comissao a pagar. Atualizado em 28/12/2026.'
     where id = v_id;
    raise notice 'cupom VIRADA20 ja existia, atualizado';
  end if;
end
$do$;


-- ---------------------------------------------------------------------------
-- 2. Encerrar o NATAL, que venceu em 25/12
--
-- Ele ja nao valida (validade < current_date devolve EXPIRADO), mas deixar
-- ativo = true polui a tela de cupons e a v_comissoes. Desativar e cosmetico
-- e reversivel.
-- ---------------------------------------------------------------------------
update public.cupons
   set ativo = false
 where public.fn_norm_cupom(codigo) = 'NATAL'
   and validade < current_date
   and ativo;


-- ---------------------------------------------------------------------------
-- 3. Conferencia
--
-- Na primeira espero: VIRADA20 | 20.00 | true | 2026-12-31 | false
-- Na segunda espero: {"ok": true, "codigo": "VIRADA20", "desconto_pct": 20.00}
-- ---------------------------------------------------------------------------
select codigo, desconto_pct, ativo, validade, gera_comissao
  from public.cupons
 where public.fn_norm_cupom(codigo) in ('VIRADA20', 'NATAL');

select * from public.fn_validar_cupom('virada20');

-- Minusculo e com espaco tem que dar o mesmo resultado: a loja normaliza.
select * from public.fn_validar_cupom(' Virada20 ');
