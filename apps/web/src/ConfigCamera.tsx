import type { CameraConfigurada, CameraEncontrada } from '@iron/contracts'
import { useState } from 'react'

import { Botao } from './Notificacoes.js'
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

/**
 * "Config. Câmera": quais câmeras o Jarvis conhece e qual ele assiste.
 *
 * Três caminhos para uma câmera entrar: a **busca** na rede (RTSP, ONVIF e
 * Yoosee pelo MAC), o **RTSP** à mão, e a **Yoosee pelo ID** do app — que
 * alcança a câmera pela nuvem dela, em qualquer rede. A zona da porta se
 * desenha na camada da câmera, sobre o vídeo.
 */
export function ConfigCamera(): React.JSX.Element {
  const { estado, resultado, pedir, limparResultado } = useCameras()
  const [formulario, setFormulario] = useState<Formulario | undefined>()

  if (estado === undefined) {
    return <p className="text-xs text-muted-foreground">conectando…</p>
  }

  const abrir = (novo: Formulario): void => {
    limparResultado()
    setFormulario(novo)
  }

  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col gap-2">
        <h3 className="rotulo-hud text-accent">câmeras salvas</h3>
        <ul className="flex flex-col gap-1">
          {estado.cameras.map((camera) => (
            <LinhaDaCamera
              key={camera.id}
              camera={camera}
              aoAtivar={() => {
                pedir({ tipo: 'ativar', id: camera.id })
              }}
              aoEditar={() => {
                abrir(daCamera(camera))
              }}
              aoRemover={() => {
                pedir({ tipo: 'remover', id: camera.id })
              }}
            />
          ))}
        </ul>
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
        <p
          className={`text-xs ${resultado.ok ? 'text-state-ok' : 'text-state-warn'}`}
        >
          {resultado.mensagem}
        </p>
      )}

      <section className="flex flex-col gap-2 border-t border-border pt-4">
        <h3 className="rotulo-hud text-accent">buscar na rede</h3>
        <p className="text-xs text-muted-foreground">
          Procura câmeras nas redes deste PC: RTSP (porta 554), ONVIF e Yoosee
          pelo MAC. Câmera atrás de outro roteador não aparece — a Yoosee entra
          pelo ID.
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <Botao
            aoClicar={() => {
              pedir({ tipo: 'buscar' })
            }}
            desligado={estado.buscando}
          >
            {estado.buscando ? 'buscando…' : 'buscar câmeras'}
          </Botao>
          {estado.redes.length > 0 && (
            <span className="rotulo-hud">{estado.redes.join(' · ')}</span>
          )}
        </div>
        {estado.encontradas.length === 0 && estado.redes.length > 0 && (
          <p className="text-xs text-muted-foreground">
            nenhuma câmera achada.
          </p>
        )}
        <ul className="flex flex-col gap-1">
          {estado.encontradas.map((achada) => (
            <LinhaEncontrada
              key={achada.ip}
              achada={achada}
              salva={estado.cameras.find((c) => c.id === achada.configurada)}
              aoAdicionar={() => {
                abrir({
                  ...VAZIO,
                  modo: achada.yoosee && !achada.rtsp ? 'yoosee' : 'rtsp',
                  nome: '',
                  ip: achada.ip,
                  ...(achada.mac === undefined ? {} : { mac: achada.mac }),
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
  aoAtivar,
  aoEditar,
  aoRemover,
}: {
  camera: CameraConfigurada
  aoAtivar: () => void
  aoEditar: () => void
  aoRemover: () => void
}): React.JSX.Element {
  const onde =
    camera.tipo === 'yoosee'
      ? `Yoosee · ID ${camera.dispositivo ?? 'do .env'}`
      : `RTSP · ${camera.ip ?? '?'}:${String(camera.porta ?? 554)}${camera.caminho ?? ''}`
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

function LinhaEncontrada({
  achada,
  salva,
  aoAdicionar,
}: {
  achada: CameraEncontrada
  salva: CameraConfigurada | undefined
  aoAdicionar: () => void
}): React.JSX.Element {
  const marcas = [
    achada.yoosee ? 'Yoosee' : undefined,
    achada.rtsp ? 'RTSP' : undefined,
    achada.onvif === undefined ? undefined : `ONVIF :${String(achada.onvif)}`,
    achada.fabricante === undefined
      ? undefined
      : `${achada.fabricante}${achada.modelo === undefined ? '' : ` ${achada.modelo}`}`,
    achada.pedeSenha ? 'pede senha' : undefined,
  ].filter((marca) => marca !== undefined)
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1 border border-border px-3 py-2 text-xs">
      <span className="font-semibold" data-numerico>
        {achada.ip}
      </span>
      {achada.mac !== undefined && (
        <span className="text-muted-foreground" data-numerico>
          {achada.mac}
        </span>
      )}
      <span className="text-muted-foreground">{marcas.join(' · ')}</span>
      <span className="ml-auto">
        {salva !== undefined ? (
          <span className="rotulo-hud text-state-ok">é a {salva.nome}</span>
        ) : (
          <button
            type="button"
            className="rotulo-hud cursor-pointer text-accent hover:underline"
            onClick={aoAdicionar}
          >
            adicionar
          </button>
        )}
      </span>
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
