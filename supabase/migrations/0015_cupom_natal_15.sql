-- ===========================================================================
-- 0015 — Cupom NATAL passa de 20% para 15%
--
-- Decisao do Roberto em 22/12/2026. Nada mais muda: validade continua
-- 25/12 inclusive, gera_comissao continua falso, o cupom continua ativo.
--
-- O limite da coluna e desconto_pct > 0 and <= 50, entao 15 passa.
--
-- ATENCAO, E ISSO IMPORTA MAIS QUE O SQL: o selo do cupom esta DESENHADO em
-- quatro artes (carrossel 2, carrossel 4 e os dois stories). Rodar so este
-- SQL faz a arte anunciar 20% e a loja cobrar 15%, o que e o pior dos dois
-- mundos: o cliente conta o desconto maior, chega no carrinho e ve menos.
-- Os PNGs foram regerados junto com esta migracao.
-- ===========================================================================

update public.cupons
   set desconto_pct = 15,
       observacao   = 'Campanha propria, nao e influenciador. Nao ha comissao a pagar. '
                      'Criado a 20% em 22/12/2026, ajustado para 15% no mesmo dia.'
 where public.fn_norm_cupom(codigo) = 'NATAL';

-- Conferencia. Procuro 15.00 na primeira e "desconto_pct": 15.00 na segunda.
select codigo, desconto_pct, ativo, validade, gera_comissao
  from public.cupons
 where public.fn_norm_cupom(codigo) = 'NATAL';

select * from public.fn_validar_cupom('natal');
