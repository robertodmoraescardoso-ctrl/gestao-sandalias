-- ===========================================================================
-- 0012 — Previsao de entrega e registro dos e-mails enviados
--
-- Duas coisas que andam juntas: o cliente precisa saber quando a sandalia
-- chega, e esse prazo tem que ser o MESMO no site, no painel e no e-mail.
-- Por isso ele e calculado uma vez, no momento do pedido, e gravado. Se o
-- prazo fosse recalculado a cada tela, bastaria o Roberto cadastrar um
-- feriado para a data prometida ao cliente mudar sozinha.
--
-- O registro de e-mails existe porque envio falha: servidor fora do ar, caixa
-- cheia, endereco errado. Sem log, ninguem descobre — o cliente so reclama
-- que nao recebeu nada. Com log da para ver e reenviar.
-- ===========================================================================


-- ---------------------------------------------------------------------------
-- 1. Feriados
--
-- Os moveis (Carnaval, Sexta Santa, Corpus Christi) mudam de data todo ano e
-- nao dao para calcular com regra simples, entao vao gravados. Os de Recife e
-- Pernambuco tambem: ninguem de fora sabe que 06/03 e feriado aqui.
-- ---------------------------------------------------------------------------
create table if not exists public.feriados (
  data      date primary key,
  nome      text not null,
  abrangencia text not null default 'nacional'
    check (abrangencia in ('nacional','estadual','municipal'))
);

insert into public.feriados (data, nome, abrangencia) values
  -- 2026
  ('2026-01-01','Confraternização Universal','nacional'),
  ('2026-02-16','Carnaval (segunda)','nacional'),
  ('2026-02-17','Carnaval','nacional'),
  ('2026-03-06','Revolução Pernambucana','estadual'),
  ('2026-04-03','Sexta-feira Santa','nacional'),
  ('2026-04-21','Tiradentes','nacional'),
  ('2026-05-01','Dia do Trabalho','nacional'),
  ('2026-06-04','Corpus Christi','nacional'),
  ('2026-07-16','Nossa Senhora do Carmo (Recife)','municipal'),
  ('2026-09-07','Independência','nacional'),
  ('2026-10-12','Nossa Senhora Aparecida','nacional'),
  ('2026-11-02','Finados','nacional'),
  ('2026-11-15','Proclamação da República','nacional'),
  ('2026-11-20','Consciência Negra','nacional'),
  ('2026-12-08','Nossa Senhora da Conceição (Recife)','municipal'),
  ('2026-12-25','Natal','nacional'),
  -- 2027
  ('2027-01-01','Confraternização Universal','nacional'),
  ('2027-02-08','Carnaval (segunda)','nacional'),
  ('2027-02-09','Carnaval','nacional'),
  ('2027-03-06','Revolução Pernambucana','estadual'),
  ('2027-03-26','Sexta-feira Santa','nacional'),
  ('2027-04-21','Tiradentes','nacional'),
  ('2027-05-01','Dia do Trabalho','nacional'),
  ('2027-05-27','Corpus Christi','nacional'),
  ('2027-07-16','Nossa Senhora do Carmo (Recife)','municipal'),
  ('2027-09-07','Independência','nacional'),
  ('2027-10-12','Nossa Senhora Aparecida','nacional'),
  ('2027-11-02','Finados','nacional'),
  ('2027-11-15','Proclamação da República','nacional'),
  ('2027-11-20','Consciência Negra','nacional'),
  ('2027-12-08','Nossa Senhora da Conceição (Recife)','municipal'),
  ('2027-12-25','Natal','nacional')
on conflict (data) do nothing;


-- ---------------------------------------------------------------------------
-- 2. Soma dias uteis, pulando fim de semana e feriado
-- ---------------------------------------------------------------------------
create or replace function public.fn_dia_util(p_inicio date, p_dias integer)
returns date
language plpgsql
stable
as $function$
declare v_data date := p_inicio; v_faltam integer := greatest(0, coalesce(p_dias,0));
begin
  while v_faltam > 0 loop
    v_data := v_data + 1;
    -- extract(dow): 0 domingo, 6 sabado
    if extract(dow from v_data) not in (0,6)
       and not exists (select 1 from feriados where data = v_data) then
      v_faltam := v_faltam - 1;
    end if;
  end loop;
  return v_data;
end $function$;


-- ---------------------------------------------------------------------------
-- 3. Previsao gravada no pedido
--
-- Retirada na Tamarineira nao tem prazo de entrega: o cliente vem buscar.
-- ---------------------------------------------------------------------------
alter table public.pedidos
  add column if not exists previsao_entrega date;

create or replace function public.trg_previsao_entrega()
returns trigger
language plpgsql
as $function$
begin
  if new.previsao_entrega is null
     and coalesce(new.modo_entrega,'entrega') <> 'retirada' then
    new.previsao_entrega := fn_dia_util(coalesce(new.criado_em, now())::date, 3);
  end if;
  return new;
end $function$;

drop trigger if exists pedido_previsao on public.pedidos;
create trigger pedido_previsao
before insert on public.pedidos
for each row execute function public.trg_previsao_entrega();

-- preenche os pedidos que ja existem, para o painel nao ficar com buraco
update public.pedidos
   set previsao_entrega = fn_dia_util(criado_em::date, 3)
 where previsao_entrega is null
   and coalesce(modo_entrega,'entrega') <> 'retirada';


-- ---------------------------------------------------------------------------
-- 4. Registro dos e-mails
-- ---------------------------------------------------------------------------
create table if not exists public.emails_enviados (
  id         bigint generated always as identity primary key,
  pedido_id  bigint references public.pedidos(id) on delete cascade,
  tipo       text not null check (tipo in ('recibo','entregue')),
  destino    text not null,
  assunto    text,
  status     text not null default 'enviado' check (status in ('enviado','erro')),
  erro       text,
  enviado_em timestamptz not null default now()
);

create index if not exists emails_pedido on public.emails_enviados (pedido_id);

comment on table public.emails_enviados is
  'Um registro por tentativa de envio. Serve para ver o que falhou e reenviar.';


-- ---------------------------------------------------------------------------
-- 5. Permissoes — licao 3
-- ---------------------------------------------------------------------------
alter table public.feriados         enable row level security;
alter table public.emails_enviados  enable row level security;

drop policy if exists feriados_auth on public.feriados;
create policy feriados_auth on public.feriados
  for all to authenticated using (true) with check (true);

drop policy if exists emails_auth on public.emails_enviados;
create policy emails_auth on public.emails_enviados
  for all to authenticated using (true) with check (true);

revoke all on public.feriados        from public, anon;
revoke all on public.emails_enviados from public, anon;
grant  all on public.feriados        to authenticated, service_role;
grant  all on public.emails_enviados to authenticated, service_role;

-- a loja precisa mostrar a previsao antes de fechar o pedido
revoke execute on function public.fn_dia_util(date, integer) from public;
grant  execute on function public.fn_dia_util(date, integer) to anon, authenticated, service_role;
-- fn_dia_util le feriados; como nao e security definer, o anon precisa ler a tabela
grant  select on public.feriados to anon;
drop policy if exists feriados_leitura on public.feriados;
create policy feriados_leitura on public.feriados for select to anon using (true);
