import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabaseClient'
import { brl, num, dataBR } from '../lib/format'
import { Page, PageHeader, Card, Badge, Empty, Button, Field, inputCls } from '../components/ui'
import Modal from '../components/Modal.jsx'

const statusInfo = {
  entregue: ['verde', 'Entregue'],
  confirmado: ['azul', 'Confirmado'],
  pago_declarado: ['azul', 'Pago declarado'],
  pendente: ['amarelo', 'Pendente'],
  cancelado: ['vermelho', 'Cancelado'],
}
const VALIDAS = ['entregue', 'confirmado', 'pago_declarado']

const CAMPOS = 'id, codigo, itens, total, cliente_nome, status, criado_em, forma_pagamento, parcelas, taxa_valor, valor_liquido, estoque_baixado, cupom, cupom_id, desconto_valor, comissao_valor, previsao_entrega, cliente_email, cliente_celular, modo_entrega'

/* Aviso pelo WhatsApp, com a mensagem pronta.

   Nao e envio automatico. O botao abre a conversa com o cliente no WhatsApp
   do proprio Roberto, com o texto ja escrito, e e ele quem toca em enviar.
   Escolha de 29/12/2026: e de graca, sai do numero da loja e fica pessoal.
   O automatico exigiria a API oficial do WhatsApp Business, paga por
   mensagem e com cadastro na Meta.

   O link precisa ser um <a> clicado pela pessoa. Abrir com window.open
   depois de salvar o status (que e assincrono) seria bloqueado pelo
   navegador como pop-up. */
const AVISA_WHATS = ['confirmado', 'enviado', 'entregue']

/* Celular so com digitos, no formato que o wa.me aceita: 55 + DDD + numero.
   A loja grava do jeito que o cliente digitou, entao chega com parenteses,
   traco, espaco, com ou sem o 55 na frente. */
function foneWhats(celular) {
  const d = String(celular || '').replace(/\D/g, '').replace(/^0+/, '')
  const com55 = d.length === 10 || d.length === 11 ? '55' + d : d
  return /^55\d{10,11}$/.test(com55) ? com55 : null
}

function primeiroNome(nome) {
  const n = String(nome || '').trim().split(/\s+/)[0] || ''
  return n ? n.charAt(0).toUpperCase() + n.slice(1).toLowerCase() : ''
}

function diaDaSemana(d) {
  if (!d) return ''
  return new Date(String(d).slice(0, 10) + 'T12:00:00')
    .toLocaleDateString('pt-BR', { weekday: 'long' })
}

/* Jeito de falar da Beblue no WhatsApp. O guia completo esta em
   GUIA-DE-VOZ-WHATSAPP.md, na raiz do repositorio. Em resumo: fala o
   Roberto, na primeira pessoa, com o primeiro nome do cliente; frase curta;
   sem emoji; no maximo um ponto de exclamacao; "a gente troca", nunca
   "efetuamos a troca"; e em vez de "conforto e qualidade", uma frase sobre
   o que o cliente comprou de fato.

   A loja e a Beblue. A sandalia e da marca Blue. */
const semAcento = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()

const totalPares = (pedido) =>
  (pedido.itens || []).reduce((s, i) => s + (Number(i.qtd) || 0), 0)

/* O que o pedido tem de especial, lido pelo nome do produto.
     3 pares ou mais        -> pedido grande
     2 pares                -> dois pares
     tem bordo no nome      -> a cor que esta virando tendencia
     branco (ou off white)
       com preto            -> a elegante
     branco sem outra cor   -> o basico bem feito
     qualquer outro         -> so o nome do modelo */
function perfilDoPedido(pedido) {
  const pares = totalPares(pedido)
  const item = (pedido.itens || [])[0] || {}
  const modelo = String(item.nome || '').trim()
  const n = semAcento(modelo)
  if (pares >= 3) return { tipo: 'muitos', pares }
  if (pares === 2) return { tipo: 'dois', pares }
  if (n.includes('bordo')) return { tipo: 'bordo', modelo }
  const branco = n.includes('branc') || n.includes('off white')
  if (branco && n.includes('pret')) return { tipo: 'elegante', modelo }
  if (branco) return { tipo: 'basico', modelo }
  return { tipo: 'outro', modelo }
}

/* Frase do modelo no momento em que o pagamento cai. */
function fraseConfirmado(perfil) {
  const m = perfil.modelo
  switch (perfil.tipo) {
    case 'muitos': return `São ${perfil.pares} pares, e já estou separando tudo com cuidado.`
    case 'bordo': return `Boa escolha a ${m}. O bordô é a cor que está virando tendência.`
    case 'elegante': return `A ${m} é das mais elegantes da Blue.`
    case 'basico': return `A ${m} é o básico bem feito, combina com tudo.`
    default: return ''
  }
}

/* Frase do modelo quando o pedido chega na mao do cliente. */
function fraseEntregue(perfil) {
  const m = perfil.modelo
  switch (perfil.tipo) {
    case 'muitos': return `Espero que use bastante os seus ${perfil.pares} pares.`
    case 'dois': return 'Espero que use bastante os dois pares.'
    case 'bordo': return `Espero que curta a ${m}. O bordô está virando tendência, e você saiu na frente.`
    case 'elegante': return `Espero que goste da ${m}. O branco com preto deixa qualquer roupa elegante.`
    case 'basico': return `Espero que goste da ${m}, o básico bem feito que vai com tudo.`
    default: return m ? `Espero que goste da ${m}.` : 'Espero que goste das sandálias.'
  }
}

function mensagemWhats(pedido, status) {
  const nome = primeiroNome(pedido.cliente_nome)
  const oi = nome ? `Oi, ${nome}!` : 'Oi!'
  const cod = pedido.codigo || pedido.id
  const retirada = (pedido.modo_entrega || 'entrega') === 'retirada'
  const abre = `${oi} Aqui é o Roberto, da Beblue.`
  const perfil = perfilDoPedido(pedido)
  const junta = (...partes) => partes.filter(Boolean).join(' ')

  if (status === 'confirmado') {
    const fim = retirada
      ? 'Está tudo separado para retirada na Rua Ibiapaba, 90, na Tamarineira. Me diz por aqui o melhor horário para você passar.'
      : pedido.previsao_entrega
        ? `A entrega chega até ${diaDaSemana(pedido.previsao_entrega)}, ${dataBR(pedido.previsao_entrega).slice(0, 5)}, e eu te aviso quando sair.`
        : 'Eu te aviso por aqui quando sair para entrega.'
    return junta(abre, `Seu pagamento do pedido ${cod} caiu, obrigado.`, fraseConfirmado(perfil), fim)
  }

  if (status === 'enviado') {
    return junta(abre, `Seu pedido ${cod} saiu para entrega agora.`,
      'Se precisar deixar recado na portaria, ou se outra pessoa for receber por você, me avisa por aqui.')
  }

  if (status === 'entregue') {
    const inicio = retirada
      ? `Obrigado por passar aqui para buscar o pedido ${cod}.`
      : `Seu pedido ${cod} acabou de ser entregue.`
    return junta(abre, inicio, fraseEntregue(perfil),
      'Se o tamanho não ficar certo, me chama por aqui que a gente troca.')
  }

  return ''
}

function linkWhats(pedido, status) {
  const fone = foneWhats(pedido.cliente_celular)
  if (!fone) return null
  const msg = mensagemWhats(pedido, status)
  return `https://wa.me/${fone}` + (msg ? `?text=${encodeURIComponent(msg)}` : '')
}

function dataHora(d) {
  if (!d) return '—'
  return new Date(d).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' })
}

export default function Vendas() {
  const [rows, setRows] = useState([])
  const [produtos, setProdutos] = useState([])
  const [filtro, setFiltro] = useState('validas')
  const [loading, setLoading] = useState(true)
  const [erro, setErro] = useState(null)
  const [trocar, setTrocar] = useState(null)
  const [cupomDe, setCupomDe] = useState(null)
  const [statusDe, setStatusDe] = useState(null)

  const carregar = () => {
    supabase.from('pedidos').select(CAMPOS)
      .order('criado_em', { ascending: false }).limit(300)
      .then(({ data, error }) => {
        if (error) setErro(error.message)
        setRows(data || []); setLoading(false)
      })
    supabase.from('produtos').select('id, cod, nome, preco, tamanhos, estoque, ativo')
      .order('nome')
      .then(({ data, error }) => {
        if (error) setErro(error.message)
        setProdutos(data || [])
      })
  }
  useEffect(carregar, [])

  const visiveis = rows.filter((r) =>
    filtro === 'validas' ? VALIDAS.includes(r.status)
    : filtro === 'todas' ? true : r.status === filtro)

  const itensResumo = (itens) =>
    (itens || []).map((i) => `${i.nome}${i.tamanho ? ` (${i.tamanho})` : ''} ×${i.qtd}`).join(', ')

  // Como o cliente pagou. "Pix" puro é o Pix direto na chave da loja, sem taxa.
  const comoPagou = (r) => {
    if (r.forma_pagamento === 'cartao') return `Cartão ${r.parcelas > 1 ? `${r.parcelas}×` : 'à vista'}`
    if (r.forma_pagamento === 'pix_infinitepay') return 'Pix (InfinitePay)'
    return 'Pix'
  }

  // O que sobra depois da taxa da maquineta — é este número que vira receita.
  const liquido = (r) => Number(r.valor_liquido ?? r.total) || 0

  /* Previsão gravada no pedido pelo banco, 3 dias úteis pulando feriado.
     Fica vermelha quando passou do prazo e o pedido ainda não foi entregue. */
  const previsao = (r) => {
    if ((r.modo_entrega || 'entrega') === 'retirada') return <span className="text-ink/35">retirada</span>
    if (!r.previsao_entrega) return <span className="text-ink/35">—</span>
    const atrasado = r.status !== 'entregue' && r.status !== 'cancelado'
      && new Date(r.previsao_entrega) < new Date(new Date().toDateString())
    return <span className={atrasado ? 'text-alerta font-medium' : ''}>
      {dataBR(r.previsao_entrega)}{atrasado && ' · atrasado'}
    </span>
  }

  const totalLiquido = visiveis.reduce((s, r) => s + liquido(r), 0)
  const totalTaxas = visiveis.reduce((s, r) => s + (Number(r.taxa_valor) || 0), 0)

  return (
    <Page>
      <PageHeader title="Vendas" subtitle="Pedidos vindos direto do seu site, atualizados automaticamente." />
      <Card title="Pedidos do site" right={
        <select className={inputCls + ' !py-1.5 !w-44'} value={filtro} onChange={(e) => setFiltro(e.target.value)}>
          <option value="validas">Vendas válidas</option>
          <option value="todas">Todos</option>
          <option value="entregue">Entregues</option>
          <option value="confirmado">Confirmados</option>
          <option value="pendente">Pendentes</option>
          <option value="cancelado">Cancelados</option>
        </select>
      }>
        {erro && <div className="bg-alerta/10 text-alerta text-sm rounded-md p-3 mb-3">Não foi possível carregar: {erro}</div>}
        {loading ? <Empty>Carregando…</Empty> : visiveis.length === 0 ? (
          <Empty>Nenhum pedido nesse filtro.</Empty>
        ) : (
          <div className="overflow-auto">
            <table className="w-full text-sm">
              <thead><tr className="text-left text-ink/45 text-xs border-b border-borda">
                <th className="py-2 pr-3">Data</th><th className="py-2 px-3">Código</th>
                <th className="py-2 px-3">Cliente</th><th className="py-2 px-3">Itens</th>
                <th className="py-2 px-3">Pago com</th>
                <th className="py-2 px-3">Previsão</th>
                <th className="py-2 px-3 text-right">Total</th>
                <th className="py-2 px-3 text-right">Líquido</th><th className="py-2 px-3">Status</th>
                <th className="py-2 pl-3"></th>
              </tr></thead>
              <tbody>{visiveis.map((r) => {
                const [tone, label] = statusInfo[r.status] || ['neutro', r.status]
                return (
                  <tr key={r.id} className="border-b border-borda/50">
                    <td className="py-2 pr-3 text-ink/60 whitespace-nowrap">{dataHora(r.criado_em)}</td>
                    <td className="py-2 px-3 font-medium">{r.codigo || '—'}</td>
                    <td className="py-2 px-3">{r.cliente_nome || '—'}</td>
                    <td className="py-2 px-3 text-ink/60 max-w-[300px]">{itensResumo(r.itens)}</td>
                    <td className="py-2 px-3 text-ink/60 whitespace-nowrap">{comoPagou(r)}</td>
                    <td className="py-2 px-3 text-ink/60 whitespace-nowrap">{previsao(r)}</td>
                    <td className="py-2 px-3 text-right tnum text-ink/60">{brl(r.total)}</td>
                    <td className="py-2 px-3 text-right tnum font-medium">
                      {brl(liquido(r))}
                      {Number(r.taxa_valor) > 0 && (
                        <div className="text-[11px] text-alerta font-normal">−{brl(r.taxa_valor)} taxa</div>
                      )}
                    </td>
                    <td className="py-2 px-3"><Badge tone={tone}>{label}</Badge></td>
                    <td className="py-2 pl-3 text-right whitespace-nowrap">
                      <button type="button" onClick={() => setStatusDe(r)}
                        className="text-xs font-medium text-ink/70 hover:text-ink px-2 py-1 rounded hover:bg-ink/5 mr-1">
                        Status
                      </button>
                      {AVISA_WHATS.includes(r.status) && linkWhats(r, r.status) && (
                        <a href={linkWhats(r, r.status)} target="_blank" rel="noopener noreferrer"
                          title="Abre a conversa com o cliente e a mensagem pronta. Você toca em enviar."
                          className="inline-block text-xs font-medium text-[#1d7a4a] hover:text-[#145c37] px-2 py-1 rounded hover:bg-[#1d7a4a]/10 mr-1">
                          WhatsApp
                        </a>
                      )}
                      <button type="button" onClick={() => setCupomDe(r)}
                        className="text-xs font-medium text-ink/70 hover:text-ink px-2 py-1 rounded hover:bg-ink/5 mr-1">
                        {r.cupom ? `Cupom ${r.cupom}` : 'Lançar cupom'}
                      </button>
                      {(r.itens || []).length > 0 && (
                        <button type="button" onClick={() => setTrocar(r)}
                          className="text-xs font-medium text-ink/70 hover:text-ink px-2 py-1 rounded hover:bg-ink/5">
                          Trocar item
                        </button>
                      )}
                    </td>
                  </tr>
                )
              })}</tbody>
            </table>

            <div className="flex flex-wrap justify-end gap-6 border-t border-borda mt-3 pt-3 text-sm">
              <div className="text-right">
                <div className="text-ink/45 text-[11px] uppercase tracking-wide">Taxas de cartão</div>
                <div className="font-display font-semibold tnum text-alerta">−{brl(totalTaxas)}</div>
              </div>
              <div className="text-right">
                <div className="text-ink/45 text-[11px] uppercase tracking-wide">Recebido (líquido)</div>
                <div className="font-display font-bold tnum">{brl(totalLiquido)}</div>
              </div>
            </div>
          </div>
        )}
      </Card>

      {trocar && (
        <TrocarItem pedido={trocar} produtos={produtos}
          onClose={() => setTrocar(null)}
          onSaved={() => { setTrocar(null); carregar() }} />
      )}

      {statusDe && (
        <MudarStatus pedido={statusDe}
          onClose={() => setStatusDe(null)}
          onSaved={() => { setStatusDe(null); carregar() }} />
      )}

      {cupomDe && (
        <CupomDoPedido pedido={cupomDe}
          onClose={() => setCupomDe(null)}
          onSaved={() => { setCupomDe(null); carregar() }} />
      )}
    </Page>
  )
}

/* Traduz a excecao crua do banco para uma frase util. A fn_trocar_item
   levanta erros no formato CODIGO|dado|dado, igual ao resto do sistema. */
function mensagemDoErro(bruto) {
  const t = String(bruto || '')
  if (t.includes('Could not find the function') || t.includes('PGRST202')) {
    return 'A função de troca ainda não existe no banco. Rode a migração 0017_troca_modelo.sql no SQL Editor do Supabase antes de usar esta tela.'
  }
  const m = t.match(/(SEM_ESTOQUE|SEM_PRODUTO|GRADE_INEXISTENTE|PRODUTO_NAO_ENCONTRADO|PRODUTO_INVALIDO|PEDIDO_NAO_ENCONTRADO|ITEM_NAO_ENCONTRADO|TAMANHO_INVALIDO)\|?([^"]*)/)
  if (!m) return t || 'Não foi possível concluir a troca.'
  const [, codigo, resto] = m
  const p = (resto || '').split('|')
  if (codigo === 'SEM_ESTOQUE')
    return `Não há estoque suficiente de "${p[0]}" no tamanho ${p[1]} — disponível: ${p[2]}. A troca não foi feita.`
  if (codigo === 'SEM_PRODUTO')
    return `O produto "${p[0]}" não foi encontrado no catálogo. Esse item do pedido não pode ser trocado por aqui.`
  if (codigo === 'GRADE_INEXISTENTE')
    return `O produto "${p[0]}" não tem a grade ${p[1]} cadastrada. Cadastre a grade antes de trocar.`
  if (codigo === 'PRODUTO_NAO_ENCONTRADO')
    return 'O modelo escolhido não existe mais no catálogo. Atualize a página e tente de novo.'
  if (codigo === 'PRODUTO_INVALIDO') return 'Escolha o modelo para onde a troca vai.'
  if (codigo === 'PEDIDO_NAO_ENCONTRADO') return 'Pedido não encontrado. Atualize a página e tente de novo.'
  if (codigo === 'ITEM_NAO_ENCONTRADO') return 'Item não encontrado no pedido. Atualize a página e tente de novo.'
  return 'Informe um tamanho válido.'
}

/* Troca de modelo e/ou tamanho de um item do pedido, com a diferenca de preco
   na tela antes de confirmar.

   Regra do dinheiro (Roberto, 28/12/2026): o pedido NAO e revalorizado. O
   preco_unit do item e o total continuam como estao, porque foi esse valor que
   entrou na conta. A diferenca e cobrada ou devolvida por fora, no Pix. Mesma
   logica do cupom retroativo em pedido ja pago.

   A diferenca usa o preco de tabela cheio do modelo novo (produtos.preco),
   sem reaplicar percentual de cupom. */
function TrocarItem({ pedido, produtos, onClose, onSaved }) {
  const itens = pedido.itens || []
  const [idx, setIdx] = useState(0)
  const [prodNovo, setProdNovo] = useState('')
  const [novo, setNovo] = useState('')
  const [salvando, setSalvando] = useState(false)
  const [erro, setErro] = useState(null)

  const item = itens[idx] || {}
  const atual = produtos.find((p) => String(p.id) === String(item.produto_id))

  /* Ao trocar de item, o modelo de destino volta a ser o proprio modelo do
     item — assim o caso comum (so o tamanho muda) ja vem pronto. */
  useEffect(() => {
    setProdNovo(item.produto_id ? String(item.produto_id) : '')
    setNovo(''); setErro(null)
  }, [idx, item.produto_id])

  // Modelos oferecidos: os ativos, mais o do proprio item se estiver inativo.
  const modelos = produtos.filter((p) => p.ativo || String(p.id) === String(item.produto_id))
  const destino = produtos.find((p) => String(p.id) === String(prodNovo)) || null
  const grades = Array.isArray(destino?.tamanhos) ? destino.tamanhos : []
  const estoqueDe = (p, t) => Number((p?.estoque || {})[t] ?? 0)

  const qtd = Number(item.qtd) || 0
  const precoPago = Number(item.preco_unit) || 0
  const precoNovo = Number(destino?.preco) || 0
  const diferenca = (precoNovo - precoPago) * qtd

  const mesmoModelo = Boolean(destino) && String(destino.id) === String(item.produto_id)
  const semMudanca = mesmoModelo && novo === (item.tamanho || '')

  // Com o estoque ja fora, a troca so passa se a grade de destino tiver pecas.
  const mexeEstoque = Boolean(pedido.estoque_baixado)
  const faltaEstoque = mexeEstoque && destino && novo && estoqueDe(destino, novo) < qtd

  const confirmar = async () => {
    setErro(null); setSalvando(true)
    const { error } = await supabase.rpc('fn_trocar_item', {
      p_pedido_id: pedido.id,
      p_item_index: idx,
      p_produto_novo: Number(prodNovo),
      p_tamanho_novo: novo,
    })
    setSalvando(false)
    if (error) return setErro(mensagemDoErro(error.message || error.hint))
    onSaved()
  }

  return (
    <Modal open onClose={onClose} title="Trocar item" width="max-w-lg">
      <div className="space-y-3">
        <div className="text-sm text-ink/60">
          Pedido <b className="text-ink">{pedido.codigo || pedido.id}</b>
          {pedido.cliente_nome ? <> · {pedido.cliente_nome}</> : null}
        </div>

        <Field label="Item do pedido">
          <select className={inputCls} value={idx} onChange={(e) => setIdx(Number(e.target.value))}>
            {itens.map((i, n) => (
              <option key={n} value={n}>
                {i.nome} · {i.tamanho || 'sem tamanho'} · {i.qtd} pç · {brl(i.preco_unit)}
              </option>
            ))}
          </select>
        </Field>

        {!atual ? (
          <div className="bg-alerta/10 text-alerta text-sm rounded-md p-3">
            Este item não está ligado a um produto do catálogo, então não dá para trocar por aqui.
          </div>
        ) : (
          <>
            <Field label="Trocar para o modelo">
              <select className={inputCls} value={prodNovo}
                onChange={(e) => { setProdNovo(e.target.value); setNovo(''); setErro(null) }}>
                <option value="">Escolha o modelo…</option>
                {modelos.map((p) => (
                  <option key={p.id} value={String(p.id)}>
                    {p.nome} — {brl(p.preco)}
                    {String(p.id) === String(item.produto_id) ? ' (mesmo modelo)' : ''}
                    {p.ativo ? '' : ' (inativo na loja)'}
                  </option>
                ))}
              </select>
            </Field>

            <Field label="No tamanho">
              <select className={inputCls} value={novo} disabled={!destino}
                onChange={(e) => { setNovo(e.target.value); setErro(null) }}>
                <option value="">{destino ? 'Escolha a grade…' : 'Escolha o modelo primeiro'}</option>
                {grades.map((t) => (
                  <option key={t} value={t}>
                    {t} — {num(estoqueDe(destino, t))} em estoque
                    {mesmoModelo && t === item.tamanho ? ' (atual)' : ''}
                  </option>
                ))}
              </select>
            </Field>

            <div className="border border-borda rounded-md p-3 text-sm space-y-1">
              <div className="flex justify-between gap-3">
                <span className="text-ink/50">Modelo</span>
                <b className="text-right">
                  {atual.nome}{destino && !mesmoModelo ? ` → ${destino.nome}` : ''}
                </b>
              </div>
              <div className="flex justify-between">
                <span className="text-ink/50">Tamanho</span>
                <b>{item.tamanho || '—'}{novo ? ` → ${novo}` : ''}</b>
              </div>
              <div className="flex justify-between">
                <span className="text-ink/50">Pares</span><b>{num(qtd)}</b>
              </div>
              <div className="flex justify-between">
                <span className="text-ink/50">Pago por par</span>
                <b className="tnum">{brl(precoPago)}</b>
              </div>
              <div className="flex justify-between">
                <span className="text-ink/50">Preço do modelo novo</span>
                <b className="tnum">{destino ? brl(precoNovo) : '—'}</b>
              </div>
            </div>

            {destino && novo && !semMudanca && (
              <div className={'rounded-md p-3 ' + (diferenca < 0 ? 'bg-sand/15 text-[#8a6b1c]' : 'bg-ink/5')}>
                <div className="text-[11px] uppercase tracking-wide opacity-60">
                  {diferenca > 0 ? 'Cliente paga' : diferenca < 0 ? 'Devolver ao cliente' : 'Sem diferença'}
                </div>
                <div className="font-display font-bold text-xl tnum">{brl(Math.abs(diferenca))}</div>
                <div className="text-xs mt-1 opacity-70">
                  ({brl(precoNovo)} − {brl(precoPago)}) × {num(qtd)} par{qtd === 1 ? '' : 'es'}
                </div>
              </div>
            )}

            {semMudanca && (
              <div className="bg-ink/5 text-ink/70 text-sm rounded-md p-3">
                Esse já é o modelo e o tamanho do item. Nada a trocar.
              </div>
            )}

            <p className="text-xs text-ink/45">
              {mexeEstoque
                ? `O estoque deste pedido já saiu. Ao confirmar, ${qtd} par(es) voltam para ${atual.nome} ${item.tamanho || '—'} e saem de ${destino ? destino.nome : 'modelo escolhido'} ${novo || ''}.`
                : 'O estoque deste pedido ainda não saiu (pedido pendente ou cancelado). A troca só corrige o que está registrado, sem mexer no estoque.'}
              {' '}O total do pedido e o faturamento não mudam — a diferença é cobrada ou devolvida por fora.
            </p>

            {faltaEstoque && (
              <div className="bg-sand/15 text-[#8a6b1c] text-sm rounded-md p-3">
                {destino.nome} no tamanho {novo} tem {num(estoqueDe(destino, novo))} em estoque e o pedido precisa de {num(qtd)}. A troca vai ser recusada.
              </div>
            )}
          </>
        )}

        {erro && <div className="bg-alerta/10 text-alerta text-sm rounded-md p-3">{erro}</div>}

        <div className="flex justify-end gap-2 pt-1">
          <Button variant="ghost" onClick={onClose}>Cancelar</Button>
          <Button onClick={confirmar} disabled={!atual || !destino || !novo || semMudanca || salvando}>
            {salvando ? 'Trocando…' : 'Confirmar troca'}
          </Button>
        </div>
      </div>
    </Modal>
  )
}


/* Lançar ou tirar o cupom de um pedido que já existe — o cliente comprou por
   indicação do influenciador e esqueceu de digitar o código.

   Quem decide o que acontece é o banco, pela fn_cupom_pedido, e a regra é o
   dinheiro: pedido ainda pendente recebe o desconto; pedido já pago recebe só
   a comissão, porque o valor cheio já entrou na conta. */
function CupomDoPedido({ pedido, onClose, onSaved }) {
  const [cupons, setCupons] = useState([])
  const [escolhido, setEscolhido] = useState(pedido.cupom || '')
  const [salvando, setSalvando] = useState(false)
  const [erro, setErro] = useState(null)

  useEffect(() => {
    supabase.from('cupons').select('codigo, influenciador, ativo').order('influenciador')
      .then(({ data, error }) => {
        if (error) setErro(error.message)
        setCupons(data || [])
      })
  }, [])

  const jaPago = pedido.status !== 'pendente'

  const salvar = async () => {
    setErro(null); setSalvando(true)
    const { error } = await supabase.rpc('fn_cupom_pedido', {
      p_pedido_id: pedido.id,
      p_codigo: escolhido || null,
    })
    setSalvando(false)
    if (error) {
      const m = String(error.message || '')
      if (m.includes('Could not find the function') || m.includes('PGRST202')) {
        return setErro('A função de cupom retroativo ainda não existe no banco. Rode a migração 0010_cupom_retroativo.sql no SQL Editor.')
      }
      if (m.includes('CUPOM_NAO_EXISTE')) return setErro('Esse cupom não existe.')
      if (m.includes('PEDIDO_NAO_ENCONTRADO')) return setErro('Pedido não encontrado. Atualize a página.')
      return setErro(m)
    }
    onSaved()
  }

  return (
    <Modal open onClose={onClose} title="Cupom do pedido" width="max-w-md">
      <div className="space-y-3">
        <div className="border border-borda rounded-md p-3 text-sm space-y-1">
          <div className="flex justify-between"><span className="text-ink/50">Pedido</span><b>{pedido.codigo || pedido.id}</b></div>
          <div className="flex justify-between"><span className="text-ink/50">Cliente</span><b>{pedido.cliente_nome || '—'}</b></div>
          <div className="flex justify-between"><span className="text-ink/50">Total</span><b className="tnum">{brl(pedido.total)}</b></div>
          {pedido.cupom && (
            <div className="flex justify-between">
              <span className="text-ink/50">Cupom atual</span>
              <b>{pedido.cupom} · comissão {brl(pedido.comissao_valor)}</b>
            </div>
          )}
        </div>

        <Field label="Cupom">
          <select className={inputCls} value={escolhido} onChange={(e) => setEscolhido(e.target.value)}>
            <option value="">Nenhum (remover o cupom)</option>
            {cupons.map((c) => (
              <option key={c.codigo} value={c.codigo}>
                {c.codigo} — {c.influenciador}{c.ativo ? '' : ' (desativado)'}
              </option>
            ))}
          </select>
        </Field>

        <div className={'text-sm rounded-md p-3 ' + (jaPago ? 'bg-sand/15 text-[#8a6b1c]' : 'bg-ink/5 text-ink/70')}>
          {jaPago ? (
            <>
              <b>Este pedido já foi pago.</b> O influenciador recebe a comissão, mas o cliente
              continua tendo pago o valor cheio — o desconto não é aplicado para trás, senão o
              faturamento do painel ficaria menor do que o dinheiro que entrou na conta.
              Se quiser devolver a diferença, é por fora.
            </>
          ) : (
            <>
              <b>Este pedido ainda está pendente.</b> Como o cliente não pagou, o desconto é
              aplicado e o total é recalculado junto com a comissão.
            </>
          )}
        </div>

        {erro && <div className="bg-alerta/10 text-alerta text-sm rounded-md p-3">{erro}</div>}

        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>Cancelar</Button>
          <Button onClick={salvar} disabled={salvando}>
            {salvando ? 'Salvando…' : escolhido ? 'Lançar cupom' : 'Remover cupom'}
          </Button>
        </div>
      </div>
    </Modal>
  )
}


/* Mudanca de status, com o e-mail do cliente saindo junto.

   So dois status disparam e-mail, escolha do Roberto em 02/12:
     confirmado -> recibo da compra
     entregue   -> aviso de que chegou

   O recibo sai em "confirmado" e nao em "pago_declarado" de proposito:
   pago_declarado e o cliente dizendo que pagou, nao o dinheiro na conta.
   Recibo de pagamento que nao entrou e problema. */
const STATUS = [
  ['pendente',       'Pendente',       'Cliente chegou no Pix e ainda não pagou'],
  ['pago_declarado', 'Pago declarado', 'Cliente diz que pagou. Confira o Pix antes de confirmar'],
  ['confirmado',     'Confirmado',     'Dinheiro na conta. Dispara o recibo por e-mail'],
  ['enviado',        'Saiu para entrega', 'A caminho do cliente'],
  ['entregue',       'Entregue',       'Na mão do cliente. Dispara o aviso por e-mail'],
  ['cancelado',      'Cancelado',      'Devolve o estoque'],
]
const DISPARA_EMAIL = { confirmado: 'recibo', entregue: 'entregue' }

function MudarStatus({ pedido, onClose, onSaved }) {
  const [novo, setNovo] = useState(pedido.status)
  const [enviarEmail, setEnviarEmail] = useState(true)
  const [salvando, setSalvando] = useState(false)
  const [erro, setErro] = useState(null)
  const [aviso, setAviso] = useState(null)
  const [salvo, setSalvo] = useState(false)

  const tipoEmail = DISPARA_EMAIL[novo]
  const fone = foneWhats(pedido.cliente_celular)
  const whats = AVISA_WHATS.includes(novo) && fone ? linkWhats(pedido, novo) : null
  const mudou = novo !== pedido.status
  const temEmail = Boolean(pedido.cliente_email)

  const salvar = async () => {
    setErro(null); setAviso(null); setSalvando(true)

    if (mudou) {
      const { error } = await supabase.from('pedidos').update({ status: novo }).eq('id', pedido.id)
      if (error) { setSalvando(false); return setErro(error.message) }
    }

    /* O e-mail sai depois do status gravado. Se ele falhar, a mudança de
       status continua valendo — o pedido é a verdade, o e-mail é o aviso. */
    if (tipoEmail && enviarEmail && temEmail) {
      const { data, error } = await supabase.functions.invoke('enviar-email', {
        body: { pedido_id: pedido.id, tipo: tipoEmail },
      })
      if (error || (data && data.ok === false)) {
        setSalvando(false)
        const m = (data && data.erro) || (error && error.message) || 'falha desconhecida'
        setSalvo(Boolean(whats))
        return setAviso(`Status salvo, mas o e-mail não saiu: ${m}. Veja em Cupons > histórico ou tente de novo.`)
      }
    }

    setSalvando(false)
    /* Quando o status tem aviso de WhatsApp, a janela fica aberta com o botao
       em destaque, para o Roberto avisar o cliente antes de fechar. */
    if (whats) return setSalvo(true)
    onSaved()
  }

  if (salvo) {
    return (
      <Modal open onClose={onSaved} title="Status do pedido" width="max-w-md">
        <div className="space-y-3">
          <div className="bg-[#1d7a4a]/10 text-[#145c37] text-sm rounded-md p-3">
            Status salvo como <b>{(STATUS.find(([v]) => v === novo) || [])[1] || novo}</b>.
            {tipoEmail && enviarEmail && temEmail && !aviso && <> O e-mail saiu para {pedido.cliente_email}.</>}
          </div>
          {aviso && <div className="bg-sand/15 text-[#8a6b1c] text-sm rounded-md p-3">{aviso}</div>}

          <div className="border border-borda rounded-md p-3 text-sm">
            <div className="text-ink/50 text-xs mb-1">Mensagem para {pedido.cliente_nome || 'o cliente'} · +{fone}</div>
            <div className="whitespace-pre-line">{mensagemWhats(pedido, novo)}</div>
          </div>

          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={onSaved}>Fechar</Button>
            <a href={whats} target="_blank" rel="noopener noreferrer" onClick={() => setTimeout(onSaved, 300)}
              className="inline-flex items-center rounded-md bg-[#1d7a4a] hover:bg-[#145c37] text-white text-sm font-semibold px-4 py-2">
              Avisar no WhatsApp
            </a>
          </div>
          <p className="text-xs text-ink/50">
            Abre a conversa com o cliente e a mensagem já escrita. Dá para mudar o texto antes de tocar em enviar.
          </p>
        </div>
      </Modal>
    )
  }

  return (
    <Modal open onClose={onClose} title="Status do pedido" width="max-w-md">
      <div className="space-y-3">
        <div className="border border-borda rounded-md p-3 text-sm space-y-1">
          <div className="flex justify-between"><span className="text-ink/50">Pedido</span><b>{pedido.codigo || pedido.id}</b></div>
          <div className="flex justify-between"><span className="text-ink/50">Cliente</span><b>{pedido.cliente_nome || '—'}</b></div>
          <div className="flex justify-between">
            <span className="text-ink/50">E-mail</span>
            <b className={temEmail ? '' : 'text-alerta'}>{pedido.cliente_email || 'não informado'}</b>
          </div>
          {pedido.previsao_entrega && (
            <div className="flex justify-between">
              <span className="text-ink/50">Previsão</span><b>{dataBR(pedido.previsao_entrega)}</b>
            </div>
          )}
        </div>

        <Field label="Status">
          <select className={inputCls} value={novo} onChange={(e) => setNovo(e.target.value)}>
            {STATUS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </Field>
        <p className="text-xs text-ink/50 -mt-1">
          {(STATUS.find(([v]) => v === novo) || [])[2]}
        </p>

        {tipoEmail && (
          temEmail ? (
            <label className="flex items-start gap-2 text-sm bg-ink/5 rounded-md p-3 cursor-pointer">
              <input type="checkbox" className="mt-0.5" checked={enviarEmail}
                onChange={(e) => setEnviarEmail(e.target.checked)} />
              <span>
                Enviar <b>{tipoEmail === 'recibo' ? 'o recibo' : 'o aviso de entrega'}</b> para {pedido.cliente_email}.
                {tipoEmail === 'recibo' && <> Só marque depois de conferir o Pix na conta.</>}
              </span>
            </label>
          ) : (
            <div className="bg-sand/15 text-[#8a6b1c] text-sm rounded-md p-3">
              Este pedido não tem e-mail do cliente, então nenhum aviso será enviado.
            </div>
          )
        )}

        {AVISA_WHATS.includes(novo) && (
          fone ? (
            <div className="text-sm bg-[#1d7a4a]/10 text-[#145c37] rounded-md p-3">
              Depois de salvar, aparece o botão <b>Avisar no WhatsApp</b> para +{fone}, com a mensagem pronta.
            </div>
          ) : (
            <div className="bg-sand/15 text-[#8a6b1c] text-sm rounded-md p-3">
              Este pedido não tem um celular válido, então não dá para avisar no WhatsApp.
            </div>
          )
        )}

        {novo === 'cancelado' && pedido.estoque_baixado && (
          <div className="bg-sand/15 text-[#8a6b1c] text-sm rounded-md p-3">
            Cancelar devolve as peças ao estoque automaticamente.
          </div>
        )}

        {aviso && <div className="bg-sand/15 text-[#8a6b1c] text-sm rounded-md p-3">{aviso}</div>}
        {erro && <div className="bg-alerta/10 text-alerta text-sm rounded-md p-3">{erro}</div>}

        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>Cancelar</Button>
          <Button onClick={salvar} disabled={salvando || (!mudou && !tipoEmail)}>
            {salvando ? 'Salvando…' : mudou ? 'Salvar' : 'Reenviar e-mail'}
          </Button>
        </div>
      </div>
    </Modal>
  )
}
