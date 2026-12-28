-- ===========================================================================
-- 0017 — Troca de modelo e tamanho em pedido do cliente
--
-- A 0006 so trocava a grade DENTRO do mesmo produto: mesmo preco, mesma
-- quantidade, so o rotulo do tamanho mudava. O caso real que faltava e o
-- cliente levar a CLASSIC 39-40 e querer a WIND 41-42 — produto diferente,
-- preco diferente, dois estoques envolvidos.
--
-- Regras de negocio definidas pelo Roberto em 28/12/2026:
--
--   1. O pedido NAO e revalorizado. preco_unit e total continuam como estao,
--      porque o dinheiro que entrou na conta foi aquele. A diferenca e
--      cobrada (ou devolvida) por fora, no Pix. Mesma logica ja usada no
--      cupom retroativo de pedido pago (0010).
--   2. Modelo novo mais barato gera diferenca negativa, mostrada na tela como
--      "devolver ao cliente". A troca nao e bloqueada.
--   3. O preco do modelo novo e o preco de tabela cheio (produtos.preco), sem
--      reaplicar percentual de cupom.
--
-- O que a troca grava no item do pedido: produto_id, cod, nome e tamanho.
-- O que ela nao toca: qtd, preco_unit, e o total do pedido.
--
-- Consequencia no Dashboard, de proposito: o faturamento fica com o valor
-- original e o custo passa a ser o do produto que realmente saiu. A margem
-- daquele pedido muda, o faturamento nao.
--
-- Interacao com trg_pedido_estoque: aquele gatilho so age quando o status do
-- pedido muda. A troca nunca mexe no status, entao ele nao dispara e toda a
-- movimentacao de estoque fica explicita aqui.
--
-- pedidos.estoque_baixado diz se o estoque deste pedido esta fora AGORA. So
-- quando ele e verdadeiro a troca move estoque. Em pedido pendente que ainda
-- nao baixou, ou cancelado que ja devolveu, muda so o registro.
--
-- A fn_trocar_tamanho da 0006 continua existindo no banco, sem uso pela tela.
-- Nao foi removida para nao quebrar o painel caso o Vendas.jsx novo nao suba.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- Historico de trocas
--
-- Sem esta tabela a troca de modelo apagaria o rastro: o item passa a apontar
-- para o produto novo e nao sobra registro de qual modelo foi vendido na
-- origem nem de quanto foi cobrado de diferenca. Regra 8 do CLAUDE.md — se a
-- operacao perde informacao, nao perca.
-- ---------------------------------------------------------------------------
create table if not exists public.trocas (
  id             bigint generated always as identity primary key,
  pedido_id      bigint      not null,
  item_index     integer     not null,
  produto_de     bigint,
  nome_de        text,
  tamanho_de     text,
  produto_para   bigint,
  nome_para      text,
  tamanho_para   text,
  qtd            integer     not null default 0,
  preco_de       numeric     not null default 0,
  preco_para     numeric     not null default 0,
  diferenca      numeric     not null default 0,
  mexeu_estoque  boolean     not null default false,
  criado_em      timestamptz not null default now()
);

create index if not exists trocas_pedido_idx on public.trocas (pedido_id);

alter table public.trocas enable row level security;

drop policy if exists trocas_auth on public.trocas;
create policy trocas_auth on public.trocas
  for all to authenticated using (true) with check (true);

revoke all    on table public.trocas from public, anon;
grant  select, insert on table public.trocas to authenticated;
grant  all    on table public.trocas to service_role;

-- ---------------------------------------------------------------------------
-- fn_trocar_item — troca modelo e/ou tamanho de um item do pedido
-- ---------------------------------------------------------------------------
drop function if exists public.fn_trocar_item(bigint, integer, bigint, text);

create function public.fn_trocar_item(
  p_pedido_id    bigint,
  p_item_index   integer,
  p_produto_novo bigint,
  p_tamanho_novo text
) returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_ped        pedidos%rowtype;
  v_prod_de    produtos%rowtype;
  v_prod_para  produtos%rowtype;
  v_item       jsonb;
  v_itens      jsonb;
  v_est        jsonb;
  v_prod_de_id bigint;
  v_tam_de     text;
  v_qtd        integer;
  v_preco_de   numeric;
  v_preco_para numeric;
  v_dif        numeric;
  v_disp       integer;
  v_mexe       boolean;
  v_mesmo      boolean;
begin
  p_tamanho_novo := nullif(btrim(coalesce(p_tamanho_novo, '')), '');
  if p_tamanho_novo is null then
    raise exception 'TAMANHO_INVALIDO';
  end if;
  if p_produto_novo is null then
    raise exception 'PRODUTO_INVALIDO';
  end if;

  select * into v_ped from pedidos where id = p_pedido_id for update;
  if not found then
    raise exception 'PEDIDO_NAO_ENCONTRADO';
  end if;

  if p_item_index < 0 or v_ped.itens is null
     or p_item_index >= jsonb_array_length(v_ped.itens) then
    raise exception 'ITEM_NAO_ENCONTRADO';
  end if;

  v_item       := v_ped.itens -> p_item_index;
  v_tam_de     := nullif(btrim(coalesce(v_item->>'tamanho', '')), '');
  v_qtd        := coalesce((v_item->>'qtd')::integer, 0);
  v_prod_de_id := nullif(v_item->>'produto_id', '')::bigint;
  v_preco_de   := coalesce((v_item->>'preco_unit')::numeric, 0);
  v_mexe       := coalesce(v_ped.estoque_baixado, false);

  if v_prod_de_id is null then
    raise exception 'SEM_PRODUTO|%', coalesce(v_item->>'nome', 'produto');
  end if;

  v_mesmo := (v_prod_de_id = p_produto_novo);

  -- Trava as duas linhas de produto em ordem crescente de id. Dois usuarios
  -- trocando A->B e B->A ao mesmo tempo travariam em ordem oposta e se
  -- bloqueariam mutuamente sem isto.
  perform 1 from produtos
   where id in (v_prod_de_id, p_produto_novo)
   order by id
     for update;

  select * into v_prod_de from produtos where id = v_prod_de_id;
  if not found then
    raise exception 'SEM_PRODUTO|%', coalesce(v_item->>'nome', 'produto');
  end if;

  select * into v_prod_para from produtos where id = p_produto_novo;
  if not found then
    raise exception 'PRODUTO_NAO_ENCONTRADO';
  end if;

  -- a grade nova tem que existir no catalogo do produto de destino
  if not (coalesce(v_prod_para.tamanhos, '[]'::jsonb) @> to_jsonb(p_tamanho_novo)) then
    raise exception 'GRADE_INEXISTENTE|%|%', v_prod_para.nome, p_tamanho_novo;
  end if;

  v_preco_para := coalesce(v_prod_para.preco, 0);
  v_dif        := round((v_preco_para - v_preco_de) * v_qtd, 2);

  if v_mesmo and p_tamanho_novo is not distinct from v_tam_de then
    return jsonb_build_object('ok', true, 'mudou', false, 'diferenca', 0);
  end if;

  -- -------------------------------------------------------------------------
  -- Estoque. Em qualquer caminho, o destino e conferido ANTES de qualquer
  -- update, para a troca ser recusada inteira em vez de devolver a peca antiga
  -- e falhar na saida da nova.
  -- -------------------------------------------------------------------------
  if v_mexe then
    if v_mesmo then
      -- um unico jsonb: devolve a grade antiga e tira a nova em sequencia
      v_est := coalesce(v_prod_para.estoque, '{}'::jsonb);

      if v_tam_de is not null then
        v_est := jsonb_set(v_est, array[v_tam_de],
                   to_jsonb(coalesce((v_est->>v_tam_de)::integer, 0) + v_qtd));
      end if;

      v_disp := coalesce((v_est->>p_tamanho_novo)::integer, 0);
      if v_disp < v_qtd then
        raise exception 'SEM_ESTOQUE|%|%|%', v_prod_para.nome, p_tamanho_novo, v_disp;
      end if;

      v_est := jsonb_set(v_est, array[p_tamanho_novo], to_jsonb(v_disp - v_qtd));
      update produtos set estoque = v_est where id = p_produto_novo;

    else
      -- destino primeiro: se nao tiver peca, nada foi movido ainda
      v_est  := coalesce(v_prod_para.estoque, '{}'::jsonb);
      v_disp := coalesce((v_est->>p_tamanho_novo)::integer, 0);
      if v_disp < v_qtd then
        raise exception 'SEM_ESTOQUE|%|%|%', v_prod_para.nome, p_tamanho_novo, v_disp;
      end if;

      update produtos
         set estoque = jsonb_set(v_est, array[p_tamanho_novo], to_jsonb(v_disp - v_qtd))
       where id = p_produto_novo;

      -- devolve a peca ao modelo de origem, quando o item tinha grade
      if v_tam_de is not null then
        v_est := coalesce(v_prod_de.estoque, '{}'::jsonb);
        update produtos
           set estoque = jsonb_set(v_est, array[v_tam_de],
                 to_jsonb(coalesce((v_est->>v_tam_de)::integer, 0) + v_qtd))
         where id = v_prod_de_id;
      end if;
    end if;
  end if;

  -- -------------------------------------------------------------------------
  -- Item do pedido: troca identificacao e grade, preserva dinheiro e quantidade
  -- -------------------------------------------------------------------------
  v_itens := v_ped.itens;
  v_itens := jsonb_set(v_itens, array[p_item_index::text, 'produto_id'], to_jsonb(p_produto_novo));
  v_itens := jsonb_set(v_itens, array[p_item_index::text, 'cod'],        to_jsonb(coalesce(v_prod_para.cod, '')));
  v_itens := jsonb_set(v_itens, array[p_item_index::text, 'nome'],       to_jsonb(v_prod_para.nome));
  v_itens := jsonb_set(v_itens, array[p_item_index::text, 'tamanho'],    to_jsonb(p_tamanho_novo));

  -- nao toca no status: trg_pedido_estoque sai sem fazer nada
  update pedidos set itens = v_itens where id = p_pedido_id;

  insert into trocas (
    pedido_id, item_index,
    produto_de, nome_de, tamanho_de,
    produto_para, nome_para, tamanho_para,
    qtd, preco_de, preco_para, diferenca, mexeu_estoque
  ) values (
    p_pedido_id, p_item_index,
    v_prod_de_id, v_prod_de.nome, v_tam_de,
    p_produto_novo, v_prod_para.nome, p_tamanho_novo,
    v_qtd, v_preco_de, v_preco_para, v_dif, v_mexe
  );

  return jsonb_build_object(
    'ok', true, 'mudou', true,
    'de',   jsonb_build_object('produto', v_prod_de.nome,   'tamanho', v_tam_de,       'preco', v_preco_de),
    'para', jsonb_build_object('produto', v_prod_para.nome, 'tamanho', p_tamanho_novo, 'preco', v_preco_para),
    'qtd', v_qtd,
    'diferenca', v_dif,
    'mexeu_estoque', v_mexe
  );
end $function$;

-- Licao 3: revogar de anon nao basta enquanto o grant a PUBLIC continuar.
revoke execute on function public.fn_trocar_item(bigint, integer, bigint, text) from public, anon;
grant  execute on function public.fn_trocar_item(bigint, integer, bigint, text) to authenticated, service_role;
