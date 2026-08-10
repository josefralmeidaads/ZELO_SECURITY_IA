import type { Dispositivo } from '../entities/dispositivo.js'
import type { Rotina } from '../entities/rotina.js'
import type { Comando } from './comando.js'

/**
 * O que o enunciado quer dizer. Os cinco resultados do `ResolvedorDeIntencao`
 * (apps/api/CLAUDE.md), como união discriminada — assim o compilador cobra o
 * tratamento de cada caso em vez de deixar um cair no `else`.
 */
export type Intencao =
  | PedirRepeticao
  | PedirDesambiguacao
  | RespostaDeErro
  | ComandoResolvido
  | RotinaResolvida
  | Conversa

/**
 * Uma frase que dispara vários comandos de uma vez — "cheguei", "boa noite".
 *
 * Fica ao lado de `ComandoResolvido` e não dentro dele porque a resposta é
 * outra: "Pronto, senhor" serve para uma luz; para uma rotina o usuário quer
 * saber **o que** aconteceu, já que ele não nomeou nenhum aparelho.
 */
export interface RotinaResolvida {
  readonly tipo: 'rotina'
  readonly rotina: Rotina
  readonly gatilho: string
  readonly alvos: readonly Dispositivo[]
}

/** 1. A transcrição veio fraca demais para agir sobre ela. */
export interface PedirRepeticao {
  readonly tipo: 'pedir_repeticao'
  readonly confianca: number
}

/**
 * 2. Mais de um alvo possível.
 *
 * "Numa casa com várias luzes, executar no alvo errado é o erro que mais
 * irrita no uso diário. Prefira perguntar a adivinhar." — apps/api/CLAUDE.md
 */
export interface PedirDesambiguacao {
  readonly tipo: 'pedir_desambiguacao'
  readonly candidatos: readonly Dispositivo[]
}

/** 3. O alvo não existe, não responde, ou não faz o que foi pedido. */
export interface RespostaDeErro {
  readonly tipo: 'resposta_de_erro'
  readonly codigo:
    'alvo_desconhecido' | 'alvo_sem_resposta' | 'acao_nao_suportada'
  readonly mensagem: string
}

/** 4. Intenção reconhecida, alvo único. */
export interface ComandoResolvido {
  readonly tipo: 'comando'
  readonly comando: Comando
  readonly alvo: Dispositivo
}

/** 5. Nada de controle — vai para o LLM. */
export interface Conversa {
  readonly tipo: 'conversa'
}
