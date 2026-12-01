-- ===========================================================================
-- 0010 — Lancar cupom num pedido que ja existe
--
-- Acontece: o cliente compra por indicacao do influenciador e esquece de
-- digitar o codigo. A venda foi do influenciador, mas o sistema nao sabe.
--
-- -------------------------------------------------------------------------
-- A REGRA QUE IMPORTA: DEPENDE DE O DINHEIRO JA TER ENTRADO
-- -------------------------------------------------------------------------
-- Pedido ainda PENDENTE  -> o cliente nao pagou. O desconto ainda pode valer,
--                           entao recalcula total e desconto, e credita a
--                           comissao.
-- Pedido JA PAGO         -> o dinheiro entrou pelo valor cheio. Aplicar
--                           desconto agora faria o painel registrar um
--                           faturamento menor do que de fato entrou na conta.
--                           Entao credita SO a comissao, e nao encosta no
--                           total nem no desconto.
--
-- Isso e deliberado. Se o Roberto quiser devolver a diferenca ao cliente,
-- isso e uma conversa e uma transferencia, nao um botao.
--
-- Passar codigo vazio remove o cupom e desfaz o que tinha sido aplicado.
--
-- A alteracao nao mexe no status, entao o gatilho trg_pedido_estoque sai sem
-- fazer nada e o estoque nao se move.
-- ===========================================================================

drop function if exists public.fn_cupom_pedido(bigint, text);

create function public.fn_cupom_pedido(p_pedido_id bigint, p_codigo text)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_ped      pedidos%rowtype;
  v_cup      cupons%rowtype;
  v_item     jsonb;
  v_qtd      integer;
  v_comissao numeric := 0;
  v_subtotal numeric := 0;
  v_desconto numeric := 0;
  v_novo_total numeric;
  v_pago     boolean;
begin
  select * into v_ped from pedidos where id = p_pedido_id for update;
  if not found then
    raise exception 'PEDIDO_NAO_ENCONTRADO';
  end if;

  p_codigo := nullif(fn_norm_cupom(p_codigo), '');

  -- ---- remover o cupom ----
  if p_codigo is null then
    update pedidos
       set cupom          = null,
           cupom_id       = null,
           comissao_valor = 0,
           -- devolve o desconto ao total, se ele tinha sido aplicado
           total          = total + desconto_valor,
           valor_liquido  = total + desconto_valor,
           desconto_valor = 0
     where id = p_pedido_id;
    return jsonb_build_object('ok', true, 'removido', true);
  end if;

  select * into v_cup from cupons where fn_norm_cupom(codigo) = p_codigo;
  if not found then
    raise exception 'CUPOM_NAO_EXISTE|%', p_codigo;
  end if;

  -- comissao e subtotal saem sempre dos itens gravados no pedido
  for v_item in select * from jsonb_array_elements(coalesce(v_ped.itens, '[]'::jsonb)) loop
    v_qtd := greatest(0, coalesce((v_item->>'qtd')::integer, 0));
    v_comissao := v_comissao + coalesce(
      (select valor from comissao_produto
        where produto_id = nullif(v_item->>'produto_id','')::bigint), 0) * v_qtd;
    v_subtotal := v_subtotal + coalesce((v_item->>'preco_unit')::numeric, 0) * v_qtd;
  end loop;

  v_pago := v_ped.status is distinct from 'pendente';

  if v_pago then
    -- dinheiro ja entrou pelo valor cheio: so credita o influenciador
    update pedidos
       set cupom = p_codigo, cupom_id = v_cup.id, comissao_valor = v_comissao
     where id = p_pedido_id;

    return jsonb_build_object('ok', true, 'cupom', p_codigo, 'comissao', v_comissao,
                              'desconto_aplicado', false,
                              'aviso', 'Pedido ja pago: o cliente continua tendo pago o valor cheio.');
  end if;

  -- ainda nao pagou: o desconto ainda faz sentido
  v_desconto   := round(v_subtotal * v_cup.desconto_pct / 100, 2);
  v_novo_total := round(v_subtotal - v_desconto + coalesce(v_ped.taxa_entrega, 0), 2);

  update pedidos
     set cupom = p_codigo, cupom_id = v_cup.id, comissao_valor = v_comissao,
         desconto_valor = v_desconto, total = v_novo_total, valor_liquido = v_novo_total
   where id = p_pedido_id;

  return jsonb_build_object('ok', true, 'cupom', p_codigo, 'comissao', v_comissao,
                            'desconto_aplicado', true, 'desconto', v_desconto,
                            'total', v_novo_total);
end $function$;

-- Acao de gestao: so quem esta logado no painel. Licao 3.
revoke execute on function public.fn_cupom_pedido(bigint, text) from public, anon;
grant  execute on function public.fn_cupom_pedido(bigint, text) to authenticated, service_role;
