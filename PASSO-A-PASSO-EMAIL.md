# Passo a passo — ligar o e-mail para o cliente

> **09/12/2026, 14h40 — os Passos 1 e 2 estao FEITOS.** Conferidos de fora,
> nao por palpite:
>
> | O que | Como foi conferido | Resultado |
> |---|---|---|
> | Migracao 0013 | `pg_get_constraintdef` no SQL Editor | `CHECK (tipo = ANY (ARRAY['recebido','recibo','entregue']))` |
> | Funcao publicada | chamada direta, sem pedido_id | `{"ok":false,"versao":2,...}` |
> | Protecao da funcao | aviso de entrega disparado de fora do painel | `NAO_AUTORIZADO`, recusado |
> | Loja no ar | arquivo lido em beblue.shop | portao de versao presente |
>
> **A automacao esta ligada.** Falta so o Passo 3 (compra de teste).
>
> Os Passos 1 e 2 abaixo ficam como registro. Nao precisa refazer.

Estado conferido em 09/12/2026. O painel na Vercel ja esta atualizado e a
loja ja esta no ar.

> **A loja ja esta segura mesmo sem esses dois passos.** Ela pergunta a
> versao da funcao antes de pedir o aviso de compra, e enquanto a funcao
> publicada for a antiga ela nao pede nada. Ou seja: ninguem vai receber
> comprovante antes de pagar, e nao ha pressa. O que falta e so **ligar** o
> aviso de compra, nao consertar nada quebrado.
>
> No instante em que voce fizer o Passo 2, a automacao liga sozinha. Nao
> precisa mexer na loja depois, nem me chamar.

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

**2e.** **Clique uma vez dentro da area do codigo** antes do `Ctrl+A`. Sem
isso o `Ctrl+A` seleciona a pagina do navegador, o `Delete` nao apaga nada e
o `Ctrl+V` so acrescenta — o arquivo fica duplicado e a funcao nem sobe
("Identifier 'createClient' has already been declared"). Ja aconteceu uma vez.

**2f.** `Ctrl+A` (o texto tem de ficar marcado em azul), `Delete` (o editor
tem de ficar vazio, so a linha 1), `Ctrl+V`

**2g.** Role ate o fim e confira: a ultima linha tem de ser **425**. Se
aparecer o dobro disso, duplicou — repita o 2f.

**2h.** **Deploy**

> **Faca o Passo 1 antes deste.** A funcao nova grava o tipo `recebido` na
> tabela `emails_enviados`. Sem a migracao, esse insert bate na restricao
> antiga e o e-mail falha.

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


---

## Por que eu nao fiz isso para voce

Voce pediu para eu fazer tudo. Tentei pelos tres caminhos que existem e os
tres estao fechados nesta sessao:

| Caminho | O que acontece |
|---|---|
| Conector do Supabase | Autorizado na organizacao errada (a "Beblue" que a integracao do Vercel criou). Lista **zero** projetos, nao enxerga o `czocwpxhdztdoslmaajg`. |
| Token da API do Supabase | Foi salvo, mas o proxy nao injeta o cabecalho. A API responde 401 em toda chamada. |
| Seu computador (Remote Control) | Nenhuma das tres pastas do RANIN-04 pode ser usada por uma sessao na nuvem, e nenhuma delas e a do Beblue. |

Codigo eu publico sozinho (os dois repositorios estao atualizados no
GitHub). Banco e Edge Function do Supabase, nao.

**Se quiser que eu passe a fazer esses dois tipos de passo sozinho**, da
para resolver de uma vez: reconecte o conector do Supabase escolhendo, na
tela de autorizacao, a organizacao que **realmente tem** o projeto Beblue —
nao a `vercel_icfg_...`. Feito isso, migracao e deploy de funcao passam a
ser minha parte, e voce para de colar codigo no navegador.
