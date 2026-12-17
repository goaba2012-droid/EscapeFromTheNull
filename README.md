# Escape From The Null

Jogo 3D de terror/sobrevivência no navegador (Three.js).

## Jogar
- **Modo solo (funciona no GitHub Pages):** Sobrevivente vs IA e Monstro vs IA.
- **Modo PvP + contas + ranking + salas por código:** requer o servidor Python (`server.py`), porque usa API + WebSocket.

## Rodar localmente (com PvP/contas/ranking)
```bash
python server.py
```
Depois abra: `http://127.0.0.1:8080/index.html`

## Controles
- **WASD** mover
- **Espaço** pular
- **C** agachar
- **E** interagir (PC/porta/armário/cápsula)
- **Z** habilidade (Vidente/Corrupted)
- **F** tela cheia

## GitHub Pages
O site estático pode ser publicado no GitHub Pages, mas as funções online (login/ranking/salas PvP por WebSocket) só funcionam quando o `server.py` estiver rodando em um servidor.
