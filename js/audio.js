// Motor de áudio procedural (Web Audio API) — música dinâmica de proximidade e efeitos sonoros

export class SoundEngine {
  constructor() {
    this.ctx = null;
    this.masterGain = null;
    this.muted = false;
    this.customSounds = {};
    this._customLoaded = false;

    this.terrorLevel = 0; // 0..1 baseado na distância até Null
    this.isMonsterMode = false;

    this._nextBeatTime = 0;
    this._beatStep = 0;
    this._ambientStarted = false;
    this._chaseOsc1 = null;
    this._chaseOsc2 = null;
    this._chaseFilter = null;
    this._chaseGain = null;
    this._windGain = null;
  }

  init() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') {
        this.ctx.resume();
      }
      return;
    }
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    this.ctx = new AudioCtx();
    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.value = 0.65;
    this.masterGain.connect(this.ctx.destination);

    this._startAmbientAndChaseLayer();
    this._nextBeatTime = this.ctx.currentTime + 0.1;
    this._loadCustomSounds();
  }

  async _loadCustomSounds(){
    if (this._customLoaded) return;
    this._customLoaded = true;
    try {
      const res = await fetch('./sounds/manifest.json', { cache: 'no-store' });
      if (!res.ok) return;
      const manifest = await res.json();
      for (const [key, file] of Object.entries(manifest || {})) {
        if (!file || typeof file !== 'string') continue;
        try {
          const a = new Audio('./sounds/' + file);
          a.preload = 'auto';
          a.volume = 0.8;
          this.customSounds[key] = a;
        } catch {}
      }
    } catch {}
  }

  _playCustom(name, volume = 0.8){
    const base = this.customSounds?.[name];
    if (!base || this.muted) return false;
    try {
      const a = base.cloneNode();
      a.volume = volume;
      a.play().catch(()=>{});
      return true;
    } catch { return false; }
  }

  playDash(){
    if (this._playCustom('dash', 0.9)) return;
    this._tone(180, 0.18, 'sawtooth', 0.12);
    this._tone(90, 0.25, 'square', 0.08);
  }
  playError(){
    if (this._playCustom('computerError', 0.8)) return;
    this._tone(120, 0.12, 'square', 0.08);
    this._tone(80, 0.16, 'square', 0.06);
  }
  playStun(){
    if (this._playCustom('stun', 0.9)) return;
    this._tone(220, 0.08, 'triangle', 0.06);
  }
  playWin(){ if (this._playCustom('win',0.9)) return; this._tone(660,0.12,'sine',0.08); }
  playLose(){ if (this._playCustom('lose',0.9)) return; this._tone(110,0.25,'sawtooth',0.08); }
  playCorrupted(){ if (this._playCustom('corrupted',0.9)) return; }
  playEyeOpen(){ if (this._playCustom('eyeOpen',0.9)) return; this.playAlertPing(); }
  playComputerLoop(){
    const base = this.customSounds?.['computerLoop'];
    if (!base || this.muted) return false;
    try {
      this.stopComputerLoop();
      const a = base.cloneNode();
      a.loop = true;
      a.volume = 0.45;
      a.play().catch(()=>{});
      this._computerLoopAudio = a;
      return true;
    } catch { return false; }
  }
  stopComputerLoop(){
    try {
      if (this._computerLoopAudio) {
        this._computerLoopAudio.pause();
        this._computerLoopAudio.currentTime = 0;
        this._computerLoopAudio = null;
      }
    } catch {}
  }

  setMuted(muted) {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.65, this.ctx.currentTime, 0.05);
    }
  }

  _startAmbientAndChaseLayer() {
    if (this._ambientStarted || !this.ctx) return;
    this._ambientStarted = true;

    // Vento sombrio da cidade abandonada (ruído filtrado contínuo)
    const bufferSize = this.ctx.sampleRate * 2;
    const noiseBuffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
    const data = noiseBuffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    const wind = this.ctx.createBufferSource();
    wind.buffer = noiseBuffer;
    wind.loop = true;

    const windFilter = this.ctx.createBiquadFilter();
    windFilter.type = 'bandpass';
    windFilter.frequency.value = 220;
    windFilter.Q.value = 1.4;

    this._windGain = this.ctx.createGain();
    this._windGain.gain.value = 0.045;

    wind.connect(windFilter);
    windFilter.connect(this._windGain);
    this._windGain.connect(this.masterGain);
    wind.start();

    // Camada contínua de tensão/perseguição (dissonância em trítono)
    this._chaseOsc1 = this.ctx.createOscillator();
    this._chaseOsc2 = this.ctx.createOscillator();
    this._chaseOsc1.type = 'sawtooth';
    this._chaseOsc2.type = 'triangle';
    this._chaseOsc1.frequency.value = 55; // A1
    this._chaseOsc2.frequency.value = 77.78; // D#2 (trítono)

    this._chaseFilter = this.ctx.createBiquadFilter();
    this._chaseFilter.type = 'lowpass';
    this._chaseFilter.frequency.value = 180;
    this._chaseFilter.Q.value = 4.5;

    this._chaseGain = this.ctx.createGain();
    this._chaseGain.gain.value = 0.0001;

    this._chaseOsc1.connect(this._chaseFilter);
    this._chaseOsc2.connect(this._chaseFilter);
    this._chaseFilter.connect(this._chaseGain);
    this._chaseGain.connect(this.masterGain);

    this._chaseOsc1.start();
    this._chaseOsc2.start();
  }

  update(terrorLevel, isMonsterMode, isGameActive) {
    this.terrorLevel = Math.max(0, Math.min(1, terrorLevel));
    this.isMonsterMode = isMonsterMode;
    if (!this.ctx || !this._ambientStarted) return;

    const now = this.ctx.currentTime;
    if (!isGameActive) {
      this._chaseGain.gain.setTargetAtTime(0.0001, now, 0.15);
      return;
    }

    // Intensidade musical quando Null está próximo
    const musicIntensity = isMonsterMode
      ? Math.max(0, this.terrorLevel - 0.45) * 0.45
      : this.terrorLevel;

    const chaseVol = musicIntensity > 0.25 ? Math.pow((musicIntensity - 0.25) / 0.75, 1.4) * 0.22 : 0.0001;
    const cutoff = 160 + musicIntensity * 1100;
    this._chaseGain.gain.setTargetAtTime(chaseVol, now, 0.08);
    this._chaseFilter.frequency.setTargetAtTime(cutoff, now, 0.08);

    // Batida rítmica de terror / coração acelerando com a proximidade
    if (musicIntensity > 0.06 && now >= this._nextBeatTime) {
      const bpm = 56 + musicIntensity * 102; // 56..158 BPM
      const interval = 60 / bpm;

      this._triggerHeartbeatAndSynth(musicIntensity, now);
      this._beatStep = (this._beatStep + 1) % 4;
      this._nextBeatTime = now + interval * 0.5;
    } else if (musicIntensity <= 0.06) {
      this._nextBeatTime = now + 0.1;
    }
  }

  _triggerHeartbeatAndSynth(intensity, now) {
    const isStrongBeat = this._beatStep % 2 === 0;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';

    const startFreq = isStrongBeat ? 68 : 54;
    osc.frequency.setValueAtTime(startFreq, now);
    osc.frequency.exponentialRampToValueAtTime(28, now + 0.14);

    const vol = (isStrongBeat ? 0.34 : 0.2) * Math.min(1, intensity * 1.2);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(vol, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.2);

    // Acorde/pulso de perseguição em alta proximidade
    if (intensity > 0.45 && this._beatStep === 0) {
      const sting = this.ctx.createOscillator();
      const stingGain = this.ctx.createGain();
      sting.type = 'sawtooth';
      const notes = [110, 116.54, 155.56, 103.83];
      const f = notes[Math.floor(Math.random() * notes.length)];
      sting.frequency.setValueAtTime(f, now);

      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 600 + intensity * 1200;

      stingGain.gain.setValueAtTime(0.001, now);
      stingGain.gain.linearRampToValueAtTime(0.09 * intensity, now + 0.03);
      stingGain.gain.exponentialRampToValueAtTime(0.001, now + 0.32);

      sting.connect(filter);
      filter.connect(stingGain);
      stingGain.connect(this.masterGain);
      sting.start(now);
      sting.stop(now + 0.34);
    }
  }

  _tone(freq, endFreq, duration, type = 'sine', volume = 0.2, delay = 0) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    if (endFreq && endFreq !== freq) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), t + duration);
    }
    gain.gain.setValueAtTime(0.001, t);
    gain.gain.linearRampToValueAtTime(volume, t + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.001, t + duration);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(t);
    osc.stop(t + duration + 0.02);
  }

  playFootstep(isMonster, isSprinting, isCrouching) {
    if (!this.ctx) return;
    if (isMonster) {
      // som customizado de passo só para o Null
      const base = this.customSounds?.['footstep'];
      if (base && !this.muted) {
        try {
          if (this._footstepAudio && !this._footstepAudio.paused) {
            // já está tocando; só ajusta volume
            this._footstepAudio.volume = isSprinting ? 0.75 : 0.55;
            return;
          }
          const a = base.cloneNode();
          a.loop = true;
          a.volume = isSprinting ? 0.75 : 0.55;
          a.play().catch(()=>{});
          this._footstepAudio = a;
          return;
        } catch {}
      }
      const vol = isSprinting ? 0.24 : 0.14;
      this._tone(isSprinting ? 85 : 70, 26, 0.12, 'triangle', vol);
    } else {
      const vol = isCrouching ? 0.045 : 0.11;
      this._tone(isCrouching ? 140 : 190, 65, 0.07, 'sine', vol);
    }
  }

  stopFootstep(){
    try {
      if (this._footstepAudio) {
        this._footstepAudio.pause();
        this._footstepAudio.currentTime = 0;
        this._footstepAudio = null;
      }
    } catch {}
  }

  playJump(isMonster) {
    if (this._playCustom('jump', 0.6)) return;
    this._tone(isMonster ? 95 : 150, isMonster ? 140 : 240, 0.12, 'triangle', 0.14);
  }

  playSwing() {
    this._tone(260, 75, 0.16, 'sawtooth', 0.18);
  }

  playHit() {
    if (this._playCustom('hit', 0.8)) return;
    this._tone(160, 34, 0.24, 'sawtooth', 0.36);
    this._tone(90, 28, 0.28, 'square', 0.24);
  }

  playGrab() {
    if (this._playCustom('grab', 0.8)) return;
    this._tone(120, 240, 0.22, 'sawtooth', 0.22);
    this._tone(180, 90, 0.25, 'triangle', 0.18, 0.05);
  }

  playCapsuleSeal() {
    if (this._playCustom('capsule', 0.8)) return;
    this._tone(320, 140, 0.35, 'sine', 0.24);
    this._tone(640, 480, 0.3, 'triangle', 0.16, 0.08);
  }

  playKeyClick() {
    this._tone(880 + Math.random() * 240, 660, 0.04, 'square', 0.05);
  }

  playPuzzleAppear() {
    this._tone(520, 780, 0.12, 'sine', 0.16);
    this._tone(780, 1040, 0.14, 'sine', 0.14, 0.08);
  }

  playPuzzleSuccess() {
    this._tone(523.25, 659.25, 0.12, 'triangle', 0.18);
    this._tone(659.25, 1046.5, 0.18, 'triangle', 0.18, 0.09);
  }

  playPuzzleFail() {
    if (this._playCustom('computerError', 0.8)) return;
    // Alarme forte que notifica Null
    this._tone(420, 180, 0.28, 'sawtooth', 0.35);
    this._tone(310, 140, 0.32, 'square', 0.3, 0.14);
    this._tone(520, 190, 0.3, 'sawtooth', 0.25, 0.28);
  }

  playComputerComplete() {
    if (this._playCustom('computerSuccess', 0.8)) return;
    this._tone(440, 554.37, 0.18, 'triangle', 0.2);
    this._tone(554.37, 659.25, 0.2, 'triangle', 0.2, 0.12);
    this._tone(659.25, 880, 0.35, 'sine', 0.25, 0.24);
  }

  playDoorOpen() {
    if (this._playCustom('door', 0.8)) return;
    this._tone(110, 45, 0.9, 'sawtooth', 0.28);
    this._tone(587.33, 880, 0.35, 'triangle', 0.22, 0.15);
    this._tone(880, 1174.66, 0.5, 'sine', 0.22, 0.38);
  }

  playAlertPing() {
    if (this._playCustom('alert', 0.8)) return;
    this._tone(920, 620, 0.18, 'sine', 0.22);
    this._tone(920, 620, 0.22, 'sine', 0.18, 0.18);
  }
}
