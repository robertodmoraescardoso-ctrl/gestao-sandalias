-- ===========================================================================
-- 0009 — Relatorio de comissao, pedido a pedido
--
-- A v_comissoes da 0008 soma tudo desde sempre. Serve para saber quanto se
-- deve no total, mas nao para pagar: o acerto e mensal, e o influenciador vai
-- querer ver de onde veio cada real.
--
-- Esta view entrega uma linha por pedido, com a data, o que foi vendido e a
-- comissao daquele pedido. O painel filtra por cupom e periodo em cima dela.
--
-- So entra venda confirmada. Pedido pendente ainda pode nao ser pago, e
-- cancelado devolveu o estoque — nenhum dos dois gera comissao.
-- ===========================================================================

create or replace view public.v_comissao_pedidos as
select p.id                                   as pedido_id,
       p.codigo                               as pedido_codigo,
       p.criado_em,
       p.criado_em::date                      as data,
       p.status,
       c.id                                   as cupom_id,
       public.fn_norm_cupom(c.codigo)         as cupom,
       c.influenciador,
       p.cliente_nome,
       p.total,
       p.desconto_valor,
       p.comissao_valor,
       -- resumo legivel dos itens, para o influenciador conferir
       (select string_agg(
                 (i->>'qtd') || 'x ' || coalesce(i->>'nome','produto')
                 || coalesce(' (' || (i->>'tamanho') || ')', ''),
                 ', ' order by ord)
          from jsonb_array_elements(coalesce(p.itens,'[]'::jsonb)) with ordinality as t(i, ord)
       )                                      as itens_resumo,
       (select coalesce(sum((i->>'qtd')::int), 0)
          from jsonb_array_elements(coalesce(p.itens,'[]'::jsonb)) as i
       )                                      as pares
  from pedidos p
  join cupons  c on c.id = p.cupom_id
 where p.status in ('pago_declarado','confirmado','enviado','entregue');

comment on view public.v_comissao_pedidos is
  'Uma linha por pedido com cupom. Base do relatorio mensal de comissao. So venda confirmada.';

-- Licao 3: revogar de anon nao basta enquanto o grant a PUBLIC continuar.
revoke all    on public.v_comissao_pedidos from public, anon;
grant  select on public.v_comissao_pedidos to authenticated, service_role;
