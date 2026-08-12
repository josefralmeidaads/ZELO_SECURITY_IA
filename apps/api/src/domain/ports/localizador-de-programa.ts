/**
 * Procura um programa instalado pelo nome que o usuário usa para chamá-lo.
 *
 * Existe para o agente parar de depender de alguém editar `PROGRAMAS_PERMITIDOS`
 * a cada programa novo (D31, passo 2). O que ele **não** faz é afrouxar D20: a
 * lista de permissão continua existindo, e continua sendo a única fonte do que
 * pode abrir. O que muda é quem a escreve — antes um humano num editor, agora
 * o próprio usuário, falando, com o agente repetindo o que aprendeu.
 *
 * A busca é **por candidatos**, e nunca por um resultado só. Escolher sozinho
 * entre "Chrome" e "Chrome Canary" seria adivinhar num lugar onde errar deixa
 * um executável errado guardado para sempre.
 */
export interface LocalizadorDePrograma {
  /**
   * Os programas instalados cujo nome se parece com o falado, do melhor para
   * o pior. Lista vazia = não achei nada, e é resposta legítima.
   */
  procurar(nome: string): Promise<readonly ProgramaEncontrado[]>
}

export interface ProgramaEncontrado {
  /** Como o sistema o chama: "Google Chrome". */
  readonly nome: string
  /** Caminho completo do executável, já resolvido. */
  readonly executavel: string
  /**
   * Como o **usuário** o chama, quando é diferente.
   *
   * Nasceu de um caso real: o agente aprendeu "Docker Desktop", que é o nome
   * instalado, e depois não abria com "abra o Docker" — a lista casa a chave
   * inteira contra a frase, e "docker desktop" não está dentro de "abra o
   * docker". Quem ensinou disse "Docker", e é por "Docker" que ele vai pedir
   * amanhã.
   *
   * O nome continua sendo o instalado, porque é o que o agente **fala** de
   * volta; o apelido é o que ele **reconhece**. Mesma distinção do
   * `PROGRAMAS_PERMITIDOS`.
   */
  readonly apelidos?: readonly string[]
}

/**
 * Os aplicativos que o usuário ensinou, entre reinícios.
 *
 * Separado do `casa.json` e do `.env` pelo mesmo motivo que as rotinas saíram
 * de lá na fase 7: isto é conteúdo criado pelo usuário, muda quando ele quiser,
 * e apagar precisa apagar de verdade.
 */
export interface RepositorioDeAplicativos {
  listar(): Promise<readonly ProgramaEncontrado[]>
  guardar(programa: ProgramaEncontrado): Promise<void>
  esquecer(nome: string): Promise<boolean>
}
