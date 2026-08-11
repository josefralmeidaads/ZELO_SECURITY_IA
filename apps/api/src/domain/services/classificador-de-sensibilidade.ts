import type { Sensibilidade } from '../value-objects/sensibilidade.js'
import { contemExpressao } from '../value-objects/texto.js'

/**
 * Fato dito por voz nasce **`media`**, sobe para `alta` por assunto.
 *
 * **Por que não `alta` para tudo.** Seria o padrão mais restrito, e foi a
 * primeira ideia — mas hoje a sensibilidade não decide nada no portão:
 * `AutorizarCompartilhamento` pede autorização para *qualquer* fato pessoal
 * que vá para a nuvem, classificado como for. Marcar tudo de `alta` não
 * protegeria um bit a mais e apagaria o único consumidor real da
 * classificação: o destaque do painel, que `apps/web/CLAUDE.md` pede para
 * fatos sensíveis. Tudo destacado é nada destacado.
 *
 * **Por que nunca `baixa`.** Essa é a parte restritiva que importa. `baixa`
 * existe para o usuário atribuir pela tela, olhando o fato; nada que entrou
 * sem ninguém classificar deve cair no degrau mais permissivo — é o que
 * sobreviveria a uma mudança futura em que a sensibilidade passe a liberar
 * saída sem perguntar.
 *
 * **Errar para cima é barato aqui.** Uma palavra que escala sem precisar só
 * destaca um fato a mais no painel. Uma que deixa passar não abre porta
 * nenhuma, porque o portão continua perguntando. Por isso a lista é curta e
 * explícita em vez de esperta: heurística grande erraria mais e explicaria
 * menos.
 */
const ASSUNTOS_SENSIVEIS: readonly string[] = [
  // Saúde
  'remedio',
  'remedios',
  'medicamento',
  'medicamentos',
  'doenca',
  'diagnostico',
  'medico',
  'terapia',
  'depressao',
  'ansiedade',
  'diabetes',
  'cirurgia',
  'alergia',
  'alergico',
  'pressao alta',

  // Dinheiro
  'salario',
  'cartao',
  'pix',
  'divida',
  'dividas',
  'financiamento',
  'emprestimo',
  'boleto',
  'cpf',
  'conta do banco',
  'conta bancaria',

  // Credenciais
  'senha',
  'senhas',
  'login',
  'token',

  // Outra pessoa: consentimento de terceiro não existe aqui
  // (value-objects/sensibilidade.ts).
  'minha esposa',
  'meu marido',
  'minha mulher',
  'meu filho',
  'minha filha',
  'meus filhos',
  'minha mae',
  'meu pai',
  'meu irmao',
  'minha irma',
  'meu chefe',
  'meu namorado',
  'minha namorada',
  'meu sogro',
  'minha sogra',
]

export function classificarSensibilidade(texto: string): Sensibilidade {
  const sensivel = ASSUNTOS_SENSIVEIS.some((assunto) =>
    contemExpressao(texto, assunto),
  )
  return sensivel ? 'alta' : 'media'
}
