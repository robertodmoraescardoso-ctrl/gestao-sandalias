// ===========================================================================
// enviar-email — recibo de compra e aviso de entrega
//
// Roda no servidor do Supabase, nunca no navegador. Isso importa: a senha do
// Gmail fica guardada nos segredos do projeto e jamais chega ao cliente.
//
// Por que SMTP do Gmail e nao um servico tipo Resend: o remetente escolhido e
// um @gmail.com. Servico de e-mail so deixa enviar de dominio que voce
// comprova ser dono, e ninguem e dono do gmail.com. Enviando pelo SMTP do
// proprio Gmail o envio e legitimo e autenticado. Limite de 500 por dia,
// muito acima do movimento da loja.
//
// SEGREDOS a cadastrar no painel do Supabase (Edge Functions > Secrets):
//   GMAIL_USER          usebeblue.sandalias@gmail.com
//   GMAIL_APP_PASSWORD  senha de app de 16 letras gerada no Google
//
// Chamada:
//   POST /functions/v1/enviar-email   { "pedido_id": 123, "tipo": "recibo" }
//
//   tipo "recebido"  a loja acabou de registrar o pedido. Avisa o cliente de
//                    que a compra chegou e que o pagamento esta em conferencia.
//   tipo "recibo"    pagamento confirmado no painel. Vale como comprovante.
//   tipo "entregue"  pedido entregue.
//
// QUEM PODE CHAMAR O QUE
//   A loja chama com a chave publica, que esta a vista no JavaScript do site.
//   Por isso quem nao esta logado no painel so consegue disparar o "recebido",
//   so para pedido criado ha menos de 30 minutos, e so uma vez por pedido.
//   "recibo" e "entregue" exigem sessao do painel. Sem essa separacao qualquer
//   pessoa chutaria numeros de pedido, encheria a caixa dos clientes e
//   queimaria o limite diario de 500 envios do Gmail.
// ===========================================================================

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4'
import { SMTPClient } from 'https://deno.land/x/denomailer@1.6.0/mod.ts'

const MAR = '#012a9e', NAVY = '#021033', CREME = '#efe3d9', LINHA = '#ddd2c4'
const F = "-apple-system,'Segoe UI',Roboto,Arial,sans-serif"

const EMPRESA = {
  nome: 'Beblue Sandálias',
  cnpj: '69.122.704/0001-33',
  endereco: 'Rua Ibiapaba, 90 — Tamarineira, Recife/PE',
  whatsapp: '81 97342-5000',
  site: 'beblue.shop',
}

const brl = (v: number) =>
  'R$ ' + Number(v || 0).toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.')

const dataBR = (d: string | null) =>
  !d ? '—' : new Date(d + (d.length === 10 ? 'T12:00:00' : '')).toLocaleDateString('pt-BR')

const diaSemana = (d: string | null) =>
  !d ? '' : new Date(d + 'T12:00:00').toLocaleDateString('pt-BR', { weekday: 'long' })

const cabecalho = `
<tr><td style="background:${CREME};padding:26px 30px;text-align:center;border-bottom:3px solid ${MAR}">
  <div style="font:800 30px/1 ${F};letter-spacing:-.5px;color:${NAVY}">BE<span style="color:${MAR}">BLUE</span></div>
  <div style="font:600 10px/1 ${F};letter-spacing:3.5px;color:${NAVY};opacity:.65;margin-top:7px">SUA MELHOR ESCOLHA</div>
</td></tr>`

const rodape = (fiscal: boolean) => `
<tr><td style="background:${CREME};padding:20px 30px;border-top:1px solid ${LINHA}">
  <div style="font:600 13px/1.5 ${F};color:${NAVY}">${EMPRESA.nome}</div>
  <div style="font:400 12px/1.6 ${F};color:#5a5f72;margin-top:3px">
    CNPJ ${EMPRESA.cnpj} · MEI<br>${EMPRESA.endereco}<br>
    WhatsApp ${EMPRESA.whatsapp} · ${EMPRESA.site}
  </div>
  ${fiscal ? `<div style="font:400 11px/1.5 ${F};color:#8a8f9c;margin-top:12px;padding-top:11px;border-top:1px solid ${LINHA}">
    Este recibo comprova o pagamento da compra acima. <b>Não é documento fiscal.</b>
  </div>` : ''}
</td></tr>`

/* Tira o espaco do fim de cada linha e descarta linha vazia.

   Por que isso importa: o denomailer 1.6.0 codifica o corpo em
   quoted-printable e, antes do passe principal, troca "espaco + quebra de
   linha" pelo TEXTO "=20". O passe seguinte converte todo "=" em "=3d" —
   inclusive o "=" que ele mesmo acabou de inserir. O resultado chega como
   "=3d20", o cliente de e-mail decodifica o "=3d" de volta para "=", e o
   cliente ve "=20" escrito no meio do recibo.

   Dentro do template isso acontece nas linhas condicionais: quando o pedido
   nao tem cupom, "${cond ? linha(...) : ''}" deixa so a indentacao, e a
   linha passa a terminar em espaco. Limpar o HTML antes de enviar resolve
   sem depender de correcao na biblioteca. */
const limparHtml = (h: string) =>
  h.split('\n').map((l) => l.replace(/[ \t]+$/, '')).filter((l) => l !== '').join('\n')

const moldura = (miolo: string, fiscal: boolean) => `<!doctype html>
<html><body style="margin:0;padding:0;background:#f4f1ec">
<table width="100%" cellpadding="0" cellspacing="0" style="background:#f4f1ec;padding:24px 12px"><tr><td align="center">
<table width="620" cellpadding="0" cellspacing="0" style="max-width:620px;background:#fff;border-radius:10px;overflow:hidden">
${cabecalho}${miolo}${rodape(fiscal)}
</table></td></tr></table></body></html>`

const linha = (rot: string, val: string, forte = false, cor?: string) => `
<tr>
  <td style="font:${forte ? 600 : 400} ${forte ? 15 : 14}px/1.6 ${F};color:${cor || '#5a5f72'};padding:${forte ? '9px 0 0' : '4px 0'}">${rot}</td>
  <td align="right" style="font:${forte ? 700 : 400} ${forte ? 17 : 14}px/1.6 ${F};color:${cor || NAVY};padding:${forte ? '9px 0 0' : '4px 0'};white-space:nowrap">${val}</td>
</tr>`

function blocoEntrega(p: any) {
  const retirada = (p.modo_entrega || 'entrega') === 'retirada'
  const endereco = retirada
    ? `Retirada na loja<br>${EMPRESA.endereco}`
    : [p.endereco_rua, p.endereco_numero].filter(Boolean).join(', ')
      + (p.endereco_complemento ? ` — ${p.endereco_complemento}` : '')
      + `<br>${[p.endereco_bairro, p.endereco_cidade || 'Recife/PE'].filter(Boolean).join(' — ')}`
  const prazo = retirada
    ? 'Combine a retirada pelo WhatsApp.'
    : p.previsao_entrega
      ? `<div style="font:700 15px/1.4 ${F};color:${MAR};margin-top:11px">Previsão: até ${diaSemana(p.previsao_entrega)}, ${dataBR(p.previsao_entrega)}</div>
         <div style="font:400 12px/1.5 ${F};color:#5a5f72;margin-top:2px">3 dias úteis a partir da compra.</div>`
      : ''
  return `
<tr><td style="padding:22px 30px 26px">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:${CREME};border-radius:8px">
    <tr><td style="padding:15px 17px">
      <div style="font:700 11px/1 ${F};letter-spacing:1.8px;color:${MAR}">${retirada ? 'RETIRADA' : 'ENTREGA'}</div>
      <div style="font:400 14px/1.6 ${F};color:${NAVY};margin-top:7px">${endereco}</div>
      ${typeof prazo === 'string' && prazo.startsWith('<') ? prazo : `<div style="font:400 14px/1.6 ${F};color:${NAVY};margin-top:9px">${prazo}</div>`}
    </td></tr>
  </table>
</td></tr>`
}

/* Itens e totais. O recibo e o aviso de pedido recebido mostram a mesma
   conta; o que muda e o cabecalho e o fecho. */
function blocoItensETotais(p: any, rotuloTotal = 'Total') {
  const itens = (p.itens || []).map((i: any) => {
    const qtd = Number(i.qtd || 0), unit = Number(i.preco_unit || 0)
    return `<tr>
      <td style="padding:9px 0;border-bottom:1px solid #eee">
        <div style="font:600 14px/1.4 ${F};color:${NAVY}">${i.nome || 'Produto'}</div>
        <div style="font:400 13px/1.4 ${F};color:#8a8f9c">${i.tamanho ? `Grade ${i.tamanho} · ` : ''}${qtd} ${qtd > 1 ? 'pares' : 'par'} × ${brl(unit)}</div>
      </td>
      <td align="right" style="padding:9px 0;border-bottom:1px solid #eee;font:600 15px/1.4 ${F};color:${NAVY};white-space:nowrap">${brl(qtd * unit)}</td>
    </tr>`
  }).join('')

  const produtos = (p.itens || []).reduce((s: number, i: any) => s + Number(i.qtd || 0) * Number(i.preco_unit || 0), 0)
  const desconto = Number(p.desconto_valor || 0)
  const taxa = Number(p.taxa_entrega || 0)

  return `
<tr><td style="padding:22px 30px 0">
  <div style="font:700 11px/1 ${F};letter-spacing:1.8px;color:#8a8f9c;margin-bottom:10px">ITENS</div>
  <table width="100%" cellpadding="0" cellspacing="0">${itens}</table>
</td></tr>

<tr><td style="padding:16px 30px 0">
  <table width="100%" cellpadding="0" cellspacing="0">
    ${linha('Produtos', brl(produtos))}
    ${desconto > 0 ? linha(`Cupom ${p.cupom || ''}`, '− ' + brl(desconto), false, '#1d7a7a') : ''}
    ${taxa > 0 ? linha('Entrega em Recife', brl(taxa)) : ''}
    <tr><td colspan="2" style="border-top:2px solid ${NAVY};padding-top:2px"></td></tr>
    ${linha(rotuloTotal, brl(p.total), true)}
  </table>
</td></tr>`
}

const blocoCliente = (p: any) => `
<tr><td style="padding:22px 30px 0">
  <div style="font:700 11px/1 ${F};letter-spacing:1.8px;color:#8a8f9c;margin-bottom:8px">CLIENTE</div>
  <div style="font:600 15px/1.5 ${F};color:${NAVY}">${p.cliente_nome || '—'}</div>
  <div style="font:400 14px/1.5 ${F};color:#5a5f72">${[p.cliente_email, p.cliente_celular].filter(Boolean).join(' · ')}</div>
</td></tr>`

/* Sai no momento da compra, antes de o pagamento ser conferido. Nao e
   comprovante: o comprovante e o recibo, que sai depois da confirmacao. */
function htmlRecebido(p: any) {
  const miolo = `
<tr><td style="padding:26px 30px 0">
  <div style="font:700 11px/1 ${F};letter-spacing:2.5px;color:${MAR}">PEDIDO RECEBIDO</div>
  <div style="font:800 26px/1.2 ${F};color:${NAVY};margin-top:9px">Pedido ${p.codigo || p.id}</div>
  <div style="font:400 15px/1.6 ${F};color:#5a5f72;margin-top:11px">
    Oi${p.cliente_nome ? ', ' + String(p.cliente_nome).split(' ')[0] : ''}. Recebemos seu pedido e já separamos as peças.
    Assim que o pagamento cair, você recebe o recibo por aqui.
  </div>
</td></tr>

${blocoItensETotais(p)}
${blocoEntrega(p)}

<tr><td style="padding:4px 30px 26px">
  <div style="font:400 14px/1.6 ${F};color:#5a5f72;margin-bottom:14px">
    Qualquer dúvida, é só chamar no WhatsApp. Troca de tamanho a gente resolve sem complicação.
  </div>
  <table cellpadding="0" cellspacing="0"><tr>
    <td style="background:${MAR};border-radius:7px">
      <a href="https://wa.me/5581973425000" style="display:inline-block;padding:12px 22px;font:700 14px/1 ${F};color:#fff;text-decoration:none">Falar no WhatsApp</a>
    </td>
  </tr></table>
</td></tr>`
  return moldura(miolo, false)
}

function htmlRecibo(p: any) {
  const miolo = `
<tr><td style="padding:26px 30px 0">
  <div style="font:700 11px/1 ${F};letter-spacing:2.5px;color:${MAR}">RECIBO DE COMPRA</div>
  <div style="font:800 26px/1.2 ${F};color:${NAVY};margin-top:9px">Pedido ${p.codigo || p.id}</div>
  <div style="font:400 14px/1.5 ${F};color:#5a5f72;margin-top:4px">Pago em ${new Date(p.criado_em).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}</div>
</td></tr>

${blocoCliente(p)}
${blocoItensETotais(p, 'Total pago')}

<tr><td style="padding:7px 30px 0">
  <div style="font:400 13px/1.5 ${F};color:#5a5f72">Pago via ${p.forma_pagamento === 'cartao' ? 'cartão' : 'Pix'}</div>
</td></tr>

${blocoEntrega(p)}`
  return moldura(miolo, true)
}

function htmlEntregue(p: any) {
  const miolo = `
<tr><td style="padding:26px 30px 0">
  <div style="font:700 11px/1 ${F};letter-spacing:2.5px;color:${MAR}">SEU PEDIDO CHEGOU</div>
  <div style="font:800 26px/1.25 ${F};color:${NAVY};margin-top:9px">Entregue</div>
  <div style="font:400 15px/1.6 ${F};color:#5a5f72;margin-top:9px">
    Oi${p.cliente_nome ? ', ' + String(p.cliente_nome).split(' ')[0] : ''}. Seu pedido
    <b style="color:${NAVY}">${p.codigo || p.id}</b> foi entregue. Obrigado pela compra.
  </div>
  <div style="font:400 15px/1.6 ${F};color:#5a5f72;margin-top:12px">
    Se algo não estiver certo — tamanho, cor, qualquer coisa — me chama no WhatsApp.
    Troca de tamanho a gente resolve sem complicação.
  </div>
</td></tr>

<tr><td style="padding:22px 30px 26px">
  <table cellpadding="0" cellspacing="0"><tr>
    <td style="background:${MAR};border-radius:7px">
      <a href="https://wa.me/5581973425000" style="display:inline-block;padding:12px 22px;font:700 14px/1 ${F};color:#fff;text-decoration:none">Falar no WhatsApp</a>
    </td>
  </tr></table>
</td></tr>`
  return moldura(miolo, false)
}

/* A loja pode pedir o recibo, mas pedir nao basta: esta funcao confere o
   pagamento direto com a InfinitePay, usando order_nsu, transaction_nsu e
   slug que a confirmar_pagamento_online gravou no proprio pedido. O
   navegador manda so o id; nao existe campo que o cliente possa forjar.

   O handle e publico (ja aparece no JavaScript da loja), entao fica aqui
   mesmo. Pode ser trocado pelo segredo INFINITEPAY_HANDLE sem mexer no
   codigo. */
/* Versao do contrato desta funcao. A loja pergunta antes de disparar o aviso
   de pedido recebido: a versao 1 nao conhece esse tipo e trataria como
   recibo, mandando um comprovante de pagamento para quem ainda nao pagou.
   Enquanto a versao publicada for a 1, a loja fica quieta sozinha. */
const VERSAO = 2

const IP_HANDLE = Deno.env.get('INFINITEPAY_HANDLE') || 'roberto-moraes-4bh'

async function pagamentoConfirmadoNaInfinitePay(p: any): Promise<boolean> {
  try {
    const resp = await fetch('https://api.checkout.infinitepay.io/payment_check', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        handle: IP_HANDLE,
        order_nsu: p.codigo,
        transaction_nsu: p.ip_transaction_nsu,
        slug: p.ip_slug,
      }),
    })
    if (!resp.ok) return false
    const d = await resp.json().catch(() => ({}))
    return Boolean(d.paid)
  } catch (_) {
    return false
  }
}

Deno.serve(async (req) => {
  const cors = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'authorization, content-type, apikey',
  }
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })

  const db = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  )

  let pedido_id: number | null = null
  let tipo = 'recibo'

  try {
    const corpo = await req.json()
    pedido_id = Number(corpo.pedido_id)
    tipo = ['recebido', 'recibo', 'entregue'].includes(corpo.tipo) ? corpo.tipo : 'recibo'
    if (!pedido_id) throw new Error('pedido_id ausente')

    /* QUEM ESTA CHAMANDO. A loja manda a chave publica, que esta a vista no
       JavaScript do site; o painel manda a sessao de quem fez login. Se o
       token nao resolve para um usuario, a chamada veio de fora do painel. */
    const token = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '')
    let doPainel = false
    try {
      const { data } = await db.auth.getUser(token)
      doPainel = Boolean(data?.user)
    } catch (_) { doPainel = false }

    // Sem sessao do painel, so "recebido" e "recibo" — cada um com sua prova.
    if (!doPainel && tipo !== 'recebido' && tipo !== 'recibo') {
      throw new Error('NAO_AUTORIZADO')
    }

    const { data: p, error } = await db.from('pedidos').select('*').eq('id', pedido_id).single()
    if (error) throw error

    const jaSaiu = async (t: string) => {
      const { count } = await db.from('emails_enviados')
        .select('id', { count: 'exact', head: true })
        .eq('pedido_id', pedido_id).eq('tipo', t).eq('status', 'enviado')
      return (count || 0) > 0
    }

    /* Recibo so sai uma vez, e a regra vale para o painel tambem. Sem isso o
       cliente receberia dois: o automatico, quando a InfinitePay aprova, e o
       do "Confirmado" que o Roberto marca depois. Se o automatico falhou, nao
       ha registro "enviado" e o do painel sai normalmente. */
    if (tipo === 'recibo' && await jaSaiu('recibo')) {
      return new Response(JSON.stringify({ ok: true, versao: VERSAO, pulado: 'JA_ENVIADO' }),
        { headers: { ...cors, 'Content-Type': 'application/json' } })
    }

    if (!doPainel && tipo === 'recebido') {
      // So para pedido recem-criado, senao vira ferramenta de spam.
      const idadeMin = (Date.now() - new Date(p.criado_em).getTime()) / 60000
      if (!(idadeMin >= 0 && idadeMin <= 30)) throw new Error('NAO_AUTORIZADO')
      if (await jaSaiu('recebido')) throw new Error('JA_ENVIADO')
    }

    if (!doPainel && tipo === 'recibo') {
      // O pedido precisa ter passado pela InfinitePay...
      if (!p.ip_transaction_nsu || !p.ip_slug) throw new Error('NAO_AUTORIZADO')
      // ...e a InfinitePay precisa confirmar que o dinheiro entrou.
      if (!await pagamentoConfirmadoNaInfinitePay(p)) {
        throw new Error('PAGAMENTO_NAO_CONFIRMADO')
      }
    }

    if (!p.cliente_email) throw new Error('Pedido sem e-mail do cliente')

    const assunto =
      tipo === 'recebido' ? `Recebemos seu pedido ${p.codigo || p.id}`
      : tipo === 'recibo' ? `Recibo da sua compra — pedido ${p.codigo || p.id}`
      :                     `Seu pedido ${p.codigo || p.id} foi entregue`

    const html =
      tipo === 'recebido' ? htmlRecebido(p)
      : tipo === 'recibo' ? htmlRecibo(p)
      :                     htmlEntregue(p)

    // O Google mostra a senha de app em quatro blocos separados por espaco
    // ("abcd efgh ijkl mnop"). O SMTP nao aceita os espacos. Tirar aqui para
    // que tanto faz como a senha foi colada no cadastro do segredo.
    const gmailUser = (Deno.env.get('GMAIL_USER') ?? '').trim()
    const gmailPass = (Deno.env.get('GMAIL_APP_PASSWORD') ?? '').replace(/\s/g, '')

    if (!gmailUser || !gmailPass) {
      throw new Error(
        'Segredo faltando no projeto: cadastre GMAIL_USER e GMAIL_APP_PASSWORD ' +
        'em Project Settings > Edge Functions > Secrets.'
      )
    }

    const smtp = new SMTPClient({
      connection: {
        hostname: 'smtp.gmail.com',
        port: 465,
        tls: true,
        auth: { username: gmailUser, password: gmailPass },
      },
    })
    await smtp.send({
      from: `${EMPRESA.nome} <${gmailUser}>`,
      to: p.cliente_email,
      subject: assunto,
      content: 'Seu cliente de e-mail não exibe HTML. Veja o pedido em beblue.shop.',
      html: limparHtml(html),
    })
    await smtp.close()

    await db.from('emails_enviados').insert({
      pedido_id, tipo, destino: p.cliente_email, assunto, status: 'enviado',
    })

    return new Response(JSON.stringify({ ok: true, versao: VERSAO, destino: p.cliente_email }),
      { headers: { ...cors, 'Content-Type': 'application/json' } })

  } catch (e) {
    const msg = String(e?.message || e)

    /* Registra a falha para dar para ver e reenviar depois.

       O try aqui dentro nao e preciosismo. O objeto que o supabase-js devolve
       NAO e uma Promise de verdade: ele tem .then e nao tem .catch. Chamar
       .catch nele levanta "TypeError: .catch is not a function" DENTRO do
       catch, onde ninguem mais pega, e o worker inteiro morre. O Supabase
       responde "Internal Server Error" (HTTP 500), sem JSON e sem registro.
       Era o que acontecia com qualquer erro: senha de Gmail errada, pedido
       inexistente, NAO_AUTORIZADO. A tabela emails_enviados nunca recebia a
       linha de erro e o painel so sabia dizer "falha desconhecida". */
    if (pedido_id) {
      try {
        await db.from('emails_enviados').insert({
          pedido_id, tipo, destino: 'desconhecido', status: 'erro', erro: msg.slice(0, 500),
        })
      } catch (_) {
        // registrar a falha nao pode virar uma segunda falha
      }
    }
    return new Response(JSON.stringify({ ok: false, versao: VERSAO, erro: msg }),
      { status: 400, headers: { ...cors, 'Content-Type': 'application/json' } })
  }
})
