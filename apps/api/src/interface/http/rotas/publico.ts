import type { FastifyInstance, FastifyReply } from 'fastify'
import { z } from 'zod'

import type {
  ArquivoDePassagens,
  Passagem,
  QualFoto,
} from '../../../infrastructure/camera/arquivo-de-passagens.js'
import { daCamera } from '../../../domain/services/lugar-da-camera.js'
import type { LinkPublico } from '../../../infrastructure/camera/link-publico.js'

export interface DependenciasPublicas {
  readonly passagens: ArquivoDePassagens
  readonly link: LinkPublico
  readonly nomear: (id: string, nome: string | null) => string
  /** `false` no perfil `essencial`: só as fotos, sem "você conhece?". */
  readonly nomeavel?: boolean
}

const Resposta = z.object({
  conhece: z.boolean(),
  nome: z.string().trim().min(1).max(40).optional(),
})

type Pedido = { Params: { id: string }; Querystring: { t?: string } }

/**
 * `/publico/*` — a foto de uma passagem para o celular **fora de casa**.
 *
 * É o único pedaço da API que o Tailscale Funnel publica na internet. Tudo
 * aqui exige o bilhete assinado da passagem (`LinkPublico`), e nada aqui lê ou
 * muda outra coisa: ver as duas fotos, e dizer se conhece a pessoa.
 *
 * Página servida pela API, e não o painel React: o painel inteiro carrega o
 * token da API no bundle, e publicá-lo na internet entregaria a casa a quem
 * achasse o endereço.
 */
export function registrarRotasPublicas(
  servidor: FastifyInstance,
  { passagens, link, nomear, nomeavel = true }: DependenciasPublicas,
): void {
  function autorizada(
    id: string,
    bilhete: string | undefined,
    resposta: FastifyReply,
  ): Passagem | undefined {
    const passagem = link.valido(id, bilhete) ? passagens.ler(id) : undefined
    if (passagem === undefined) {
      void resposta
        .status(404)
        .header('content-type', 'text/html; charset=utf-8')
        .send(pagina('Link vencido', '<p>Este link venceu ou não existe.</p>'))
    }
    return passagem
  }

  servidor.get<Pedido>('/publico/passagem/:id', (requisicao, resposta) => {
    const { id } = requisicao.params
    const passagem = autorizada(id, requisicao.query.t, resposta)
    if (passagem === undefined) return resposta
    return resposta
      .header('content-type', 'text/html; charset=utf-8')
      .header('cache-control', 'no-store')
      .header('referrer-policy', 'no-referrer')
      .send(paginaDaPassagem(passagem, requisicao.query.t ?? '', nomeavel))
  })

  servidor.get<Pedido & { Params: { qual: string } }>(
    '/publico/passagem/:id/foto/:qual',
    (requisicao, resposta) => {
      const { id, qual } = requisicao.params
      if (autorizada(id, requisicao.query.t, resposta) === undefined) {
        return resposta
      }
      const foto = passagens.foto(
        id,
        (qual === 'rosto' ? 'rosto' : 'original') satisfies QualFoto,
      )
      if (foto === undefined) {
        return resposta.status(404).send({ codigo: 'sem_foto' })
      }
      return resposta
        .header('content-type', 'image/jpeg')
        .header('cache-control', 'private, max-age=3600')
        .send(foto)
    },
  )

  /** Para a página esperar a foto, que sai depois da detecção. */
  servidor.get<Pedido>(
    '/publico/passagem/:id/estado',
    (requisicao, resposta) => {
      const passagem = autorizada(
        requisicao.params.id,
        requisicao.query.t,
        resposta,
      )
      if (passagem === undefined) return resposta
      return { temFoto: passagem.temFoto, temRecorte: passagem.temRecorte }
    },
  )

  servidor.post<Pedido>(
    '/publico/passagem/:id/nome',
    (requisicao, resposta) => {
      const { id } = requisicao.params
      if (autorizada(id, requisicao.query.t, resposta) === undefined) {
        return resposta
      }
      if (!nomeavel) {
        return resposta
          .status(409)
          .send({ mensagem: 'Este Zelo não reconhece pessoas.' })
      }
      const corpo = Resposta.parse(requisicao.body)
      if (corpo.conhece && corpo.nome === undefined) {
        return resposta
          .status(400)
          .send({ mensagem: 'Diga o nome da pessoa, ou escolha "Não".' })
      }
      return {
        mensagem: nomear(id, corpo.conhece ? (corpo.nome ?? null) : null),
      }
    },
  )
}

function escapar(texto: string): string {
  return texto
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function paginaDaPassagem(
  passagem: Passagem,
  bilhete: string,
  nomeavel: boolean,
): string {
  const quando = new Date(passagem.em).toLocaleString('pt-BR', {
    timeZone: 'America/Sao_Paulo',
  })
  const t = encodeURIComponent(bilhete)
  const reconhecida =
    passagem.reconhecida === null
      ? ''
      : `<p class="destaque">Reconhecida como <strong>${escapar(passagem.reconhecida.nome)}</strong>${
          passagem.reconhecida.por === 'aparencia' ? ' (pela roupa)' : ''
        }.</p>`
  const respondida =
    passagem.nome === undefined
      ? ''
      : `<p class="fraco">${
          passagem.nome === null
            ? 'Marcada como desconhecida.'
            : `Nomeada como ${escapar(passagem.nome)}.`
        }</p>`

  return pagina(
    passagem.camera === undefined
      ? 'Pessoa na câmera'
      : `Pessoa na câmera ${daCamera(passagem.camera)}`,
    `
<p class="fraco">${escapar(quando)} · ${String(Math.round(passagem.confianca * 100))}% de confiança</p>
${reconhecida}
<div id="fotos">
  <figure><img id="original" alt="O quadro inteiro, com a pessoa marcada"><figcaption>foto original</figcaption></figure>
  <figure><img id="rosto" alt="A pessoa de perto"><figcaption>de perto</figcaption></figure>
</div>
<p id="esperando" class="fraco" hidden>A foto está sendo tirada — espera a pessoa entrar inteira no quadro…</p>
${respondida}
<form id="quem"${nomeavel ? '' : ' hidden'}>
  <label>Você conhece esta pessoa?
    <select id="conhece">
      <option value="">escolha…</option>
      <option value="sim">Sim</option>
      <option value="nao">Não</option>
    </select>
  </label>
  <label id="campo-nome" hidden>Nome
    <input id="nome" maxlength="40" autocomplete="off" placeholder="ex.: José">
  </label>
  <button type="submit">Ensinar ao Zelo</button>
  <p id="resposta" class="destaque"></p>
</form>
<script>
const base = location.pathname, t = '?t=${t}'
const original = document.getElementById('original'), rosto = document.getElementById('rosto')
async function carregar() {
  const r = await fetch(base + '/estado' + t, { cache: 'no-store' })
  if (!r.ok) return
  const e = await r.json()
  document.getElementById('esperando').hidden = e.temFoto
  if (e.temFoto) original.src = base + '/foto/original' + t + '&v=' + Date.now()
  if (e.temRecorte) rosto.src = base + '/foto/rosto' + t + '&v=' + Date.now()
  rosto.parentElement.hidden = !e.temRecorte
  if (!e.temFoto) setTimeout(carregar, 2000)
}
carregar()
const conhece = document.getElementById('conhece')
conhece.onchange = () => { document.getElementById('campo-nome').hidden = conhece.value !== 'sim' }
document.getElementById('quem').onsubmit = async (ev) => {
  ev.preventDefault()
  const saida = document.getElementById('resposta')
  if (!conhece.value) { saida.textContent = 'Escolha Sim ou Não.'; return }
  const corpo = { conhece: conhece.value === 'sim' }
  const nome = document.getElementById('nome').value.trim()
  if (corpo.conhece) corpo.nome = nome
  const r = await fetch(base + '/nome' + t, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(corpo) })
  const e = await r.json().catch(() => ({}))
  saida.textContent = e.mensagem || 'Não consegui falar com o Zelo.'
}
</script>`,
  )
}

function pagina(titulo: string, corpo: string): string {
  return `<!doctype html>
<html lang="pt-BR"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<title>${escapar(titulo)} — Zelo</title>
<style>
:root { color-scheme: dark; --fundo:#0b0507; --texto:#f5f0e8; --fraco:#a8a29e; --acento:#ffc300; --azul:#2563eb; --borda:#3a2a2a }
* { box-sizing: border-box }
body { margin:0; padding:16px; background:var(--fundo); color:var(--texto); font:15px/1.5 system-ui, sans-serif }
main { max-width: 900px; margin: 0 auto }
h1 { font-size:13px; letter-spacing:.2em; text-transform:uppercase; color:var(--acento) }
.fraco { color:var(--fraco); font-size:13px } .destaque { color:#4ade80 }
#fotos { display:grid; gap:12px } @media (min-width:700px) { #fotos { grid-template-columns: 2fr 1fr } }
figure { margin:0 } img { width:100%; border:1px solid var(--borda); display:block; min-height:40px }
figcaption { color:var(--fraco); font-size:11px; letter-spacing:.15em; text-transform:uppercase; margin-top:4px }
form { display:flex; flex-direction:column; gap:12px; margin-top:20px; border-top:1px solid var(--borda); padding-top:16px }
label { display:flex; flex-direction:column; gap:6px; font-size:13px; color:var(--fraco) }
select, input { font:16px system-ui; padding:10px; background:#1a1012; color:var(--texto); border:1px solid var(--borda) }
button { font:600 14px system-ui; padding:12px; background:var(--azul); color:#fff; border:0; cursor:pointer }
</style></head>
<body><main><h1>${escapar(titulo)}</h1>${corpo}</main></body></html>`
}
