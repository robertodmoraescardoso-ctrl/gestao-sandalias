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

  const totalDevido = comissoes.reduce((s, v) => s + Number(v.comissao_total || 0), 0)
  const totalVendido = comissoes.reduce((s, v) => s + Number(v.faturamento || 0), 0)
  const totalDesconto = comissoes.reduce((s, v) => s + Number(v.desconto_dado || 0), 0)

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

      <div className="grid grid-cols-2 md:grid-cols-3 gap-3 mb-6">
        <Kpi label="Comissão a pagar" value={brl(totalDevido)} hint="soma de todos os cupons" />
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
                    <td className="py-2 px-3 text-right tnum font-medium">{brl(v.comissao_total || 0)}</td>
                    <td className="py-2 px-3 text-ink/60">{v.ultima_venda ? dataBR(v.ultima_venda) : '—'}</td>
                    <td className="py-2 pl-3 text-right whitespace-nowrap">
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
          A comissão conta apenas pedido pago ou entregue. Pendente e cancelado ficam de fora.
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
