-- ===========================================================================
-- 0013 — Aviso de "pedido recebido" no momento da compra
--
-- Ate aqui o cliente comprava e nao recebia nada. O recibo so saia quando o
-- Roberto abria o painel e marcava "Pagamento confirmado". Entre uma coisa e
-- outra o cliente ficava sem confirmacao nenhuma por escrito.
--
-- Esta migracao so abre espaco para o terceiro tipo de e-mail. O envio em si
-- fica na funcao enviar-email e na loja.
--
-- POR QUE SO ISSO AQUI
-- A tabela emails_enviados nasceu com "check (tipo in ('recibo','entregue'))".
-- Com o tipo novo, o insert de sucesso falharia — e o insert do CATCH tambem,
-- o que esconderia o erro de verdade e deixaria o painel sem pista nenhuma.
-- Por isso a restricao precisa aceitar 'recebido' antes de a funcao subir.
-- ===========================================================================

-- Regra 4 do CLAUDE.md vale para restricao tambem: nao da para "substituir"
-- um check. Derruba o antigo e cria o novo, na mesma migracao.
alter table public.emails_enviados
  drop constraint if exists emails_enviados_tipo_check;

alter table public.emails_enviados
  add constraint emails_enviados_tipo_check
  check (tipo in ('recebido', 'recibo', 'entregue'));

comment on column public.emails_enviados.tipo is
  'recebido = avisou que a compra chegou, antes de conferir o pagamento. '
  'recibo = comprovante, depois de confirmar. entregue = aviso de entrega.';

-- A funcao consulta este indice para nao mandar o mesmo aviso duas vezes
-- quando o cliente recarrega a tela de obrigado.
create index if not exists emails_pedido_tipo
  on public.emails_enviados (pedido_id, tipo, status);
