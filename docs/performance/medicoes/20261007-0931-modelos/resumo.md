# YOLO26s × YOLO26n — 8570 quadros, formas 384x640, 640x576, GPU

| | 26s | 26n |
| --- | ---: | ---: |
| predict p50 / p90 (ms) | 25.8 / 30.4 | 17.9 / 20.7 |
| quadros com pessoa | 2061 | 1355 |
| quadros com veículo | 5286 | 5261 |
| pessoas somadas | 2086 | 1365 |
| veículos somados | 8539 | 7481 |

Divergências: {"s_viu_pessoa_n_nao": 723, "n_viu_pessoa_s_nao": 12, "s_viu_veiculo_n_nao": 1060, "n_viu_veiculo_s_nao": 32}. 80 imagens em `divergencias/` (s à esquerda, n à direita).
