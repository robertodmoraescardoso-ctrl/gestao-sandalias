-- ===========================================================================
-- 0008 — Cupom de influenciador, com desconto ao cliente e comissao ao parceiro
--
-- O influenciador divulga um codigo. Quem usa ganha desconto; o influenciador
-- acumula comissao por par vendido. A comissao e um valor fixo por produto,
-- nao um percentual, porque a margem varia muito entre os modelos.
--
-- -------------------------------------------------------------------------
-- POR QUE A criar_pedido MUDA JUNTO, E ISSO E O PONTO DELICADO DESTA MIGRACAO
-- -------------------------------------------------------------------------
-- Hoje a funcao aceita o campo "total" que o navegador manda, sem conferir:
--
--     v_total := coalesce((p_pedido->>'total')::numeric, 0);
--
-- Sem cupom isso e um risco pequeno. Com cupom vira porta aberta: bastaria
-- mandar um codigo valido junto de um total de R$ 1,00 e o pedido entraria
-- assim, com o estoque baixando normalmente.
--
-- Entao a funcao passa a calcular o total ela mesma, a partir do preco do
-- catalogo. O navegador propoe, o banco decide. A taxa de entrega continua
-- vindo do cliente (ela depende da distancia, calculada no navegador), mas
-- agora e travada em zero ou mais, para nao virar desconto disfarcado.
--
-- Efeito colateral intencional: preco_unit de cada item tambem passa a ser
-- reescrito a partir do catalogo, igual ja acontecia com cod, nome e
-- produto_id desde a licao 6. Preco que o cliente manda deixa de valer.
--
-- Nada mais da funcao muda. A resolucao do produto em tres caminhos, o upsert
-- do pedido pendente e o retorno continuam identicos.
-- ===========================================================================



-- ---------------------------------------------------------------------------
-- 0. Normalizacao do codigo
--
-- "joao", "JOÃO " e "João" tem que ser o mesmo cupom. Cliente nao digita til,
-- e influenciador divulga do jeito que quiser. IMMUTABLE porque entra num
-- indice unico.
-- ---------------------------------------------------------------------------
create or replace function public.fn_norm_cupom(p text)
returns text
language sql
immutable
as $function$
  select upper(translate(btrim(coalesce(p,'')),
    'ÁÀÃÂÄÉÈÊËÍÌÎÏÓÒÕÔÖÚÙÛÜÇáàãâäéèêëíìîïóòõôöúùûüç',
    'AAAAAEEEEIIIIOOOOOUUUUCaaaaaeeeeiiiiooooouuuuc'))
$function$;


-- ---------------------------------------------------------------------------
-- 1. Cupons
-- ---------------------------------------------------------------------------
create table if not exists public.cupons (
  id            bigint generated always as identity primary key,
  codigo        text          not null,
  influenciador text          not null,
  contato       text,
  desconto_pct  numeric(5,2)  not null default 10 check (desconto_pct > 0 and desconto_pct <= 50),
  ativo         boolean       not null default true,
  validade      date,
  observacao    text,
  criado_em     timestamptz   not null default now()
);

-- codigo unico sem diferenciar maiusculas nem espacos nas pontas:
-- "maria10", "MARIA10 " e "Maria10" sao o mesmo cupom.
create unique index if not exists cupons_codigo_uniq
  on public.cupons (public.fn_norm_cupom(codigo));

comment on table  public.cupons is 'Cupons de influenciador. O desconto vai para o cliente; a comissao sai de comissao_produto.';
comment on column public.cupons.validade is 'Ultimo dia valido, inclusive. Nulo = sem prazo.';


-- ---------------------------------------------------------------------------
-- 2. Comissao por produto
--
-- Valor fixo em reais por par vendido, e nao percentual: a margem de um par
-- de R$ 49,90 e muito menor que a de um de R$ 69,00, entao um percentual
-- unico entregaria metade do lucro nos modelos baratos.
-- ---------------------------------------------------------------------------
create table if not exists public.comissao_produto (
  produto_id    bigint primary key references public.produtos(id) on delete cascade,
  valor         numeric(10,2) not null check (valor >= 0),
  atualizado_em timestamptz   not null default now()
);

comment on table public.comissao_produto is 'Quanto o influenciador ganha por par vendido, por produto.';

-- Valores definidos pelo Roberto em 01/12/2026.
insert into public.comissao_produto (produto_id, valor)
select id,
       case
         when cod in ('31212','31202') then 10.00   -- BLUE WIND bege/preto e off wh/bordo
         when cod in ('02656','51598') then 10.00   -- BLUE CLASSIC preto e SLIM FLAP bco/bege
         when cod in ('3001','3002','59112','59102') then 8.00  -- TOP BLUE e SQUARE GLITER
         else 0.00
       end
  from public.produtos
on conflict (produto_id) do update set valor = excluded.valor, atualizado_em = now();


-- ---------------------------------------------------------------------------
-- 3. Colunas no pedido
-- ---------------------------------------------------------------------------
alter table public.pedidos
  add column if not exists cupom          text,
  add column if not exists cupom_id       bigint references public.cupons(id),
  add column if not exists desconto_valor numeric(10,2) not null default 0,
  add column if not exists comissao_valor numeric(10,2) not null default 0;

comment on column public.pedidos.comissao_valor is 'Congelado no momento do pedido. Mudar comissao_produto depois nao reescreve pedido antigo.';


-- ---------------------------------------------------------------------------
-- 4. Validacao do cupom pela loja
--
-- A loja precisa conferir o codigo antes de fechar o pedido, mas o visitante
-- nao pode enxergar a tabela: ela tem nome e contato de influenciador. Por
-- isso uma funcao security definer que devolve so o necessario.
-- ---------------------------------------------------------------------------
drop function if exists public.fn_validar_cupom(text);

create function public.fn_validar_cupom(p_codigo text)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare v_c cupons%rowtype;
begin
  p_codigo := nullif(fn_norm_cupom(p_codigo), '');
  if p_codigo is null then
    return jsonb_build_object('ok', false, 'motivo', 'VAZIO');
  end if;

  select * into v_c from cupons where fn_norm_cupom(codigo) = p_codigo;

  if not found then
    return jsonb_build_object('ok', false, 'motivo', 'NAO_EXISTE');
  end if;
  if not v_c.ativo then
    return jsonb_build_object('ok', false, 'motivo', 'INATIVO');
  end if;
  if v_c.validade is not null and v_c.validade < current_date then
    return jsonb_build_object('ok', false, 'motivo', 'EXPIRADO');
  end if;

  -- devolve so o codigo normalizado e o percentual. nunca o influenciador.
  return jsonb_build_object('ok', true, 'codigo', fn_norm_cupom(v_c.codigo), 'desconto_pct', v_c.desconto_pct);
end $function$;


-- ---------------------------------------------------------------------------
-- 5. criar_pedido — copia da versao em producao, com cupom e total no servidor
-- ---------------------------------------------------------------------------
create or replace function public.criar_pedido(p_pedido jsonb)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_item jsonb; v_prod produtos%rowtype; v_id bigint; v_status text; v_codigo text;
  v_existente bigint; v_itens jsonb := '[]'::jsonb; v_total numeric;
  v_qtd integer;
  v_subtotal numeric := 0;      -- somado do catalogo, nao do que o cliente manda
  v_taxa numeric := 0;
  v_cupom cupons%rowtype;
  v_cupom_txt text; v_cupom_id bigint; v_desconto numeric := 0; v_comissao numeric := 0;
begin
  v_codigo := p_pedido->>'codigo';
  v_status := case when p_pedido->>'status' = 'pendente' then 'pendente' else 'pago_declarado' end;
  -- taxa de entrega vem do navegador (depende da distancia), mas nunca negativa
  v_taxa := greatest(0, coalesce((p_pedido->>'taxa_entrega')::numeric, 0));

  -- cupom: so conta se existir, estiver ativo e dentro da validade
  v_cupom_txt := nullif(fn_norm_cupom(p_pedido->>'cupom'), '');
  if v_cupom_txt is not null then
    select * into v_cupom from cupons
     where fn_norm_cupom(codigo) = v_cupom_txt
       and ativo
       and (validade is null or validade >= current_date);
    if found then
      v_cupom_id := v_cupom.id;
    else
      v_cupom_txt := null;   -- cupom invalido simplesmente nao vale; o pedido segue
    end if;
  end if;

  for v_item in select * from jsonb_array_elements(coalesce(p_pedido->'itens','[]'::jsonb)) loop
    v_prod := null;
    if nullif(v_item->>'cod','') is not null then
      select * into v_prod from produtos where cod = v_item->>'cod' order by id limit 1;
    end if;
    if v_prod.id is null and nullif(v_item->>'produto_id','') is not null then
      select * into v_prod from produtos where id = (v_item->>'produto_id')::bigint;
    end if;
    if v_prod.id is null and nullif(v_item->>'nome','') is not null then
      select * into v_prod from produtos where nome = v_item->>'nome' order by id limit 1;
    end if;

    v_qtd := greatest(0, coalesce((v_item->>'qtd')::integer, 0));

    if v_prod.id is not null then
      -- reescreve do catalogo, preco_unit incluido
      v_item := v_item || jsonb_build_object(
        'produto_id', v_prod.id, 'cod', v_prod.cod, 'nome', v_prod.nome,
        'preco_unit', v_prod.preco);
      v_subtotal := v_subtotal + (v_prod.preco * v_qtd);

      if v_cupom_id is not null then
        v_comissao := v_comissao + (coalesce(
          (select valor from comissao_produto where produto_id = v_prod.id), 0) * v_qtd);
      end if;
    end if;

    v_itens := v_itens || jsonb_build_array(v_item);
  end loop;

  if v_cupom_id is not null then
    -- desconto incide so sobre o produto, nunca sobre a entrega
    v_desconto := round(v_subtotal * v_cupom.desconto_pct / 100, 2);
  end if;

  v_total := round(v_subtotal - v_desconto + v_taxa, 2);

  if v_status = 'pago_declarado' then
    select id into v_existente from pedidos
     where codigo = v_codigo and status = 'pendente' order by id desc limit 1;
    if v_existente is not null then
      update pedidos
         set status = 'pago_declarado',
             itens          = case when estoque_baixado then itens          else v_itens    end,
             total          = case when estoque_baixado then total          else v_total    end,
             cupom          = case when estoque_baixado then cupom          else v_cupom_txt end,
             cupom_id       = case when estoque_baixado then cupom_id       else v_cupom_id end,
             desconto_valor = case when estoque_baixado then desconto_valor else v_desconto end,
             comissao_valor = case when estoque_baixado then comissao_valor else v_comissao end,
             forma_pagamento = 'pix', parcelas = 1, taxa_pct = 0, taxa_valor = 0,
             valor_liquido = case when estoque_baixado then total else v_total end
       where id = v_existente;
      return jsonb_build_object('ok', true, 'id', v_existente, 'status', 'pago_declarado',
                                'total', v_total, 'desconto', v_desconto);
    end if;
  end if;

  insert into pedidos (
    codigo, itens, total,
    cliente_nome, cliente_celular, cliente_email,
    endereco_cep, endereco_rua, endereco_numero, endereco_complemento,
    endereco_bairro, endereco_cidade,
    modo_entrega, taxa_entrega, distancia_km,
    status, estoque_baixado,
    forma_pagamento, parcelas, taxa_pct, taxa_valor, valor_liquido,
    cupom, cupom_id, desconto_valor, comissao_valor
  ) values (
    v_codigo, v_itens, v_total,
    p_pedido->>'cliente_nome', p_pedido->>'cliente_celular', p_pedido->>'cliente_email',
    p_pedido->>'endereco_cep', p_pedido->>'endereco_rua', p_pedido->>'endereco_numero',
    p_pedido->>'endereco_complemento', p_pedido->>'endereco_bairro', p_pedido->>'endereco_cidade',
    coalesce(p_pedido->>'modo_entrega','entrega'),
    v_taxa,
    nullif(p_pedido->>'distancia_km','')::numeric,
    v_status, false,
    'pix', 1, 0, 0, v_total,
    v_cupom_txt, v_cupom_id, v_desconto, v_comissao
  ) returning id into v_id;

  return jsonb_build_object('ok', true, 'id', v_id, 'status', v_status,
                            'total', v_total, 'desconto', v_desconto);
end $function$;


-- ---------------------------------------------------------------------------
-- 6. Quanto se deve a cada influenciador
-- ---------------------------------------------------------------------------
create or replace view public.v_comissoes as
select c.id                                   as cupom_id,
       public.fn_norm_cupom(c.codigo)         as codigo,
       c.influenciador,
       c.contato,
       c.ativo,
       count(p.id)                            as pedidos,
       coalesce(sum(p.total), 0)              as faturamento,
       coalesce(sum(p.desconto_valor), 0)     as desconto_dado,
       coalesce(sum(p.comissao_valor), 0)     as comissao_total,
       max(p.criado_em)                       as ultima_venda
  from cupons c
  left join pedidos p
    on p.cupom_id = c.id
   and p.status in ('pago_declarado','confirmado','enviado','entregue')
 group by c.id, c.codigo, c.influenciador, c.contato, c.ativo;

comment on view public.v_comissoes is 'Pedido cancelado ou pendente nao entra: so conta venda confirmada.';


-- ---------------------------------------------------------------------------
-- 7. Permissoes — licao 3: revogar de anon nao basta enquanto PUBLIC tiver
-- ---------------------------------------------------------------------------
alter table public.cupons           enable row level security;
alter table public.comissao_produto enable row level security;

drop policy if exists cupons_auth on public.cupons;
create policy cupons_auth on public.cupons
  for all to authenticated using (true) with check (true);

drop policy if exists comissao_auth on public.comissao_produto;
create policy comissao_auth on public.comissao_produto
  for all to authenticated using (true) with check (true);

revoke all on public.cupons           from public, anon;
revoke all on public.comissao_produto from public, anon;
grant  all on public.cupons           to authenticated, service_role;
grant  all on public.comissao_produto to authenticated, service_role;

revoke all on public.v_comissoes from public, anon;
grant select on public.v_comissoes to authenticated, service_role;

-- a loja precisa validar cupom sem estar logada
revoke execute on function public.fn_norm_cupom(text)   from public;
grant  execute on function public.fn_norm_cupom(text)   to anon, authenticated, service_role;

revoke execute on function public.fn_validar_cupom(text) from public;
grant  execute on function public.fn_validar_cupom(text) to anon, authenticated, service_role;


-- ---------------------------------------------------------------------------
-- 8. Os sete cupons de lancamento — 01/12/2026
--
-- JOAO vai sem til de proposito: e o que o cliente digita. A fn_norm_cupom
-- faz "JOÃO" cair no mesmo cupom, entao os dois funcionam.
-- ---------------------------------------------------------------------------
insert into public.cupons (codigo, influenciador, desconto_pct, ativo)
values ('MATHEUS','Matheus',10,true),
       ('DUDU',   'Dudu',   10,true),
       ('BEBETO', 'Bebeto', 10,true),
       ('CAROL',  'Carol',  10,true),
       ('GUGA',   'Guga',   10,true),
       ('LIPE',   'Lipe',   10,true),
       ('JOAO',   'João',   10,true)
on conflict do nothing;
