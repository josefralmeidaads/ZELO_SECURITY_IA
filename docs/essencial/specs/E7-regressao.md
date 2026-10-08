# E7 — O que não pode quebrar

Toda mudança do `essencial` passa por esta lista **antes** de ir ao cliente,
e a lista inteira roda no teste final (F3). O agent `essencial-revisor` cobra.

## 1. Comportamento

| #   | Situação                                              | Esperado                                                                            |
| --- | ----------------------------------------------------- | ----------------------------------------------------------------------------------- |
| 1   | Pessoa entra em cena                                  | push e WhatsApp com foto, uma vez por passagem                                      |
| 2   | Pessoa sai                                            | saída com a duração, sem nova chegada                                               |
| 3   | Pessoa pisa na zona da campainha vindo de fora        | campainha e frase nas caixas do PC, no console, push e WhatsApp; uma vez por trilha |
| 4   | Pessoa pisa na zona de invasão                        | sirene nas caixas do PC e no console, push e WhatsApp; 15 s entre dois              |
| 5   | Carro e moto entram                                   | aviso com o tipo certo e foto; saída depois                                         |
| 6   | Caminhão ou picape                                    | "veículo" (ou "caminhão" se a câmera escolheu)                                      |
| 7   | Objeto parado confundido (caixa da Garagem)           | nenhum aviso                                                                        |
| 8   | Carro estacionado desde antes de o Zelo abrir         | aviso só quando ele se mexe                                                         |
| 9   | Veículo de relance à noite (nota baixa, atravessando) | aviso, como hoje                                                                    |
| 10  | Regras de aviso (máximo, intervalo, atraso, textos)   | iguais às de hoje                                                                   |
| 11  | Vigilância contínua                                   | volta como o cliente deixou depois de reabrir o Zelo                                |
| 12  | Câmera cai (DVR reinicia, cabo)                       | reconecta sozinha; erro no console enquanto isso                                    |
| 13  | Alarme Intelbras                                      | armar e desarmar pelo console no PC e no celular                                    |
| 14  | Push tocado no celular                                | abre a foto da passagem                                                             |
| 15  | Câmera aberta e fechada várias vezes                  | sem queda da ponte; memória volta (E4)                                              |
| 16  | Outros perfis no PC com a RTX                         | sobem e funcionam como antes                                                        |

## 2. Provas que não precisam do cliente

- **Testes automáticos:** `pnpm verificar` e
  `py -V:3.12 -m pytest integrations/camera` verdes.
- **Clipes da loja:** `integrations.camera.depurar_video` com os mesmos clipes
  antes e depois — mesmas chegadas, saídas, campainhas, invasões e veículos
  (tolerância zero para eventos perdidos).
- **A/B de detecção** (E3.2, E3.3): contagem de quadros com pessoa e com
  veículo nos mesmos clipes, diferença ≤ 2%.
- **Variável desligada = hoje:** com o `.env` sem nenhuma variável nova, os
  eventos dos clipes são idênticos aos da branch do cliente.

## 3. Clipes que precisamos ter

Gravados no sábado (`SABADO-2026-10-10.md`): 2 min de cada câmera com
movimento, a caixa da Garagem, o expositor do Canal 3, e — se o cliente
aceitar mudar o secundário — principal e secundário ao mesmo tempo.
