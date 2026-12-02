# Passo a passo para finalizar

Estado conferido no banco em 02/12/2026.
Tudo o que falta e execucao no painel do Supabase. O codigo ja esta publicado.

| Etapa | Tempo | O que destrava |
|---|---|---|
| 1. SQL 0011 | 2 min | Lucro do painel passa a descontar comissao e desconto |
| 2. SQL 0012 | 2 min | Previsao de entrega e registro de e-mails |
| 3. Senha de app do Gmail | 5 min | Permite o envio |
| 4. Funcao de e-mail | 10 min | Recibo e aviso de entrega automaticos |
| 5. Corrigir grade 39-49 | 1 min | Dois modelos anunciando grade que nao existe |
| 6. Testar | 5 min | Confirma que funcionou |

Faca na ordem. A etapa 4 depende da 2 e da 3.

---

## Etapa 1 — SQL 0011

Sem isso o painel mostra lucro maior do que o real: a comissao do
influenciador nao e descontada e o desconto do cupom nao sai da receita.

1. Abra `https://raw.githubusercontent.com/robertodmoraescardoso-ctrl/gestao-sandalias/main/supabase/migrations/0011_comissao_no_resultado.sql`
2. `Ctrl+A` depois `Ctrl+C`
3. Abra `https://supabase.com/dashboard/project/czocwpxhdztdoslmaajg/sql/new`
4. `Ctrl+V` e clique em **Run** (botao verde, canto inferior direito)

Vao aparecer varias linhas amarelas com `NOTICE ... already exists, skipping`.
**Amarelo e normal** — e a migracao sendo cuidadosa com o que ja existe.
Só vermelho e erro. Se der vermelho, mande o print.

---

## Etapa 2 — SQL 0012

Cria o calendario de feriados, o calculo de dia util, a previsao de entrega
nos pedidos e a tabela que registra cada e-mail enviado.

1. Abra `https://raw.githubusercontent.com/robertodmoraescardoso-ctrl/gestao-sandalias/main/supabase/migrations/0012_entrega_e_email.sql`
2. `Ctrl+A` depois `Ctrl+C`
3. Abra `https://supabase.com/dashboard/project/czocwpxhdztdoslmaajg/sql/new`
4. `Ctrl+V` e **Run**

---

## Etapa 3 — Senha de app do Gmail

O envio sai do SMTP do proprio Gmail, nao de servico pago. Para isso o Google
exige verificacao em duas etapas ligada e uma senha de app de 16 letras.

A senha de app NAO e a senha da sua conta. Ela serve so para esse envio e pode
ser revogada sem mexer na conta.

1. Entre no Gmail com **usebeblue.sandalias@gmail.com**
2. Abra `https://myaccount.google.com/signinoptions/twosv`
   - Ligue a verificacao em duas etapas. Vai pedir um celular.
   - Sem isso o proximo passo nao existe no menu.
3. Abra `https://myaccount.google.com/apppasswords`
4. Em "Nome do app" escreva `beblue` e clique em **Criar**
5. Aparece uma senha de 16 letras em quatro blocos, tipo `abcd efgh ijkl mnop`
   - **Copie agora.** O Google nao mostra de novo.
   - Pode guardar com ou sem espacos, tanto faz.

---

## Etapa 4 — Funcao de e-mail

### 4a. Cadastrar os dois segredos

1. Abra `https://supabase.com/dashboard/project/czocwpxhdztdoslmaajg/settings/functions`
2. Em **Secrets**, clique em **Add new secret** e cadastre, um por vez:

| Nome | Valor |
|---|---|
| `GMAIL_USER` | `usebeblue.sandalias@gmail.com` |
| `GMAIL_APP_PASSWORD` | a senha de 16 letras da etapa 3 |

Escreva o nome exatamente assim, em maiusculas, com o tracinho de baixo.

### 4b. Publicar a funcao

1. Abra `https://raw.githubusercontent.com/robertodmoraescardoso-ctrl/gestao-sandalias/main/supabase/functions/enviar-email/index.ts`
2. `Ctrl+A` depois `Ctrl+C`
3. Abra `https://supabase.com/dashboard/project/czocwpxhdztdoslmaajg/functions`
4. Clique em **Deploy a new function** e escolha **Via editor**
5. No nome da funcao escreva exatamente: `enviar-email`
   - Com tracinho no meio. Se o nome mudar, o painel nao acha a funcao.
6. Apague o codigo de exemplo que vem na tela, `Ctrl+V` o codigo copiado
7. Clique em **Deploy function**

A primeira publicacao demora cerca de um minuto.

---

## Etapa 5 — Corrigir a grade 39-49

Dois modelos estao com a grade `39-49`, que nao existe. O correto e `39-40`.
Os dois estao com estoque zero nessa grade, entao nada e perdido: o SQL abaixo
renomeia a grade e soma o saldo, nao apaga.

1. Abra `https://supabase.com/dashboard/project/czocwpxhdztdoslmaajg/sql/new`
2. Cole e **Run**:

```sql
update produtos
   set tamanhos = (select jsonb_agg(case when t = '39-49' then '39-40' else t end order by ord)
                     from jsonb_array_elements_text(tamanhos) with ordinality as a(t, ord)),
       estoque  = (estoque - '39-49')
                  || jsonb_build_object('39-40',
                       coalesce((estoque->>'39-49')::int, 0) + coalesce((estoque->>'39-40')::int, 0))
 where cod in ('59112','59102')
   and tamanhos ? '39-49';
```

Deve responder `UPDATE 2`.

---

## Etapa 6 — Testar

### Lucro (etapa 1)

1. Abra o painel, tela **Financeiro** ou **Inicio**
2. O lucro deve ter **diminuido** em relacao ao que mostrava antes
3. Na tela **Cupons**, a comissao em aberto deve aparecer como custo

Se o lucro nao mudou, a 0011 nao entrou.

### E-mail (etapas 2, 3 e 4)

1. Abra a tela **Vendas**
2. Escolha um pedido **seu**, de teste, com um e-mail que voce acessa
3. Mude o status para **Pagamento confirmado**
4. O recibo deve chegar em menos de um minuto

Se nao chegar, confira em
`https://supabase.com/dashboard/project/czocwpxhdztdoslmaajg/functions/enviar-email/logs`.
Cada tentativa tambem fica registrada na tabela `emails_enviados`, com o erro
quando falha.

Erros mais comuns:

| Mensagem no log | Causa |
|---|---|
| `Invalid login` ou `535` | Senha de app errada, ou colada a senha da conta |
| `GMAIL_USER is not defined` | Segredo com nome errado na etapa 4a |
| `Could not find the table 'emails_enviados'` | Etapa 2 nao foi feita |

### Grade (etapa 5)

Abra `beblue.shop`, procure os dois SQUARE GLITER. A grade `39-49` nao deve
mais aparecer.

---

## Se algo der vermelho

Mande o print da mensagem. Com o texto do erro eu reproduzo num Postgres aqui,
corrijo e devolvo testado. Foi assim que os dois erros da 0011 foram achados.
