# Passo a passo — ligar o e-mail para o cliente

Estado conferido em 03/12/2026. O painel na Vercel ja esta atualizado e a
loja ja esta no ar. Falta so o que esta aqui.

> **O problema nunca foi o Gmail.** O pedido de teste BB04954644 (id 182) foi
> para o status **Cancelado**, que nao dispara e-mail. A tabela de tentativas
> ficou zerada: a funcao nunca chegou a ser chamada, entao a senha de app
> nunca foi testada. Pode estar certa.
>
> **A opcao que dispara chama "Confirmado"**, nao "Pagamento confirmado" (eu
> vinha te dando o nome errado). E cuidado com a vizinha: **"Pago declarado"
> NAO dispara nada.**

---

## Passo 1 — migracao 0013

Abre: https://supabase.com/dashboard/project/czocwpxhdztdoslmaajg/sql/new

Cola e clica em **Run**:

```sql
alter table public.emails_enviados
  drop constraint if exists emails_enviados_tipo_check;

alter table public.emails_enviados
  add constraint emails_enviados_tipo_check
  check (tipo in ('recebido', 'recibo', 'entregue'));

create index if not exists emails_pedido_tipo
  on public.emails_enviados (pedido_id, tipo, status);
```

Sem isso o tipo novo de e-mail quebra — e quebra ate o registro do erro, o
que te deixaria sem pista nenhuma do que aconteceu.

---

## Passo 2 — republicar a funcao

A funcao que esta no ar e a antiga. Ela nao conhece o aviso de "pedido
recebido" e trata qualquer tipo desconhecido como recibo. Se o e-mail voltar
a funcionar antes desta troca, o cliente receberia um **comprovante de
pagamento no momento da compra**, antes de pagar.

**2a.** Abre o codigo novo:
https://raw.githubusercontent.com/robertodmoraescardoso-ctrl/gestao-sandalias/main/supabase/functions/enviar-email/index.ts

`Ctrl+A` depois `Ctrl+C`

**2b.** Abre a lista de funcoes:
https://supabase.com/dashboard/project/czocwpxhdztdoslmaajg/functions

**2c.** Clica em **enviar-email** (a que ja existe — **nao** crie outra)

**2d.** Vai na aba **Code**, ou nos tres pontinhos e **Edit function**

**2e.** Apaga tudo o que esta la, `Ctrl+V` o codigo novo, e clica em **Deploy**

---

## Passo 3 — compra de teste na loja

Abre: https://beblue.shop

1. Escolhe qualquer sandalia e adiciona ao carrinho
2. Segue ate o fim preenchendo **o seu e-mail de verdade**
3. Clica em **Ja paguei**

**Deve chegar o e-mail "Recebemos seu pedido".**

Esse e o e-mail novo, que sai na hora da compra. Ele nao e comprovante: diz
que o pedido chegou e que o recibo vem quando o pagamento for confirmado.

---

## Passo 4 — confirmar no painel

Abre: https://gestao-sandalias.vercel.app

1. Tela **Vendas**
2. Acha o pedido que voce acabou de fazer
3. Botao de status
4. Escolhe **Confirmado** — a opcao que diz *"Dinheiro na conta. Dispara o
   recibo por e-mail"*
5. Salva

**Deve chegar o recibo.**

> Nao escolha "Pago declarado". Parece a mesma coisa e nao e: ela serve para
> marcar que o cliente *disse* que pagou, antes de voce conferir o Pix.

---

## Passo 5 — desfazer o teste

O pedido de teste baixou estoque de verdade. No painel, muda o status dele
para **Cancelado** — o estoque volta sozinho.

---

## Se algum e-mail nao chegar

**Primeiro: olhe o spam.** Primeiro envio de um Gmail novo cai em spam com
frequencia. Se estiver la, marque "nao e spam" e os proximos passam.

Se nao estiver no spam, roda isto no SQL Editor:

```sql
select id, pedido_id, tipo, status, erro, enviado_em
  from emails_enviados
 order by id desc
 limit 10;
```

| O que aparece | O que significa |
|---|---|
| Nenhuma linha | A funcao nao foi chamada. O status escolhido nao dispara e-mail. |
| `status = erro` | A funcao rodou e falhou. A coluna `erro` diz o motivo. |
| `status = enviado` | O Gmail aceitou. O e-mail saiu — procure no spam. |

Erros mais comuns na coluna `erro`:

| Mensagem | Causa |
|---|---|
| `Invalid login` ou `535` | Senha de app errada, ou colada a senha da conta |
| `GMAIL_USER is not defined` | Segredo com nome errado |
| `Segredo faltando no projeto` | Um dos dois segredos nao foi cadastrado |
| `NAO_AUTORIZADO` | Chamada de fora do painel pedindo recibo. E a protecao funcionando. |

Manda o print da linha de erro que eu resolvo.

---

## Links, juntos

| Para que | Link |
|---|---|
| SQL Editor | https://supabase.com/dashboard/project/czocwpxhdztdoslmaajg/sql/new |
| Codigo novo da funcao | https://raw.githubusercontent.com/robertodmoraescardoso-ctrl/gestao-sandalias/main/supabase/functions/enviar-email/index.ts |
| Lista de funcoes | https://supabase.com/dashboard/project/czocwpxhdztdoslmaajg/functions |
| Log da funcao | https://supabase.com/dashboard/project/czocwpxhdztdoslmaajg/functions/enviar-email/logs |
| Segredos do Gmail | https://supabase.com/dashboard/project/czocwpxhdztdoslmaajg/settings/functions |
| Senha de app do Google | https://myaccount.google.com/apppasswords |
| Loja | https://beblue.shop |
| Painel | https://gestao-sandalias.vercel.app |
