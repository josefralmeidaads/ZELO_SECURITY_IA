# integrations — CLAUDE.md

Adapters de controle da casa. Implementam a port `ControladorDeDispositivos` do domínio.

Regras globais: `CLAUDE.md` da raiz.

---

## Topologia atual da casa

Luzes **Tuya**, hoje integradas à Alexa. O objetivo é assumir esse controle sem depender da Alexa nem da nuvem Tuya.

```
IRON_MAN_IA ──► Home Assistant ──► LocalTuya ──► lâmpadas (LAN)
                      └──────────► Tuya Cloud (fallback)
```

O agente deve suportar **qualquer equipamento compatível**, não só as luzes. Por isso o Home Assistant no meio: quando entrar tomada, sensor ou termostato de outra marca, o domínio não muda — só a configuração do HA.

---

## Caminhos de integração

| Opção                     | Quando usar                                                         |
| ------------------------- | ------------------------------------------------------------------- |
| **LocalTuya** (HA)        | **Preferido.** Controle direto na LAN, sem internet, latência baixa |
| **Tuya Cloud** (HA)       | Fallback e descoberta inicial de dispositivos                       |
| **Tuya Cloud API direta** | Só se abandonar o Home Assistant — não recomendado                  |

### LocalTuya exige local keys

Cada dispositivo Tuya tem `device_id` e `local_key`, obtidos pela conta de desenvolvedor Tuya IoT. Sem elas não há controle local.

**São credenciais.** Vão em variável de ambiente ou secret store, nunca em código versionado.

---

## Regras de implementação

- O adapter traduz `Comando` do domínio em chamada do HA — **não decide nada**. Desambiguação, validação e resolução de alvo são do domínio.
- Estado de dispositivo é **cacheado com TTL curto**, nunca assumido. Alguém pode ter apagado a luz no interruptor físico.
- Toda operação é idempotente: mandar "acender" numa luz já acesa não é erro.
- Falha de dispositivo devolve erro de domínio tipado, nunca exceção crua da lib.

---

## Nomeação de dispositivos

O nome no Home Assistant é o que o usuário vai falar. Configure nomes **naturais e distintos por cômodo** ("luz da sala", "luz da cozinha"), evitando nomes foneticamente próximos — o STT confunde "sala" e "sala de jantar" com facilidade.

Se dois dispositivos tiverem nomes parecidos, o `ResolvedorDeIntencao` vai cair em desambiguação com frequência e a experiência piora. Resolva na nomeação, não no código.

---

## Conviver com a Alexa

Não é necessário remover a Alexa. Ambas podem controlar os mesmos dispositivos via Tuya. Só tenha em mente que o estado pode mudar por fora — mais um motivo para o cache ter TTL curto e o sistema nunca assumir que conhece o estado atual.
