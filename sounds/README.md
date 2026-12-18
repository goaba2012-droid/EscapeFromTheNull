# Sons personalizados

Coloque seus arquivos de som nesta pasta e registre no `manifest.json`.

## Como usar
1. Coloque arquivos `.mp3`, `.wav` ou `.ogg` aqui (ex.: `dash.mp3`)
2. Edite `sounds/manifest.json` e coloque o nome do arquivo no evento desejado
3. Recarregue o jogo

## Eventos disponíveis
- `footstep` - passos
- `jump` - pulo
- `dash` - dash
- `computerStart` - começou a hackear
- `computerSuccess` - computador concluído
- `computerError` - erro no puzzle
- `alert` - alerta
- `hit` - ataque/acerto
- `grab` - capturar
- `capsule` - cápsula
- `door` - porta
- `uiClick` - clique UI
- `uiHover` - hover UI
- `win` - vitória
- `lose` - derrota
- `stun` - tonto (parede no dash)

Exemplo:
```json
{
  "dash": "dash.mp3",
  "stun": "stun.wav"
}
```
