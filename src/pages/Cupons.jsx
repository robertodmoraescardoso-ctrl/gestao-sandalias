import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabaseClient'
import { brl, dataBR, num } from '../lib/format'
import { Page, PageHeader, Card, Button, Badge, Field, inputCls, Empty, Kpi } from '../components/ui'
import Modal from '../components/Modal.jsx'

/* Aviso de falha de carregamento. Sem ele, consulta que falha cai no
   `data || []` e a tela mostra "nenhum registro" — indistinguível de não ter
   nenhum. Regra 9 do CLAUDE.md. */
function ErroCarga({ msg }) {
  if (!msg) return null
  return (
    <div className="bg-alerta/10 text-alerta text-sm rounded-md p-3 mb-4">
      Não foi possível carregar: {msg}
      <div className="text-xs mt-1 text-alerta/80">
        O que aparece abaixo pode estar incompleto. Recarregue antes de pagar qualquer comissão.
      </div>
    </div>
  )
}

const VAZIO = { codigo: '', influenciador: '', contato: '', desconto_pct: 10, validade: '', observacao: '' }

export default function Cupons() {
  const [linhas, setLinhas] = useState([])
  const [comissoes, setComissoes] = useState([])
  const [erro, setErro] = useState(null)
  const [loading, setLoading] = useState(true)
  const [open, setOpen] = useState(false)
  const [editandoId, setEditandoId] = useState(null)
  const [f, setF] = useState(VAZIO)
  const [salvando, setSalvando] = useState(false)
  const [erroForm, setErroForm] = useState(null)
  const [verInativos, setVerInativos] = useState(false)
  const [pagando, setPagando] = useState(null)

  const load = async () => {
    const [c, v] = await Promise.all([
      supabase.from('cupons').select('*').order('influenciador'),
      supabase.from('v_comissoes').select('*'),
    ])
    const e = c.error || v.error
    setErro(e ? e.message : null)
    setLinhas(c.data || [])
    setComissoes(v.data || [])
    setLoading(false)
  }
  useEffect(() => { load() }, [])

  // junta o cadastro com o que cada cupom já vendeu
  const porId = Object.fromEntries(comissoes.map((v) => [v.cupom_id, v]))
  const ativos = linhas.filter((l) => l.ativo)
  const visiveis = verInativos ? linhas : ativos

  const soma = (campo) => comissoes.reduce((s, v) => s + Number(v[campo] || 0), 0)
  const totalAberto = soma('comissao_aberta')
  const totalPago = soma('comissao_paga')
  const totalVendido = soma('faturamento')
  const totalDesconto = soma('desconto_dado')

  const abrirNovo = () => { setEditandoId(null); setF(VAZIO); setErroForm(null); setOpen(true) }
  const abrirEdicao = (l) => {
    setEditandoId(l.id)
    setF({
      codigo: l.codigo || '', influenciador: l.influenciador || '', contato: l.contato || '',
      desconto_pct: l.desconto_pct ?? 10, validade: l.validade || '', observacao: l.observacao || '',
    })
    setErroForm(null); setOpen(true)
  }
  const fechar = () => { setOpen(false); setEditandoId(null); setErroForm(null) }

  const salvar = async () => {
    if (!f.codigo.trim() || !f.influenciador.trim()) return setErroForm('Informe o código e o nome.')
    const pct = Number(f.desconto_pct)
    if (!(pct > 0 && pct <= 50)) return setErroForm('O desconto precisa ficar entre 1% e 50%.')
    setErroForm(null); setSalvando(true)
    const dados = {
      codigo: f.codigo.trim().toUpperCase(),
      influenciador: f.influenciador.trim(),
      contato: f.contato.trim() || null,
      desconto_pct: pct,
      validade: f.validade || null,
      observacao: f.observacao.trim() || null,
    }
    const { error } = editandoId
      ? await supabase.from('cupons').update(dados).eq('id', editandoId)
      : await supabase.from('cupons').insert(dados)
    setSalvando(false)
    if (error) {
      return setErroForm(/duplicate|unique/i.test(error.message)
        ? 'Já existe um cupom com esse código.' : error.message)
    }
    fechar(); load()
  }

  /* Cupom não se apaga: ele está preso a pedidos já feitos, e apagar deixaria
     venda sem origem. Desliga. Regra 8 do CLAUDE.md. */
  const alternar = async (l) => {
    const acao = l.ativo ? 'desativar' : 'reativar'
    if (!confirm(`Quer ${acao} o cupom ${l.codigo}, de ${l.influenciador}?`)) return
    const { error } = await supabase.from('cupons').update({ ativo: !l.ativo }).eq('id', l.id)
    if (error) return alert(error.message)
    load()
  }

  return (
    <Page>
      <PageHeader title="Cupons e comissões"
        subtitle="Cada influenciador tem um código. O cliente ganha desconto, o influenciador acumula comissão por par vendido."
        right={<Button onClick={abrirNovo}>Novo cupom</Button>} />

      <ErroCarga msg={erro} />

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-6">
        <Kpi label="Comissão em aberto" value={brl(totalAberto)} hint="ainda não paga"
          tone={totalAberto > 0 ? 'negativo' : 'default'} />
        <Kpi label="Já pago" value={brl(totalPago)} />
        <Kpi label="Vendido por cupom" value={brl(totalVendido)} />
        <Kpi label="Desconto concedido" value={brl(totalDesconto)} />
      </div>

      <Card title="Cupons" right={
        linhas.length > ativos.length && (
          <label className="text-xs text-ink/60 flex items-center gap-1.5 cursor-pointer">
            <input type="checkbox" checked={verInativos} onChange={(e) => setVerInativos(e.target.checked)} />
            Mostrar desativados
          </label>
        )
      }>
        {loading ? <Empty>Carregando…</Empty> : visiveis.length === 0 ? (
          <Empty>{linhas.length === 0 ? 'Nenhum cupom criado ainda.' : 'Nenhum cupom ativo.'}</Empty>
        ) : (
          <div className="overflow-auto">
            <table className="w-full text-sm">
              <thead><tr className="text-left text-ink/45 text-xs border-b border-borda">
                <th className="py-2 pr-3">Código</th><th className="py-2 px-3">Influenciador</th>
                <th className="py-2 px-3 text-right">Desconto</th>
                <th className="py-2 px-3 text-right">Pedidos</th>
                <th className="py-2 px-3 text-right">Vendido</th>
                <th className="py-2 px-3 text-right">Comissão</th>
                <th className="py-2 px-3 text-right">Paga</th>
                <th className="py-2 px-3 text-right">Em aberto</th>
                <th className="py-2 px-3">Última venda</th>
                <th className="py-2 pl-3"></th>
              </tr></thead>
              <tbody>{visiveis.map((l) => {
                const v = porId[l.id] || {}
                const vencido = l.validade && new Date(l.validade) < new Date(new Date().toDateString())
                return (
                  <tr key={l.id} className={'border-b border-borda/50' + (l.ativo ? '' : ' text-ink/35')}>
                    <td className="py-2 pr-3 font-medium tnum">{l.codigo}</td>
                    <td className="py-2 px-3">
                      {l.influenciador}
                      {l.contato && <div className="text-[11px] text-ink/45">{l.contato}</div>}
                      <div className="mt-1 flex gap-1.5">
                        {!l.ativo && <Badge tone="vermelho">desativado</Badge>}
                        {l.ativo && vencido && <Badge tone="amarelo">vencido em {dataBR(l.validade)}</Badge>}
                      </div>
                    </td>
                    <td className="py-2 px-3 text-right tnum">{Number(l.desconto_pct)}%</td>
                    <td className="py-2 px-3 text-right tnum">{num(v.pedidos || 0)}</td>
                    <td className="py-2 px-3 text-right tnum">{brl(v.faturamento || 0)}</td>
                    <td className="py-2 px-3 text-right tnum">{brl(v.comissao_total || 0)}</td>
                    <td className="py-2 px-3 text-right tnum text-ink/50">{brl(v.comissao_paga || 0)}</td>
                    <td className={'py-2 px-3 text-right tnum font-medium' + (Number(v.comissao_aberta) > 0 ? ' text-alerta' : '')}>
                      {brl(v.comissao_aberta || 0)}
                    </td>
                    <td className="py-2 px-3 text-ink/60">{v.ultima_venda ? dataBR(v.ultima_venda) : '—'}</td>
                    <td className="py-2 pl-3 text-right whitespace-nowrap">
                      {Number(v.comissao_aberta) > 0 && (
                        <button type="button" onClick={() => setPagando({ cupom: l, resumo: v })}
                          className="text-xs font-medium text-esmeralda hover:underline px-2 py-1 mr-1">
                          Registrar pagamento
                        </button>
                      )}
                      <button type="button" onClick={() => abrirEdicao(l)}
                        className="text-xs font-medium text-ink/70 hover:text-ink px-2 py-1 rounded hover:bg-ink/5 mr-1">
                        Editar
                      </button>
                      <button type="button" onClick={() => alternar(l)}
                        className="text-xs font-medium text-ink/70 hover:text-alerta px-2 py-1 rounded hover:bg-alerta/5">
                        {l.ativo ? 'Desativar' : 'Reativar'}
                      </button>
                    </td>
                  </tr>
                )
              })}</tbody>
            </table>
          </div>
        )}

        <p className="text-xs text-ink/45 mt-3">
          A comissão conta apenas pedido pago ou entregue. Pendente e cancelado ficam de fora. Ela entra como custo no lucro no momento da venda, e sai do caixa quando você registra o pagamento.
          O valor por produto é congelado no momento da venda: mudar a tabela depois não reescreve pedido antigo.
        </p>

        <Modal open={open} onClose={fechar} title={editandoId ? 'Editar cupom' : 'Novo cupom'}>
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <Field label="Código">
                <input className={inputCls} value={f.codigo} placeholder="MATHEUS"
                  onChange={(e) => setF({ ...f, codigo: e.target.value.toUpperCase() })} />
              </Field>
              <Field label="Influenciador">
                <input className={inputCls} value={f.influenciador}
                  onChange={(e) => setF({ ...f, influenciador: e.target.value })} />
              </Field>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Desconto (%)">
                <input type="number" min="1" max="50" step="1" className={inputCls} value={f.desconto_pct}
                  onChange={(e) => setF({ ...f, desconto_pct: e.target.value })} />
              </Field>
              <Field label="Validade (opcional)">
                <input type="date" className={inputCls} value={f.validade}
                  onChange={(e) => setF({ ...f, validade: e.target.value })} />
              </Field>
            </div>
            <Field label="Contato (opcional)">
              <input className={inputCls} value={f.contato} placeholder="@instagram ou WhatsApp"
                onChange={(e) => setF({ ...f, contato: e.target.value })} />
            </Field>
            <Field label="Observação (opcional)">
              <input className={inputCls} value={f.observacao}
                onChange={(e) => setF({ ...f, observacao: e.target.value })} />
            </Field>
            <p className="text-xs text-ink/45">
              Acento não atrapalha: JOÃO e JOAO caem no mesmo cupom. Maiúscula e minúscula também não.
            </p>
            {erroForm && <div className="bg-alerta/10 text-alerta text-sm rounded-md p-3">{erroForm}</div>}
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={fechar}>Cancelar</Button>
              <Button onClick={salvar} disabled={salvando}>{salvando ? 'Salvando…' : 'Salvar'}</Button>
            </div>
          </div>
        </Modal>
      </Card>

      {pagando && (
        <RegistrarPagamento dados={pagando}
          onClose={() => setPagando(null)}
          onSaved={() => { setPagando(null); load() }} />
      )}

      <Relatorio />

      <TabelaComissao />
    </Page>
  )
}

/* Quanto cada produto paga de comissão. Editável aqui para o Roberto não
   precisar de SQL toda vez que quiser mexer. */
function TabelaComissao() {
  const [linhas, setLinhas] = useState([])
  const [erro, setErro] = useState(null)
  const [loading, setLoading] = useState(true)
  const [edit, setEdit] = useState({})
  const [salvando, setSalvando] = useState(false)

  const load = async () => {
    const [p, c] = await Promise.all([
      supabase.from('produtos').select('id, cod, nome, preco').order('preco', { ascending: false }),
      supabase.from('comissao_produto').select('produto_id, valor'),
    ])
    const e = p.error || c.error
    setErro(e ? e.message : null)
    const mapa = Object.fromEntries((c.data || []).map((x) => [x.produto_id, Number(x.valor)]))
    setLinhas((p.data || []).map((x) => ({ ...x, comissao: mapa[x.id] ?? 0 })))
    setLoading(false)
  }
  useEffect(() => { load() }, [])

  const salvar = async () => {
    const mudou = Object.entries(edit)
      .map(([id, v]) => ({ produto_id: Number(id), valor: Number(v) }))
      .filter((x) => Number.isFinite(x.valor) && x.valor >= 0)
    if (mudou.length === 0) return
    setSalvando(true)
    const { error } = await supabase.from('comissao_produto')
      .upsert(mudou.map((x) => ({ ...x, atualizado_em: new Date().toISOString() })), { onConflict: 'produto_id' })
    setSalvando(false)
    if (error) return alert(error.message)
    setEdit({}); load()
  }

  const pendentes = Object.keys(edit).length

  return (
    <Card title="Comissão por produto" right={
      pendentes > 0 && (
        <Button onClick={salvar} disabled={salvando}>
          {salvando ? 'Salvando…' : `Salvar ${pendentes} alteração${pendentes > 1 ? 'ões' : ''}`}
        </Button>
      )
    }>
      <ErroCarga msg={erro} />
      {loading ? <Empty>Carregando…</Empty> : linhas.length === 0 ? (
        <Empty>Nenhum produto no catálogo.</Empty>
      ) : (
        <div className="overflow-auto">
          <table className="w-full text-sm">
            <thead><tr className="text-left text-ink/45 text-xs border-b border-borda">
              <th className="py-2 pr-3">Produto</th>
              <th className="py-2 px-3 text-right">Preço</th>
              <th className="py-2 px-3 text-right">Comissão</th>
              <th className="py-2 px-3 text-right">% do preço</th>
            </tr></thead>
            <tbody>{linhas.map((l) => {
              const atual = edit[l.id] !== undefined ? Number(edit[l.id]) : l.comissao
              const pct = l.preco > 0 ? (100 * atual) / Number(l.preco) : 0
              return (
                <tr key={l.id} className="border-b border-borda/50">
                  <td className="py-2 pr-3">
                    <div className="font-medium">{l.nome}</div>
                    <div className="text-[11px] text-ink/45">cod {l.cod}</div>
                  </td>
                  <td className="py-2 px-3 text-right tnum text-ink/60">{brl(l.preco)}</td>
                  <td className="py-2 px-3 text-right">
                    <input type="number" min="0" step="0.5"
                      className={inputCls + ' !w-24 !text-right'}
                      value={edit[l.id] !== undefined ? edit[l.id] : l.comissao}
                      onChange={(e) => setEdit({ ...edit, [l.id]: e.target.value })} />
                  </td>
                  <td className={'py-2 px-3 text-right tnum ' + (pct > 25 ? 'text-alerta font-medium' : 'text-ink/50')}>
                    {pct.toFixed(1)}%
                  </td>
                </tr>
              )
            })}</tbody>
          </table>
        </div>
      )}
      <p className="text-xs text-ink/45 mt-3">
        A coluna da direita mostra a comissão como fatia do preço de tabela. Acima de 25% fica em
        vermelho — não é proibido, é só um aviso de que está comendo bastante da margem.
        Confira o custo real do par em Estoque antes de subir.
      </p>
    </Card>
  )
}


/* Relatório pedido a pedido, para fechar o mês com cada influenciador.
   A v_comissoes soma desde sempre; isso aqui serve para pagar. */
function Relatorio() {
  const hoje = new Date()
  const pad = (n) => String(n).padStart(2, '0')
  const primeiroDia = `${hoje.getFullYear()}-${pad(hoje.getMonth() + 1)}-01`
  const ultimoDia = `${hoje.getFullYear()}-${pad(hoje.getMonth() + 1)}-${pad(new Date(hoje.getFullYear(), hoje.getMonth() + 1, 0).getDate())}`

  const [cupons, setCupons] = useState([])
  const [cupomId, setCupomId] = useState('')
  const [inicio, setInicio] = useState(primeiroDia)
  const [fim, setFim] = useState(ultimoDia)
  const [linhas, setLinhas] = useState([])
  const [erro, setErro] = useState(null)
  const [loading, setLoading] = useState(false)
  const [copiado, setCopiado] = useState(false)

  useEffect(() => {
    supabase.from('cupons').select('id, codigo, influenciador').order('influenciador')
      .then(({ data, error }) => {
        if (error) setErro(error.message)
        setCupons(data || [])
      })
  }, [])

  const buscar = async () => {
    setLoading(true); setErro(null); setCopiado(false)
    let q = supabase.from('v_comissao_pedidos').select('*')
      .gte('data', inicio).lte('data', fim).order('criado_em')
    if (cupomId) q = q.eq('cupom_id', Number(cupomId))
    const { data, error } = await q
    setErro(error ? error.message : null)
    setLinhas(data || [])
    setLoading(false)
  }
  useEffect(() => { buscar() }, [])   // abre já com o mês corrente

  const totPares = linhas.reduce((s, l) => s + Number(l.pares || 0), 0)
  const totFat = linhas.reduce((s, l) => s + Number(l.total || 0), 0)
  const totDesc = linhas.reduce((s, l) => s + Number(l.desconto_valor || 0), 0)
  const totCom = linhas.reduce((s, l) => s + Number(l.comissao_valor || 0), 0)

  const cupomEscolhido = cupons.find((c) => String(c.id) === String(cupomId))

  /* Texto pronto para mandar no WhatsApp do influenciador, com a conta aberta.
     Comissão sem extrato vira discussão; com extrato, vira recibo. */
  const montarResumo = () => {
    const quem = cupomEscolhido ? cupomEscolhido.influenciador : 'todos os cupons'
    const cab = `Comissão Beblue — ${quem}\n${dataBR(inicio)} a ${dataBR(fim)}\n`
    const corpo = linhas.map((l) =>
      `${dataBR(l.data)} · ${l.pedido_codigo || l.pedido_id} · ${l.itens_resumo || '—'} — ${brl(l.comissao_valor)}`
    ).join('\n')
    const pe = `\n${num(totPares)} par(es) em ${linhas.length} pedido(s)\nTotal a receber: ${brl(totCom)}`
    return cab + (corpo ? '\n' + corpo + '\n' : '\nNenhuma venda no período.\n') + pe
  }

  const copiar = async () => {
    try {
      await navigator.clipboard.writeText(montarResumo())
      setCopiado(true); setTimeout(() => setCopiado(false), 2200)
    } catch {
      alert(montarResumo())   // navegador recusou a área de transferência
    }
  }

  return (
    <Card title="Relatório para fechar o mês" right={
      linhas.length > 0 && (
        <Button variant="ghost" onClick={copiar}>
          {copiado ? 'Copiado' : 'Copiar resumo'}
        </Button>
      )
    }>
      <ErroCarga msg={erro} />

      <div className="flex flex-wrap items-end gap-3 mb-4">
        <Field label="Cupom">
          <select className={inputCls + ' !w-52'} value={cupomId} onChange={(e) => setCupomId(e.target.value)}>
            <option value="">Todos</option>
            {cupons.map((c) => (
              <option key={c.id} value={c.id}>{c.codigo} — {c.influenciador}</option>
            ))}
          </select>
        </Field>
        <Field label="De"><input type="date" className={inputCls + ' !w-40'} value={inicio} onChange={(e) => setInicio(e.target.value)} /></Field>
        <Field label="Até"><input type="date" className={inputCls + ' !w-40'} value={fim} onChange={(e) => setFim(e.target.value)} /></Field>
        <Button onClick={buscar} disabled={loading}>{loading ? 'Buscando…' : 'Buscar'}</Button>
      </div>

      {loading ? <Empty>Carregando…</Empty> : linhas.length === 0 ? (
        <Empty>Nenhuma venda com cupom nesse período.</Empty>
      ) : (
        <>
          <div className="overflow-auto">
            <table className="w-full text-sm">
              <thead><tr className="text-left text-ink/45 text-xs border-b border-borda">
                <th className="py-2 pr-3">Data</th><th className="py-2 px-3">Pedido</th>
                <th className="py-2 px-3">Cupom</th><th className="py-2 px-3">Cliente</th>
                <th className="py-2 px-3">Itens</th>
                <th className="py-2 px-3 text-right">Total</th>
                <th className="py-2 px-3 text-right">Desconto</th>
                <th className="py-2 pl-3 text-right">Comissão</th>
              </tr></thead>
              <tbody>{linhas.map((l) => (
                <tr key={l.pedido_id} className="border-b border-borda/50">
                  <td className="py-2 pr-3 text-ink/60 whitespace-nowrap">{dataBR(l.data)}</td>
                  <td className="py-2 px-3 font-medium">{l.pedido_codigo || l.pedido_id}</td>
                  <td className="py-2 px-3"><Badge tone="azul">{l.cupom}</Badge></td>
                  <td className="py-2 px-3 text-ink/60">{l.cliente_nome || '—'}</td>
                  <td className="py-2 px-3 text-ink/60 max-w-[260px]">{l.itens_resumo || '—'}</td>
                  <td className="py-2 px-3 text-right tnum text-ink/60">{brl(l.total)}</td>
                  <td className="py-2 px-3 text-right tnum text-ink/60">−{brl(l.desconto_valor)}</td>
                  <td className="py-2 pl-3 text-right tnum font-medium">{brl(l.comissao_valor)}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>

          <div className="flex flex-wrap justify-end gap-6 border-t border-borda mt-3 pt-3 text-sm">
            <div className="text-right">
              <div className="text-ink/45 text-[11px] uppercase tracking-wide">Pares</div>
              <div className="font-display font-semibold tnum">{num(totPares)}</div>
            </div>
            <div className="text-right">
              <div className="text-ink/45 text-[11px] uppercase tracking-wide">Faturado</div>
              <div className="font-display font-semibold tnum">{brl(totFat)}</div>
            </div>
            <div className="text-right">
              <div className="text-ink/45 text-[11px] uppercase tracking-wide">Desconto dado</div>
              <div className="font-display font-semibold tnum text-ink/60">−{brl(totDesc)}</div>
            </div>
            <div className="text-right">
              <div className="text-ink/45 text-[11px] uppercase tracking-wide">Comissão a pagar</div>
              <div className="font-display font-bold tnum">{brl(totCom)}</div>
            </div>
          </div>

          <p className="text-xs text-ink/45 mt-3">
            "Copiar resumo" monta o extrato pronto para mandar no WhatsApp do influenciador, com a
            conta aberta pedido a pedido. Comissão sem extrato vira discussão.
          </p>
        </>
      )}
    </Card>
  )
}


/* Registra o acerto com o influenciador. Sem isso a comissão em aberto cresce
   para sempre e a sugestão de retirada passa a reservar dinheiro que já saiu. */
function RegistrarPagamento({ dados, onClose, onSaved }) {
  const { cupom, resumo } = dados
  const hoje = new Date().toISOString().slice(0, 10)
  const [valor, setValor] = useState(Number(resumo.comissao_aberta || 0).toFixed(2))
  const [data, setData] = useState(hoje)
  const [inicio, setInicio] = useState('')
  const [fim, setFim] = useState('')
  const [obs, setObs] = useState('')
  const [salvando, setSalvando] = useState(false)
  const [erro, setErro] = useState(null)

  const aberta = Number(resumo.comissao_aberta || 0)
  const v = Number(valor)
  const sobra = aberta - (Number.isFinite(v) ? v : 0)

  const salvar = async () => {
    if (!(v > 0)) return setErro('Informe um valor maior que zero.')
    setErro(null); setSalvando(true)
    const { error } = await supabase.from('comissao_pagamentos').insert({
      cupom_id: cupom.id,
      valor: v,
      data_pagamento: data,
      periodo_inicio: inicio || null,
      periodo_fim: fim || null,
      observacao: obs.trim() || null,
    })
    setSalvando(false)
    if (error) {
      return setErro(/relation .*comissao_pagamentos.* does not exist/i.test(error.message)
        ? 'A tabela de pagamentos ainda não existe no banco. Rode a migração 0011_comissao_no_resultado.sql.'
        : error.message)
    }
    onSaved()
  }

  return (
    <Modal open onClose={onClose} title="Registrar pagamento de comissão" width="max-w-md">
      <div className="space-y-3">
        <div className="border border-borda rounded-md p-3 text-sm space-y-1">
          <div className="flex justify-between"><span className="text-ink/50">Influenciador</span><b>{cupom.influenciador}</b></div>
          <div className="flex justify-between"><span className="text-ink/50">Cupom</span><b>{cupom.codigo}</b></div>
          <div className="flex justify-between"><span className="text-ink/50">Comissão acumulada</span><b className="tnum">{brl(resumo.comissao_total)}</b></div>
          <div className="flex justify-between"><span className="text-ink/50">Já paga</span><b className="tnum">{brl(resumo.comissao_paga)}</b></div>
          <div className="flex justify-between"><span className="text-ink/50">Em aberto</span><b className="tnum text-alerta">{brl(aberta)}</b></div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <Field label="Valor pago">
            <input type="number" step="0.01" min="0" className={inputCls} value={valor}
              onChange={(e) => setValor(e.target.value)} />
          </Field>
          <Field label="Data do pagamento">
            <input type="date" className={inputCls} value={data} onChange={(e) => setData(e.target.value)} />
          </Field>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Período de (opcional)">
            <input type="date" className={inputCls} value={inicio} onChange={(e) => setInicio(e.target.value)} />
          </Field>
          <Field label="Período até (opcional)">
            <input type="date" className={inputCls} value={fim} onChange={(e) => setFim(e.target.value)} />
          </Field>
        </div>
        <Field label="Observação (opcional)">
          <input className={inputCls} value={obs} placeholder="Pix em 01/12"
            onChange={(e) => setObs(e.target.value)} />
        </Field>

        {Number.isFinite(v) && v > 0 && Math.abs(sobra) > 0.004 && (
          <div className="bg-sand/15 text-[#8a6b1c] text-sm rounded-md p-3">
            {sobra > 0
              ? <>Pagamento parcial: ficam <b>{brl(sobra)}</b> em aberto.</>
              : <>O valor passa em <b>{brl(-sobra)}</b> do que está em aberto. O saldo fica negativo até a próxima venda.</>}
          </div>
        )}

        <p className="text-xs text-ink/45">
          O pagamento sai do caixa na data informada e reduz o que a sugestão de retirada reserva.
          O lucro não muda: a comissão já entrou como custo quando a venda aconteceu.
        </p>

        {erro && <div className="bg-alerta/10 text-alerta text-sm rounded-md p-3">{erro}</div>}

        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>Cancelar</Button>
          <Button onClick={salvar} disabled={salvando}>{salvando ? 'Salvando…' : 'Registrar'}</Button>
        </div>
      </div>
    </Modal>
  )
}
