// Sistema de hackeamento de 35 segundos e puzzles interativos nos computadores

export class HackingController {
  constructor(uiElements, audio, callbacks) {
    this.ui = uiElements;
    this.audio = audio;
    this.callbacks = callbacks; // { onComplete(pc), onFail(pc), onCancel() }

    this.activeComputer = null;
    this.activePuzzle = null;
    this.nextPuzzleIn = 0;
    this.keyTickTimer = 0;

    this._bindButtons();
  }

  _bindButtons() {
    this.ui.timingBtn.addEventListener('click', () => {
      if (this.activePuzzle?.type === 'timing') {
        this._submitTiming();
      }
    });

    this.ui.choiceBtns.forEach((btn, idx) => {
      btn.addEventListener('click', () => {
        this._submitNumber(idx + 1);
      });
    });

    this.ui.cancelBtn.addEventListener('click', () => {
      this.stop(false);
    });
  }

  get isHacking() {
    return this.activeComputer !== null;
  }

  start(computer, nowSec) {
    if (!computer || computer.completed || nowSec < computer.lockedUntil) return false;
    this.activeComputer = computer;
    this.activePuzzle = null;
    this.nextPuzzleIn = 4.5 + Math.random() * 3.0;
    this.keyTickTimer = 0;

    this.ui.overlay.classList.remove('hidden');
    this.ui.pcTitle.textContent = computer.name;
    this.ui.puzzleBox.classList.add('hidden');
    this.ui.statusMsg.textContent = 'Decodificando sistema... Fique atento aos puzzles!';
    this.ui.statusMsg.className = 'hack-status';

    this._renderProgress();
    return true;
  }

  stop(triggerFailIfPuzzleActive = false) {
    if (!this.activeComputer) return;
    const pc = this.activeComputer;
    const hadPuzzle = this.activePuzzle !== null;
    this.activeComputer = null;
    this.activePuzzle = null;
    this.ui.overlay.classList.add('hidden');
    this.ui.puzzleBox.classList.add('hidden');

    if (triggerFailIfPuzzleActive && hadPuzzle) {
      this._failPuzzleOnComputer(pc, 'Conexão interrompida durante o puzzle!');
    }
    this.callbacks.onCancel?.();
  }

  handleKeyDown(e) {
    if (!this.activeComputer) return false;

    if (e.code === 'Escape' || e.code === 'KeyE') {
      e.preventDefault();
      this.stop(this.activePuzzle !== null);
      return true;
    }

    if (!this.activePuzzle) return false;

    if (this.activePuzzle.type === 'timing' && e.code === 'Space') {
      e.preventDefault();
      this._submitTiming();
      return true;
    }

    const numMap = { Digit1: 1, Digit2: 2, Digit3: 3, Digit4: 4, Numpad1: 1, Numpad2: 2, Numpad3: 3, Numpad4: 4 };
    if (numMap[e.code]) {
      e.preventDefault();
      this._submitNumber(numMap[e.code]);
      return true;
    }

    return false;
  }

  update(dt, nowSec) {
    if (!this.activeComputer) return;
    const pc = this.activeComputer;

    if (nowSec < pc.lockedUntil) {
      this._renderProgress();
      return;
    }

    // Progresso contínuo de 35 segundos
    pc.progress = Math.min(pc.duration, pc.progress + dt);
    this.keyTickTimer -= dt;
    if (this.keyTickTimer <= 0) {
      this.audio.playKeyClick();
      this.keyTickTimer = 0.24;
    }

    if (pc.progress >= pc.duration) {
      pc.progress = pc.duration;
      pc.completed = true;
      this.activeComputer = null;
      this.activePuzzle = null;
      this.ui.overlay.classList.add('hidden');
      this.audio.playComputerComplete();
      this.callbacks.onComplete?.(pc);
      return;
    }

    // Gerenciar puzzle periódico durante os 35 segundos
    if (!this.activePuzzle) {
      this.nextPuzzleIn -= dt;
      if (this.nextPuzzleIn <= 0 && pc.progress < pc.duration - 2.5) {
        this._spawnPuzzle();
      }
    } else {
      this._updatePuzzle(dt);
    }

    this._renderProgress();
  }

  _spawnPuzzle() {
    this.audio.playPuzzleAppear();
    this.ui.puzzleBox.classList.remove('hidden');

    const roll = Math.random();
    if (roll < 0.45) {
      // Puzzle 1: Calibração de timing (Espaço)
      const zoneStart = 0.3 + Math.random() * 0.42;
      const zoneWidth = 0.21;
      this.activePuzzle = {
        type: 'timing',
        pos: 0,
        dir: 1,
        speed: 1.05 + Math.random() * 0.35,
        zoneStart,
        zoneEnd: zoneStart + zoneWidth,
        timeLeft: 4.5,
        maxTime: 4.5,
      };
      this.ui.puzzleTitle.textContent = 'PUZZLE: CALIBRAÇÃO DE SINAL';
      this.ui.puzzleHint.textContent = 'Pressione [ESPAÇO] (ou clique) quando a barra estiver na zona verde!';
      this.ui.timingWrap.classList.remove('hidden');
      this.ui.choicesWrap.classList.add('hidden');
      this.ui.timingZone.style.left = `${zoneStart * 100}%`;
      this.ui.timingZone.style.width = `${zoneWidth * 100}%`;
    } else if (roll < 0.78) {
      // Puzzle 2: Sequência numérica rápida (1..4)
      const seq = [
        1 + Math.floor(Math.random() * 4),
        1 + Math.floor(Math.random() * 4),
        1 + Math.floor(Math.random() * 4),
      ];
      this.activePuzzle = {
        type: 'sequence',
        seq,
        step: 0,
        timeLeft: 5.5,
        maxTime: 5.5,
      };
      this.ui.puzzleTitle.textContent = 'PUZZLE: SEQUÊNCIA DE BYPASS';
      this._renderSequenceHint();
      this.ui.timingWrap.classList.add('hidden');
      this.ui.choicesWrap.classList.remove('hidden');
      this.ui.choiceBtns.forEach((b, i) => {
        b.classList.remove('hidden');
        b.textContent = `[${i + 1}]`;
      });
    } else {
      // Puzzle 3: Decodificador lógico (soma rápida)
      const a = 2 + Math.floor(Math.random() * 7);
      const b = 1 + Math.floor(Math.random() * 8);
      const ans = a + b;
      const opts = new Set([ans]);
      while (opts.size < 4) {
        opts.add(Math.max(1, ans + Math.floor(Math.random() * 7) - 3));
      }
      const list = Array.from(opts).sort(() => Math.random() - 0.5);
      const correctIdx = list.indexOf(ans) + 1;

      this.activePuzzle = {
        type: 'math',
        correctIdx,
        timeLeft: 5.5,
        maxTime: 5.5,
      };
      this.ui.puzzleTitle.textContent = 'PUZZLE: CHAVE DE ACESSO';
      this.ui.puzzleHint.textContent = `Resolva rápido: ${a} + ${b} = ?`;
      this.ui.timingWrap.classList.add('hidden');
      this.ui.choicesWrap.classList.remove('hidden');
      this.ui.choiceBtns.forEach((btn, i) => {
        btn.classList.remove('hidden');
        btn.textContent = `[${i + 1}] ${list[i]}`;
      });
    }
  }

  _renderSequenceHint() {
    if (!this.activePuzzle || this.activePuzzle.type !== 'sequence') return;
    const { seq, step } = this.activePuzzle;
    const formatted = seq
      .map((n, idx) => (idx < step ? `✓${n}` : idx === step ? `[${n}]` : `${n}`))
      .join('  →  ');
    this.ui.puzzleHint.textContent = `Digite na ordem: ${formatted}`;
  }

  _updatePuzzle(dt) {
    const p = this.activePuzzle;
    p.timeLeft -= dt;
    this.ui.puzzleTimerBar.style.width = `${Math.max(0, (p.timeLeft / p.maxTime) * 100)}%`;

    if (p.type === 'timing') {
      p.pos += p.dir * p.speed * dt;
      if (p.pos >= 1) {
        p.pos = 1;
        p.dir = -1;
      } else if (p.pos <= 0) {
        p.pos = 0;
        p.dir = 1;
      }
      this.ui.timingNeedle.style.left = `${p.pos * 100}%`;
    }

    if (p.timeLeft <= 0) {
      this._failCurrentPuzzle('Tempo esgotado! Null foi notificado!');
    }
  }

  _submitTiming() {
    const p = this.activePuzzle;
    if (!p || p.type !== 'timing') return;
    if (p.pos >= p.zoneStart && p.pos <= p.zoneEnd) {
      this._succeedCurrentPuzzle();
    } else {
      this._failCurrentPuzzle('Errou o ponto! Null foi notificado!');
    }
  }

  _submitNumber(num) {
    const p = this.activePuzzle;
    if (!p) return;
    if (p.type === 'sequence') {
      if (num === p.seq[p.step]) {
        p.step += 1;
        this.audio.playKeyClick();
        if (p.step >= p.seq.length) {
          this._succeedCurrentPuzzle();
        } else {
          this._renderSequenceHint();
        }
      } else {
        this._failCurrentPuzzle('Sequência errada! Null foi notificado!');
      }
    } else if (p.type === 'math') {
      if (num === p.correctIdx) {
        this._succeedCurrentPuzzle();
      } else {
        this._failCurrentPuzzle('Código incorreto! Null foi notificado!');
      }
    }
  }

  _succeedCurrentPuzzle() {
    if (!this.activeComputer) return;
    this.activeComputer.progress = Math.min(
      this.activeComputer.duration,
      this.activeComputer.progress + 1.5
    );
    this.activePuzzle = null;
    this.nextPuzzleIn = 6.2 + Math.random() * 2.5;
    this.ui.puzzleBox.classList.add('hidden');
    this.ui.statusMsg.textContent = 'Puzzle resolvido! (+1.5s de progresso)';
    this.ui.statusMsg.className = 'hack-status ok';
    this.audio.playPuzzleSuccess();
  }

  _failCurrentPuzzle(reason) {
    const pc = this.activeComputer;
    this.activePuzzle = null;
    this.nextPuzzleIn = 6.0 + Math.random() * 2.5;
    this.ui.puzzleBox.classList.add('hidden');
    if (pc) {
      this._failPuzzleOnComputer(pc, reason);
    }
  }

  _failPuzzleOnComputer(pc, reason) {
    pc.progress = Math.max(0, pc.progress - 3.0);
    pc.lockedUntil = performance.now() / 1000 + 1.5;
    pc.alertTimer = 5.0;
    this.ui.statusMsg.textContent = reason;
    this.ui.statusMsg.className = 'hack-status err';
    this.audio.playPuzzleFail();
    this.callbacks.onFail?.(pc);
  }

  _renderProgress() {
    const pc = this.activeComputer;
    if (!pc) return;
    const pct = Math.min(100, (pc.progress / pc.duration) * 100);
    this.ui.progressBar.style.width = `${pct.toFixed(1)}%`;
    this.ui.progressText.textContent = `${pc.progress.toFixed(1)}s / ${pc.duration}s (${Math.floor(pct)}%)`;
  }
}
