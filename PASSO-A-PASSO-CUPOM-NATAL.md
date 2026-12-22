# Cupom NATAL — 20% até 25/12

Estado em 22/12/2026. O cupom **ainda não existe no banco**. O arquivo com o
SQL já está no repositório, mas SQL no repositório não faz nada: ele precisa
ser rodado no Supabase.

## O que já está pronto, conferido hoje

| Item | Como conferi |
|---|---|
| Campo de cupom no carrinho | Li `https://beblue.shop/index.html`: `id="cupom-input"` presente |
| A loja valida o código no banco | Mesmo arquivo, linha 1790: `fetch(.../rpc/fn_validar_cupom)` |
| A função `fn_validar_cupom` está liberada para visitante | Migração 0008: `grant execute ... to anon` |
| O desconto é calculado no servidor | Migração 0008: `criar_pedido` recalcula o total pelo catálogo |

**Nenhum arquivo de código precisa mudar.** O cupom é uma linha na tabela
`cupons`. Por isso o passo abaixo é só SQL.

## Passo 1 — rodar o SQL (3 minutos)

1. Abra https://supabase.com/dashboard/project/czocwpxhdztdoslmaajg/sql/new
2. Abra o arquivo `supabase/migrations/0014_cupom_natal.sql` deste repositório.
3. Copie o arquivo inteiro e cole no editor.
4. Clique em **Run**.

Rodar duas vezes não duplica nem apaga nada: o bloco confere se o NATAL já
existe antes de inserir.

### O que você deve ver no resultado

Duas tabelas, uma embaixo da outra:

| codigo | desconto_pct | ativo | validade | gera_comissao |
|---|---|---|---|---|
| NATAL | 20.00 | true | 2026-12-25 | false |

E depois:

```
{"ok": true, "codigo": "NATAL", "desconto_pct": 20.00}
```

**Procuro duas coisas: `"ok": true` e `20.00`.** Se as duas estiverem lá,
está feito.

## Passo 2 — testar na loja (2 minutos)

1. Abra https://beblue.shop
2. Ponha um par no carrinho.
3. No carrinho, campo "Tem cupom? Digite aqui", digite **natal** (pode ser
   minúsculo, a função normaliza) e clique em aplicar.
4. Tem que aparecer a linha "Desconto do cupom" com o valor.

Num par de R$ 69,00 o desconto é R$ 13,80. Num de R$ 49,90, R$ 9,98.

**Não feche o pedido no teste.** Só olhe o desconto aparecer e esvazie o
carrinho — pedido pendente baixa estoque.

## Passo 3 — só então postar

As artes do carrossel e dos stories anunciam CUPOM NATAL 20% OFF. Se você
postar antes do Passo 1, quem digitar NATAL vai ver "cupom inválido".

## O que o SQL corrige junto, e por quê

A tabela `cupons` foi feita em 01/12 para influenciador: quem divulga ganha
comissão por par. A `criar_pedido` credita essa comissão assim:

```sql
if v_cupom_id is not null then
  v_comissao := v_comissao + (coalesce(
    (select valor from comissao_produto where produto_id = v_prod.id), 0) * v_qtd);
end if;
```

A única condição é "tem cupom". A função não pergunta de quem é o cupom.
Como `comissao_produto` tem valor para todos os produtos (R$ 8,00 ou
R$ 10,00, que você definiu em 01/12), o NATAL geraria comissão também — para
ninguém.

Onde isso apareceria:

- **Lucro** no painel: a comissão é custo desde a migração 0011. Num par de
  R$ 69,00 o painel mostraria R$ 23,80 saindo (R$ 13,80 de desconto de
  verdade mais R$ 10,00 de comissão que não existe).
- **Relatório de comissão**: listaria "Campanha de Natal da loja" com
  comissão em aberto, como se houvesse dívida.
- **Sugestão de retirada**: mandaria segurar em caixa um dinheiro que não é
  de ninguém.

A correção é a coluna `gera_comissao` na tabela `cupons` mais um gatilho
`pedido_comissao` que zera a comissão quando o cupom é de campanha.

**Não reescrevi a `criar_pedido`.** O único texto que eu tenho dela é o do
arquivo 0008, e esse arquivo não descreve necessariamente o banco de hoje.
Reescrever por cima apagaria qualquer ajuste feito à mão no SQL Editor desde
setembro, inclusive na parte que baixa estoque. O gatilho resolve por fora,
sem encostar nela.

O cupom MATHEUS nasce com `gera_comissao = true` pelo valor padrão da coluna
e continua exatamente como está: ele é de influenciador e tem comissão a
pagar mesmo.

## Decisões que eu tomei e você pode mudar

| Decisão | Valor | Como mudar |
|---|---|---|
| Validade | Último dia 25/12, inclusive | `update public.cupons set validade = date '2026-12-31' where codigo = 'NATAL';` |
| Desconto | 20% | Troque `desconto_pct` do mesmo jeito. O limite da tabela é 50% |
| Acúmulo com cupom de vendedor | Não acumula | A loja só aceita um cupom por pedido; não precisa mexer |
| Desconto sobre a entrega | Não incide | É assim na `criar_pedido` desde a 0008, de propósito |

## Para desligar o cupom depois do Natal

```sql
update public.cupons set ativo = false
 where public.fn_norm_cupom(codigo) = 'NATAL';
```

Não apague a linha: o histórico dos pedidos aponta para `cupom_id`.
