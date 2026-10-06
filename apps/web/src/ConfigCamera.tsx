import type {
  CameraConfigurada,
  CameraEncontrada,
  FluxoEncontrado,
} from '@zelo/contracts'
import { useEffect, useState } from 'react'

import { Botao } from './Notificacoes.js'
import { nomeSugerido } from './nome-sugerido.js'
import { useCameras } from './use-cameras.js'

const CAMPO =
  'w-full border border-border bg-surface-muted px-2 py-1.5 text-sm transition-colors duration-150 outline-none hover:border-border-strong focus-visible:border-accent'

interface Formulario {
  modo: 'rtsp' | 'yoosee'
  id?: string
  nome: string
  ip: string
  porta: string
  caminho: string
  usuario: string
  senha: string
  transporte: 'udp' | 'tcp'
  dispositivo: string
  mac?: string
  abaixar: boolean
}

const VAZIO: Formulario = {
  modo: 'rtsp',
  nome: '',
  ip: '',
  porta: '554',
  caminho: '/onvif1',
  usuario: 'admin',
  senha: '',
  transporte: 'udp',
  dispositivo: '',
  abaixar: false,
}

const NOME_DA_FAMILIA: Record<
  NonNullable<CameraEncontrada['familia']>,
  string | undefined
> = {
  intelbras: 'Intelbras',
  xm: 'XM (app iCSee)',
  hikvision: 'Hikvision',
  yoosee: 'Yoosee',
  outra: undefined,
}

/**
 * As XM levam a senha delas dentro do caminho (`…password=xxxx…`): na tela
 * ela vira bolinhas. O formulário de edição continua com o caminho inteiro.
 */
function semSenha(caminho: string): string {
  return caminho.replace(/(password=)[^&_]+/i, '$1•••')
}

/**
 * "Config. Câmera": quais câmeras o Zelo conhece e qual ele assiste.
 *
 * Três caminhos para uma câmera entrar: a **busca** na rede — que varre,
 * descobre a marca e já abre o vídeo de cada uma —, o **RTSP** à mão, e a
 * **Yoosee pelo ID** do app, que alcança a câmera pela nuvem dela, em
 * qualquer rede. A zona da porta se desenha na camada da câmera, sobre o
 * vídeo.
 */
export function ConfigCamera(): React.JSX.Element {
  const { estado, resultado, pedir, limparResultado, conectado, aguardando } =
    useCameras()
  const [formulario, setFormulario] = useState<Formulario | undefined>()
  // A câmera cujo "procurar de novo" foi clicado: o carregamento aparece no
  // cartão dela, e não lá embaixo, na busca.
  const [procurada, setProcurada] = useState<string | undefined>()
  // Usuário e senha da busca: para as câmeras que pedem (o DVR). Ficam só
  // aqui, enquanto a tela está aberta — a API não os guarda.
  const [credencial, setCredencial] = useState({ usuario: 'admin', senha: '' })

  if (estado === undefined) {
    return <p className="text-xs text-muted-foreground">conectando…</p>
  }

  const abrir = (novo: Formulario): void => {
    limparResultado()
    setFormulario(novo)
  }
  // A busca ou a procura está em curso — ou acabou de ser pedida, e a API
  // ainda não disse. O carregamento não espera a resposta para aparecer.
  const ocupado = estado.buscando || aguardando
  const procurando = ocupado && procurada !== undefined

  return (
    <div className="flex flex-col gap-6">
      {!conectado && (
        <p role="status" className="text-xs text-state-warn">
          sem conexão com o Zelo — reconectando… o que você pedir agora sai
          assim que ele voltar.
        </p>
      )}
      <section className="flex flex-col gap-2">
        <h3 className="rotulo-hud text-accent">câmeras salvas</h3>
        <ul className="flex flex-col gap-1">
          {estado.cameras.map((camera) => (
            <LinhaDaCamera
              key={camera.id}
              camera={camera}
              ocupado={ocupado}
              aoAtivar={() => {
                pedir({ tipo: 'ativar', id: camera.id })
              }}
              aoEditar={() => {
                abrir(daCamera(camera))
              }}
              aoRemover={() => {
                pedir({ tipo: 'remover', id: camera.id })
              }}
              aoProcurar={() => {
                limparResultado()
                setProcurada(camera.id)
                pedir({ tipo: 'reencontrar', id: camera.id })
              }}
            />
          ))}
        </ul>
        {procurando && <Buscando etapa={estado.etapa} />}
        {estado.aviso !== undefined && (
          <p className="text-xs text-state-ok">{estado.aviso}</p>
        )}
        <div className="flex flex-wrap gap-2">
          <Botao
            aoClicar={() => {
              abrir({ ...VAZIO, modo: 'yoosee' })
            }}
          >
            adicionar yoosee pelo id
          </Botao>
          <Botao
            aoClicar={() => {
              abrir({ ...VAZIO })
            }}
          >
            adicionar rtsp
          </Botao>
        </div>
      </section>

      {formulario !== undefined && (
        <FormularioDeCamera
          formulario={formulario}
          mudar={setFormulario}
          aoTestar={() => {
            limparResultado()
            pedir({ tipo: 'testar', rtsp: dadosRtsp(formulario) })
          }}
          aoSalvar={() => {
            limparResultado()
            if (formulario.modo === 'yoosee') {
              pedir({
                tipo: 'salvarYoosee',
                ...(formulario.id === undefined ? {} : { id: formulario.id }),
                nome: formulario.nome,
                dispositivo: formulario.dispositivo.trim(),
                ...(formulario.mac === undefined
                  ? {}
                  : { mac: formulario.mac }),
                abaixar: formulario.abaixar,
              })
            } else {
              pedir({
                tipo: 'salvar',
                ...(formulario.id === undefined ? {} : { id: formulario.id }),
                nome: formulario.nome,
                rtsp: dadosRtsp(formulario),
                ...(formulario.mac === undefined
                  ? {}
                  : { mac: formulario.mac }),
                abaixar: formulario.abaixar,
              })
            }
            setFormulario(undefined)
          }}
          aoCancelar={() => {
            setFormulario(undefined)
          }}
        />
      )}

      {resultado !== undefined && (
        <div className="flex flex-col items-start gap-2">
          <p
            className={`text-xs ${resultado.ok ? 'text-state-ok' : 'text-state-warn'}`}
          >
            {resultado.mensagem}
          </p>
          {resultado.sugestao !== undefined && formulario !== undefined && (
            <Botao
              aoClicar={() => {
                const { sugestao } = resultado
                if (sugestao === undefined) return
                setFormulario({
                  ...formulario,
                  ip: sugestao.ip,
                  porta: String(sugestao.porta),
                  caminho: sugestao.caminho,
                  usuario: sugestao.usuario,
                  // Credencial dentro do endereço: a digitada não é desta câmera.
                  senha: sugestao.usuario === '' ? '' : formulario.senha,
                  transporte: sugestao.transporte,
                })
                limparResultado()
              }}
            >
              usar o endereço da câmera
            </Botao>
          )}
        </div>
      )}

      <section className="flex flex-col gap-2 border-t border-border pt-4">
        <h3 className="rotulo-hud text-accent">buscar na rede</h3>
        <p className="text-xs text-muted-foreground">
          Varre a rede deste PC e a do roteador de cima, descobre a marca de
          cada câmera (Intelbras, XM, Hikvision, Yoosee) e abre o vídeo para
          conferir. Vai em ritmo, para não derrubar o vídeo das câmeras abertas:
          leva perto de um minuto. Depois mede a melhor conexão de cada vídeo.
          Usuário e senha são só para as que pedem, como o DVR — a senha não
          fica guardada.
        </p>
        <div className="flex flex-wrap items-end gap-3">
          <label className="flex w-32 flex-col gap-1">
            <span className="rotulo-hud">usuário</span>
            <input
              type="text"
              value={credencial.usuario}
              onChange={(evento) => {
                setCredencial({ ...credencial, usuario: evento.target.value })
              }}
              className={CAMPO}
            />
          </label>
          <label className="flex w-40 flex-col gap-1">
            <span className="rotulo-hud">senha</span>
            <input
              type="password"
              value={credencial.senha}
              placeholder="opcional"
              onChange={(evento) => {
                setCredencial({ ...credencial, senha: evento.target.value })
              }}
              className={CAMPO}
            />
          </label>
          <Botao
            aoClicar={() => {
              limparResultado()
              setProcurada(undefined)
              pedir({
                tipo: 'buscar',
                ...(credencial.senha === ''
                  ? {}
                  : {
                      usuario: credencial.usuario.trim(),
                      senha: credencial.senha,
                    }),
              })
            }}
            desligado={ocupado}
          >
            {ocupado ? 'buscando…' : 'buscar câmeras'}
          </Botao>
          {!ocupado && estado.redes.length > 0 && (
            <span className="rotulo-hud pb-2">{estado.redes.join(' · ')}</span>
          )}
        </div>
        {ocupado && !procurando && <Buscando etapa={estado.etapa} />}
        {!ocupado && estado.medindo !== undefined && (
          <p
            role="status"
            className="flex items-center gap-2 text-xs text-muted-foreground"
          >
            <span
              aria-hidden
              className="animate-spin h-3 w-3 shrink-0 rounded-full border-2 border-accent-dim border-t-accent"
            />
            {estado.medindo} As câmeras já podem ser adicionadas.
          </p>
        )}
        {!ocupado &&
          estado.encontradas.length === 0 &&
          estado.redes.length > 0 && (
            <p className="text-xs text-muted-foreground">
              nenhuma câmera achada.
            </p>
          )}
        <ul
          className={`flex flex-col gap-1 transition-opacity duration-150 ${ocupado && !procurando ? 'opacity-40' : ''}`}
        >
          {estado.encontradas.map((achada) => (
            <LinhaEncontrada
              key={achada.ip}
              achada={achada}
              cameras={estado.cameras}
              perfil={estado.limites?.perfil ?? null}
              aoUsarTransporte={(id, transporte) => {
                limparResultado()
                pedir({ tipo: 'transporte', id, transporte })
              }}
              aoAdicionar={(fluxo) => {
                abrir({
                  ...VAZIO,
                  modo: achada.yoosee && !achada.rtsp ? 'yoosee' : 'rtsp',
                  // Já vem com o nome que a câmera escreve na imagem.
                  nome:
                    fluxo === undefined
                      ? ''
                      : nomeSugerido(
                          fluxo.titulo,
                          estado.cameras.map((camera) => camera.nome),
                        ),
                  ip: achada.ip,
                  ...(achada.mac === undefined ? {} : { mac: achada.mac }),
                  ...(fluxo === undefined
                    ? {}
                    : {
                        porta: String(fluxo.porta),
                        caminho: fluxo.caminho,
                        usuario: fluxo.usuario,
                        // A senha que abriu este vídeo na busca; vazia, a API
                        // usa a já salva deste aparelho.
                        senha:
                          fluxo.comSenha &&
                          fluxo.usuario === credencial.usuario.trim()
                            ? credencial.senha
                            : '',
                        transporte: fluxo.transporte,
                      }),
                })
              }}
            />
          ))}
        </ul>
      </section>
    </div>
  )
}

function dadosRtsp(formulario: Formulario): {
  ip: string
  porta: number
  caminho: string
  usuario: string
  senha: string
  transporte: 'udp' | 'tcp'
} {
  return {
    ip: formulario.ip.trim(),
    porta: Number(formulario.porta) || 554,
    caminho: formulario.caminho.trim() || '/onvif1',
    usuario: formulario.usuario.trim(),
    senha: formulario.senha,
    transporte: formulario.transporte,
  }
}

function daCamera(camera: CameraConfigurada): Formulario {
  return {
    ...VAZIO,
    modo: camera.tipo,
    id: camera.id,
    nome: camera.nome,
    ip: camera.ip ?? '',
    porta: String(camera.porta ?? 554),
    caminho: camera.caminho ?? '/onvif1',
    usuario: camera.usuario ?? 'admin',
    transporte: camera.transporte ?? 'udp',
    dispositivo: camera.dispositivo ?? '',
    ...(camera.mac === undefined ? {} : { mac: camera.mac }),
    abaixar: camera.abaixar === true,
  }
}

function LinhaDaCamera({
  camera,
  ocupado,
  aoAtivar,
  aoEditar,
  aoRemover,
  aoProcurar,
}: {
  camera: CameraConfigurada
  /** Uma busca ou procura já está em curso: o "procurar de novo" espera. */
  ocupado: boolean
  aoAtivar: () => void
  aoEditar: () => void
  aoRemover: () => void
  aoProcurar: () => void
}): React.JSX.Element {
  const onde =
    camera.tipo === 'yoosee'
      ? `Yoosee · ID ${camera.dispositivo ?? 'do .env'}`
      : `RTSP · ${camera.ip ?? '?'}:${String(camera.porta ?? 554)}${semSenha(camera.caminho ?? '')}`
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1 border border-border px-3 py-2 text-xs">
      <span className="font-semibold">{camera.nome}</span>
      <span className="text-muted-foreground">{onde}</span>
      <span className="text-muted-foreground">
        {camera.zonaDaPorta === undefined ? 'zona do .env' : 'zona própria'}
        {camera.abaixar === true ? ' · abaixa ao abrir' : ''}
      </span>
      <span className="ml-auto flex items-center gap-3">
        {camera.ativa ? (
          <span className="rotulo-hud text-state-ok">principal</span>
        ) : (
          <button
            type="button"
            className="rotulo-hud cursor-pointer text-accent hover:underline"
            onClick={aoAtivar}
          >
            tornar principal
          </button>
        )}
        {/* A câmera mudou de IP (o roteador deu outro endereço): o Zelo a
            procura na rede dela e troca o endereço salvo. Ele faz isso
            sozinho quando ela fica fora do ar; o botão é para agora. */}
        {camera.tipo === 'rtsp' && (
          <button
            type="button"
            disabled={ocupado}
            title="A câmera não abre? Se ela mudou de IP, o Zelo a acha na rede e atualiza o endereço — de todos os canais do mesmo aparelho."
            className="cursor-pointer text-muted-foreground hover:text-accent disabled:cursor-default disabled:opacity-40"
            onClick={aoProcurar}
          >
            procurar de novo
          </button>
        )}
        <button
          type="button"
          className="cursor-pointer text-muted-foreground hover:text-accent"
          onClick={aoEditar}
        >
          editar
        </button>
        {!camera.ativa && (
          <button
            type="button"
            className="cursor-pointer text-muted-foreground hover:text-state-error"
            onClick={aoRemover}
          >
            remover
          </button>
        )}
      </span>
    </li>
  )
}

/**
 * O "carregando" da busca: o passo em que ela está e há quanto tempo. A busca
 * abre o vídeo de cada câmera, e um DVR de 4 canais leva uns 20 s sozinho —
 * sem isto, a tela parecia travada.
 */
function Buscando({ etapa }: { etapa: string | undefined }): React.JSX.Element {
  const [segundos, setSegundos] = useState(0)
  useEffect(() => {
    const relogio = setInterval(() => {
      setSegundos((antes) => antes + 1)
    }, 1_000)
    return () => {
      clearInterval(relogio)
    }
  }, [])
  return (
    <div
      role="status"
      aria-live="polite"
      className="flex flex-col gap-2 border border-accent-dim px-3 py-2"
    >
      <div className="flex items-center gap-3">
        <span
          aria-hidden
          className="animate-spin h-4 w-4 shrink-0 rounded-full border-2 border-accent-dim border-t-accent"
        />
        <span className="text-xs">{etapa ?? 'buscando…'}</span>
        <span className="rotulo-hud ml-auto" data-numerico>
          {String(segundos)}s
        </span>
      </div>
      <div className="h-0.5 w-full overflow-hidden bg-surface-muted">
        <div className="animate-pulse h-full w-full bg-accent" />
      </div>
    </div>
  )
}

const numero = (valor: number, casas = 0): string =>
  valor.toLocaleString('pt-BR', { maximumFractionDigits: casas })

/**
 * O que a medição disse de um vídeo, em uma linha: a conexão que ganhou com
 * os números dela, e por que a outra perdeu.
 */
function resumoDasMedidas(fluxo: FluxoEncontrado): string | undefined {
  const { medidas } = fluxo
  if (medidas === undefined) return undefined
  const melhor = medidas.find(
    (medida) => medida.abriu && medida.transporte === fluxo.transporte,
  )
  if (melhor === undefined) return 'a medição não abriu este vídeo'
  const partes = [
    melhor.quadrosPorSegundo === undefined
      ? undefined
      : `${numero(melhor.quadrosPorSegundo, 1)} quadros/s`,
    melhor.kbps === undefined ? undefined : `${numero(melhor.kbps)} kbit/s`,
    melhor.abreEmMs === undefined
      ? undefined
      : `abre em ${numero(melhor.abreEmMs / 1000, 1)} s`,
    (melhor.perdas ?? 0) > 0
      ? `${numero(melhor.perdas ?? 0)} pacotes perdidos`
      : undefined,
  ].filter((parte) => parte !== undefined)
  const outra = medidas.find((medida) => medida.transporte !== fluxo.transporte)
  const nome = outra?.transporte.toUpperCase() ?? ''
  const daOutra =
    outra === undefined
      ? undefined
      : !outra.abriu
        ? `${nome} não abre`
        : (outra.perdas ?? 0) > 0
          ? `${nome} perdeu ${numero(outra.perdas ?? 0)} pacotes`
          : outra.quadrosPorSegundo === undefined
            ? undefined
            : `${nome}: ${numero(outra.quadrosPorSegundo, 1)} quadros/s`
  return [
    `melhor por ${fluxo.transporte.toUpperCase()}: ${partes.join(' · ')}`,
    daOutra,
  ]
    .filter((parte) => parte !== undefined)
    .join(' — ')
}

function LinhaEncontrada({
  achada,
  cameras,
  perfil,
  aoAdicionar,
  aoUsarTransporte,
}: {
  achada: CameraEncontrada
  cameras: readonly CameraConfigurada[]
  /** O perfil de máquina escolhido — diz qual vídeo é o indicado. */
  perfil: string | null
  /** Sem fluxo: a busca não abriu o vídeo, e o formulário vem em branco. */
  aoAdicionar: (fluxo?: FluxoEncontrado) => void
  /** A câmera salva passa a abrir pelo transporte que mediu melhor. */
  aoUsarTransporte: (id: string, transporte: 'udp' | 'tcp') => void
}): React.JSX.Element {
  const nomeDe = (id: string | undefined): string | undefined =>
    cameras.find((camera) => camera.id === id)?.nome
  const familia =
    achada.familia === undefined ? undefined : NOME_DA_FAMILIA[achada.familia]
  const marcas = [
    familia ?? (achada.yoosee ? 'Yoosee' : undefined),
    achada.modelo ?? achada.fabricante,
    achada.fluxos === undefined && achada.rtsp ? 'RTSP' : undefined,
    achada.fluxos === undefined && achada.onvif !== undefined
      ? `ONVIF :${String(achada.onvif)}`
      : undefined,
    achada.fluxos === undefined && achada.pedeSenha ? 'pede senha' : undefined,
  ].filter((marca) => marca !== undefined)
  // O indicado para o perfil desta máquina vem primeiro em cada canal.
  const servem = (achada.fluxos?.filter((fluxo) => fluxo.serve) ?? []).toSorted(
    (a, b) =>
      (a.canal ?? 1) - (b.canal ?? 1) ||
      Number(b.recomendado === true) - Number(a.recomendado === true),
  )
  const outros = achada.fluxos?.filter((fluxo) => !fluxo.serve) ?? []
  const salva = nomeDe(achada.configurada)
  const botao = (fluxo?: FluxoEncontrado): React.JSX.Element => (
    <button
      type="button"
      className="rotulo-hud cursor-pointer text-accent hover:underline"
      onClick={() => {
        aoAdicionar(fluxo)
      }}
    >
      adicionar
    </button>
  )
  return (
    <li className="flex flex-col gap-1.5 border border-border px-3 py-2 text-xs">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="font-semibold" data-numerico>
          {achada.ip}
        </span>
        {achada.ips !== undefined && (
          <span className="text-muted-foreground" data-numerico>
            também em {achada.ips.join(', ')}
          </span>
        )}
        {achada.mac !== undefined && (
          <span className="text-muted-foreground" data-numerico>
            {achada.mac}
          </span>
        )}
        <span className="text-muted-foreground">{marcas.join(' · ')}</span>
        {achada.latenciaMs !== undefined && (
          <span
            className="text-muted-foreground"
            data-numerico
            title="Quanto a câmera leva para responder a este PC, ida e volta."
          >
            responde em {numero(achada.latenciaMs, 1)} ms
          </span>
        )}
        {achada.fluxos === undefined && (
          <span className="ml-auto">
            {salva !== undefined ? (
              <span className="rotulo-hud text-state-ok">é a {salva}</span>
            ) : (
              botao()
            )}
          </span>
        )}
      </div>
      {servem.map((fluxo) => (
        <div
          key={`${String(fluxo.porta)}${fluxo.caminho}`}
          className="flex flex-wrap items-center gap-x-3 gap-y-1 border-l-2 border-accent-dim pl-3"
        >
          <span>
            {fluxo.titulo === undefined ? '' : `${fluxo.titulo} · `}
            {fluxo.nome}
          </span>
          {fluxo.recomendado === true && (
            <span
              className="rotulo-hud text-state-ok"
              title="O vídeo indicado para o perfil desta máquina: a melhor imagem no alto e no ultra, a mais leve no baixo e no médio."
            >
              indicado{perfil === null ? '' : ` · ${perfil}`}
            </span>
          )}
          <span className="text-muted-foreground" data-numerico>
            {fluxo.codec.toUpperCase()}
            {fluxo.largura === undefined
              ? ''
              : ` ${String(fluxo.largura)}×${String(fluxo.altura)}`}
            {' · '}
            {fluxo.transporte.toUpperCase()}
            {fluxo.comSenha ? ' · com senha' : ''}
          </span>
          <span className="ml-auto">
            {nomeDe(fluxo.configurada) !== undefined ? (
              <span className="rotulo-hud text-state-ok">
                é a {nomeDe(fluxo.configurada)}
              </span>
            ) : (
              botao(fluxo)
            )}
          </span>
          {resumoDasMedidas(fluxo) !== undefined && (
            <span className="w-full text-muted-foreground" data-numerico>
              {resumoDasMedidas(fluxo)}
            </span>
          )}
          {/* A salva abre por um transporte e o outro mediu melhor: um clique
              troca, sem abrir o formulário. */}
          {(() => {
            const salva = cameras.find(
              (camera) => camera.id === fluxo.configurada,
            )
            const medido = fluxo.medidas?.some(
              (medida) =>
                medida.abriu && medida.transporte === fluxo.transporte,
            )
            if (
              salva === undefined ||
              medido !== true ||
              (salva.transporte ?? 'udp') === fluxo.transporte
            ) {
              return null
            }
            return (
              <span className="flex w-full flex-wrap items-center gap-x-3 text-state-warn">
                {salva.nome} abre por{' '}
                {(salva.transporte ?? 'udp').toUpperCase()}, e{' '}
                {fluxo.transporte.toUpperCase()} mediu melhor.
                <button
                  type="button"
                  className="rotulo-hud cursor-pointer text-accent hover:underline"
                  onClick={() => {
                    aoUsarTransporte(salva.id, fluxo.transporte)
                  }}
                >
                  usar {fluxo.transporte}
                </button>
              </span>
            )
          })()}
        </div>
      ))}
      {outros.length > 0 && (
        <p className="border-l-2 border-border pl-3 text-muted-foreground">
          {String(outros.length)} {outros.length === 1 ? 'vídeo' : 'vídeos'} em{' '}
          {[...new Set(outros.map((fluxo) => fluxo.codec.toUpperCase()))].join(
            ', ',
          )}{' '}
          — a ponte ainda só decodifica HEVC.
        </p>
      )}
      {achada.motivo !== undefined && (
        <p className="text-state-warn">{achada.motivo}</p>
      )}
    </li>
  )
}

function FormularioDeCamera({
  formulario,
  mudar,
  aoTestar,
  aoSalvar,
  aoCancelar,
}: {
  formulario: Formulario
  mudar: (novo: Formulario) => void
  aoTestar: () => void
  aoSalvar: () => void
  aoCancelar: () => void
}): React.JSX.Element {
  const campo = (
    rotulo: string,
    chave:
      'nome' | 'ip' | 'porta' | 'caminho' | 'usuario' | 'senha' | 'dispositivo',
    extra: { tipo?: string; dica?: string } = {},
  ): React.JSX.Element => (
    <label className="flex flex-col gap-1">
      <span className="rotulo-hud">{rotulo}</span>
      <input
        type={extra.tipo ?? 'text'}
        value={formulario[chave]}
        placeholder={extra.dica}
        onChange={(evento) => {
          mudar({ ...formulario, [chave]: evento.target.value })
        }}
        className={CAMPO}
      />
    </label>
  )
  const yoosee = formulario.modo === 'yoosee'
  const pronto =
    formulario.nome.trim() !== '' &&
    (yoosee
      ? /^\d{6,12}$/.test(formulario.dispositivo.trim())
      : formulario.ip.trim() !== '')

  return (
    <section className="flex flex-col gap-3 border border-accent-dim p-3">
      <h3 className="rotulo-hud text-accent">
        {formulario.id === undefined ? 'nova câmera' : 'editar câmera'} ·{' '}
        {yoosee ? 'yoosee' : 'rtsp'}
      </h3>
      <div className="sm:grid-cols-2 grid grid-cols-1 gap-3">
        {campo('nome', 'nome', { dica: 'Quintal' })}
        {yoosee ? (
          campo('id da câmera (app Yoosee)', 'dispositivo', {
            dica: 'Informações do dispositivo → ID',
          })
        ) : (
          <>
            {campo('ip', 'ip', { dica: '192.168.2.50' })}
            {campo('porta', 'porta')}
            {campo('caminho', 'caminho', { dica: '/onvif1' })}
            {campo('usuário', 'usuario')}
            {campo('senha', 'senha', {
              tipo: 'password',
              dica: formulario.id === undefined ? '' : 'vazia mantém a salva',
            })}
            <label className="flex flex-col gap-1">
              <span className="rotulo-hud">transporte</span>
              <select
                value={formulario.transporte}
                onChange={(evento) => {
                  mudar({
                    ...formulario,
                    transporte: evento.target.value === 'tcp' ? 'tcp' : 'udp',
                  })
                }}
                className={CAMPO}
              >
                <option value="udp">UDP (Yoosee e a maioria)</option>
                <option value="tcp">TCP</option>
              </select>
            </label>
          </>
        )}
      </div>
      <label className="flex cursor-pointer items-center gap-3">
        <input
          type="checkbox"
          checked={formulario.abaixar}
          onChange={(evento) => {
            mudar({ ...formulario, abaixar: evento.target.checked })
          }}
          className="h-4 w-4 accent-(--color-accent)"
        />
        <span className="text-xs">
          abaixar a câmera até o fim ao abrir — para a zona da porta cair sempre
          no mesmo chão
        </span>
      </label>
      <div className="flex flex-wrap gap-2">
        {!yoosee && <Botao aoClicar={aoTestar}>testar</Botao>}
        <Botao aoClicar={aoSalvar} desligado={!pronto}>
          salvar
        </Botao>
        <Botao aoClicar={aoCancelar}>cancelar</Botao>
      </div>
    </section>
  )
}
