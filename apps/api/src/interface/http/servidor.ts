import websocket from '@fastify/websocket'
import Fastify, { type FastifyInstance } from 'fastify'
import { ZodError } from 'zod'

import type { Saude } from '@zelo/contracts'
import { ErroDeDominio } from '@zelo/domain-core'

import { ComandarAlarme } from '../../application/use-cases/comandar-alarme.js'
import type { CentralDeAlarme } from '../../domain/ports/central-de-alarme.js'
import { centralDoAmbiente } from '../../infrastructure/alarme/central-intelbras-pelo-cloud.js'
import type { CamerasAoVivo } from '../../infrastructure/camera/cameras-ao-vivo.js'
import type { Ambiente } from '../../infrastructure/config/ambiente.js'
import { exigirToken, redigirUrl } from './autenticacao.js'
import { montarCameraEAvisos } from './camera-e-avisos.js'
import { registrarRotaDoAlarme } from './rotas/alarme.js'
import {
  registrarRotaDeConversa,
  type DependenciasDeConversa,
} from './rotas/conversar.js'
import {
  registrarRotasDeMemoria,
  type DependenciasDeMemoria,
} from './rotas/memoria.js'
import {
  registrarRotasDoPainel,
  type DependenciasDoPainel,
} from './rotas/painel.js'
import {
  registrarRotaDaMaquina,
  type DependenciasDaMaquina,
} from './rotas/maquina.js'

/** Fase atual do roadmap — ver docs/decisoes.md §Roadmap revisado. */
const FASE_ATUAL = 6

export type DependenciasDoServidor = DependenciasDeConversa &
  DependenciasDeMemoria &
  Omit<DependenciasDoPainel, 'ambiente' | 'alarme'> & {
    /**
     * A mesma ponte que o `ProcessarEnunciado` usa para o PTZ por voz. Ausente
     * (testes), as rotas da câmera criam a sua.
     */
    readonly camera?: CamerasAoVivo
    /**
     * A central de alarme. Ausente, vale a do `.env` (`ALARME_MAC` e
     * `ALARME_SENHA`) — e sem ela não há `/alarme` nem cartão no painel.
     */
    readonly centralDeAlarme?: CentralDeAlarme
    /** O perfil da máquina (`/maquina`). Ausente nos testes. */
    readonly perfilDaMaquina?: DependenciasDaMaquina['perfilDaMaquina']
    /** Derruba o `pnpm dev` e abre outro. Ausente nos testes. */
    readonly reiniciarOZelo?: () => void
    /** Confere o Ollama local para a tela de perfis. Ausente nos testes. */
    readonly verificadorDeConversa?: NonNullable<
      DependenciasDaMaquina['conversa']
    >['verificador']
  }

export async function criarServidor(
  ambiente: Ambiente,
  dependencias: DependenciasDoServidor,
): Promise<FastifyInstance> {
  const servidor = Fastify({
    logger: {
      level: ambiente.LOG_NIVEL,
      serializers: {
        // O token do WebSocket viaja na URL, porque o navegador não deixa
        // definir cabeçalho ao abrir um socket. Sem isto ele apareceria em
        // toda linha de log de requisição.
        req(requisicao: { method: string; url: string }) {
          return { method: requisicao.method, url: redigirUrl(requisicao.url) }
        },
      },
    },
  })

  await servidor.register(websocket)

  // O painel roda no Vite, em outra porta. Sem isto o navegador recusa a
  // chamada — e a API continua presa a 127.0.0.1 (D5), então liberar a origem
  // local não abre nada para a rede.
  //
  // Devolve a origem que veio, em vez de uma fixa: `localhost:5173` e
  // `127.0.0.1:5173` são origens distintas para o navegador, e responder com
  // uma quando a outra pediu é o mesmo que não responder.
  servidor.addHook('onRequest', (requisicao, resposta, seguir) => {
    const origem = requisicao.headers.origin
    if (origem !== undefined && ambiente.origensDoPainel.has(origem)) {
      void resposta.header('access-control-allow-origin', origem)
      void resposta.header('vary', 'origin')
    }
    // `authorization` precisa estar aqui, e a falta dele foi um defeito real:
    // um cabeçalho fora da lista de "simples" faz o navegador mandar um
    // preflight antes, e o preflight recusado vira "Failed to fetch" — sem
    // nenhuma menção a CORS. O WebSocket seguia funcionando porque não tem
    // preflight, e a assimetria escondia a causa.
    void resposta.header(
      'access-control-allow-headers',
      'content-type,authorization',
    )
    // DELETE precisa estar aqui: o navegador manda um preflight antes dele, e
    // um método não anunciado é bloqueado **antes** de a requisição sair. O
    // sintoma não é um erro de servidor, é botão que não faz nada — foi o que
    // aconteceu com "apagar frase" e com "esquecer" da memória pessoal.
    void resposta.header(
      'access-control-allow-methods',
      'GET,POST,DELETE,OPTIONS',
    )
    if (requisicao.method === 'OPTIONS') {
      void resposta.status(204).send()
      return
    }
    seguir()
  })

  // **Depois do CORS, e a ordem importa.** Os hooks correm na ordem de
  // registro: com este antes, a resposta 401 saía sem `access-control-allow-origin`,
  // o navegador a descartava, e o painel mostrava "Failed to fetch" — um
  // sintoma que parece rede quebrada e é credencial faltando. O erro precisa
  // conseguir chegar até quem o causou.
  //
  // D5: com a API exposta fora da máquina, tudo que vem de fora apresenta o
  // token. Sem efeito no padrão, que é fechada em 127.0.0.1.
  exigirToken(servidor, ambiente)

  // Pedido malformado e regra de domínio violada são erro de quem chamou —
  // 400, não 500. Sem isto, um enunciado vazio viraria "erro interno" e
  // mandaria procurar defeito onde não há.
  servidor.setErrorHandler((erro, _requisicao, resposta) => {
    if (erro instanceof ZodError) {
      return resposta
        .status(400)
        .send({ codigo: 'pedido_invalido', mensagem: erro.message })
    }
    if (erro instanceof ErroDeDominio) {
      return resposta
        .status(400)
        .send({ codigo: erro.codigo, mensagem: erro.message })
    }
    // Erro que já sabe seu próprio status mantém o status. O Fastify usa isso
    // para coisas como corpo malformado, que são 400 — e devolver 500 mandaria
    // procurar defeito no servidor quando o problema veio na requisição.
    const status = (erro as { statusCode?: number }).statusCode
    if (
      erro instanceof Error &&
      typeof status === 'number' &&
      status >= 400 &&
      status < 500
    ) {
      return resposta
        .status(status)
        .send({ codigo: erro.name, mensagem: erro.message })
    }

    servidor.log.error({ erro }, 'falha não tratada')
    return resposta
      .status(500)
      .send({ codigo: 'erro_interno', mensagem: 'Falha inesperada.' })
  })

  servidor.get('/saude', (): Saude => {
    return { ok: true, versao: '0.0.0', fase: FASE_ATUAL }
  })

  const centralDeAlarme =
    dependencias.centralDeAlarme ??
    centralDoAmbiente(ambiente, (mensagem) => {
      servidor.log.info(mensagem)
    })

  registrarRotaDeConversa(servidor, dependencias)
  const painel = registrarRotasDoPainel(servidor, {
    ...dependencias,
    ambiente,
    alarme: centralDeAlarme !== undefined,
  })
  if (centralDeAlarme !== undefined) {
    registrarRotaDoAlarme(servidor, {
      alarme: new ComandarAlarme({ central: centralDeAlarme }),
    })
  }
  montarCameraEAvisos(
    servidor,
    ambiente,
    dependencias.preferencias,
    painel,
    dependencias.camera,
    () => dependencias.perfilDaMaquina?.gravado() ?? null,
  )
  registrarRotasDeMemoria(servidor, dependencias)
  if (dependencias.perfilDaMaquina !== undefined) {
    registrarRotaDaMaquina(servidor, {
      perfilDaMaquina: dependencias.perfilDaMaquina,
      perfilEmVigor: ambiente.ZELO_PERFIL,
      trocaAutomatica: ambiente.ZELO_DEV_VIGIA === '1',
      aguardando: ambiente.ZELO_AGUARDANDO_PERFIL === '1',
      ...(dependencias.verificadorDeConversa === undefined
        ? {}
        : {
            conversa: {
              verificador: dependencias.verificadorDeConversa,
              modeloDoUltra: ambiente.OLLAMA_MODELO,
            },
          }),
      reiniciar:
        dependencias.reiniciarOZelo ??
        (() => {
          // Sem reiniciador (testes): nada a derrubar.
        }),
    })
  }

  return servidor
}
