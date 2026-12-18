import * as THREE from '../vendor/three.module.js';
import { SoundEngine } from './audio.js';
import {
  MONSTER_PROFILE,
  SURVIVOR_PROFILE,
  hasHeadroom,
  moveEntity,
  resolveWallOverlap,
} from './physics.js';
import { AbandonedCityMap } from './map.js';
import {
  createNullMesh,
  createSurvivorMesh,
  updateNullVisuals,
  updateSurvivorVisuals,
} from './entities.js';
import { HackingController } from './puzzles.js';
import { NullAI, SurvivorBotAI } from './ai.js';

window.addEventListener('error', (e) => {
  const msg = 'Erro JS: ' + (e.message||e.error) + '\n' + (e.filename||'') + ':' + (e.lineno||'') + ':' + (e.colno||'');
  if (window.__lastErrMsg === msg) return;
  window.__lastErrMsg = msg;
  const d = document.createElement('div');
  d.style.cssText='position:fixed;left:10px;top:10px;z-index:99999;max-width:90vw;padding:10px 12px;background:#300;color:#fff;font:12px monospace;white-space:pre-wrap;border:1px solid #f66;border-radius:8px';
  d.textContent = msg;
  document.body.appendChild(d);
});
window.addEventListener('unhandledrejection', (e) => {
  const msg = String((e.reason && (e.reason.message || e.reason)) || e.reason || '');
  if (msg.toLowerCase().includes('pointer lock')) return;
  const d = document.createElement('div');
  d.style.cssText='position:fixed;left:10px;top:60px;z-index:99999;max-width:90vw;padding:10px 12px;background:#320;color:#fff;font:12px monospace;white-space:pre-wrap;border:1px solid #f96;border-radius:8px';
  d.textContent = 'Promise rejeitada: ' + (e.reason && (e.reason.stack||e.reason.message||e.reason) || e.reason);
  document.body.appendChild(d);
});


// ReferÃªncias DOM
const canvas = document.getElementById('game-canvas');
const menuOverlay = document.getElementById('menu-overlay');
const endOverlay = document.getElementById('end-overlay');
const hud = document.getElementById('hud');
const terrorVignette = document.getElementById('terror-vignette');
const worldMarkersEl = document.getElementById('world-markers');
const roleBadge = document.getElementById('role-badge');
const pcCounterEl = document.getElementById('pc-counter');
const door1StatusEl = document.getElementById('door1-status');
const door2StatusEl = document.getElementById('door2-status');
const pcDotsEl = document.getElementById('pc-dots');
const entityStateLabel = document.getElementById('entity-state-label');
const controlsMini = document.getElementById('controls-mini');
const alertBanner = document.getElementById('alert-banner');
const interactPrompt = document.getElementById('interact-prompt');
const pointerHint = document.getElementById('pointer-hint');
const capsuleHud = document.getElementById('capsule-hud');
const capsuleHudTitle = document.getElementById('capsule-hud-title');
const capsuleHudBar = document.getElementById('capsule-hud-bar');
const capsuleHudHint = document.getElementById('capsule-hud-hint');
const survivorsHud = document.getElementById('survivors-hud');
const survivorsHudList = document.getElementById('survivors-hud-list');

const endTitle = document.getElementById('end-title');
const endDesc = document.getElementById('end-desc');
const endBadge = document.getElementById('end-badge');

const audio = new SoundEngine();

const muteCb = document.getElementById('mute-checkbox');
if (muteCb) muteCb.addEventListener('change', (e) => {
  audio.setMuted(e.target.checked);
});

// Renderer & Cena Three.js
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(74, window.innerWidth / window.innerHeight, 0.1, 180);
camera.rotation.order = 'YXZ';
scene.add(camera);

// Viewmodel das garras de Null em 1Âª pessoa
const clawGroup = new THREE.Group();
const clawBodyMat = new THREE.MeshStandardMaterial({ color: 0x0b0b12, roughness: 0.4 });
const clawTipMat = new THREE.MeshBasicMaterial({ color: 0xff1e2d });
function makeViewClaw(side) {
  const g = new THREE.Group();
  const arm = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.11, 0.52), clawBodyMat);
  const tip = new THREE.Mesh(new THREE.ConeGeometry(0.055, 0.22, 5), clawTipMat);
  tip.rotation.x = -Math.PI * 0.5;
  tip.position.z = -0.34;
  g.add(arm, tip);
  g.position.set(side * 0.42, -0.34, -0.58);
  g.rotation.set(0.18, side * -0.15, side * -0.2);
  return g;
}
const leftViewClaw = makeViewClaw(-1);
const rightViewClaw = makeViewClaw(1);
clawGroup.add(leftViewClaw, rightViewClaw);
clawGroup.visible = false;
camera.add(clawGroup);

// Lanterna em 1Âª pessoa para o Sobrevivente
const fpFlashlight = new THREE.SpotLight(0xe0f2fe, 2.2, 26, Math.PI / 4.5, 0.5, 1.3);
fpFlashlight.position.set(0.18, -0.12, -0.1);
const fpTarget = new THREE.Object3D();
fpTarget.position.set(0, -0.1, -10);
camera.add(fpFlashlight, fpTarget);
fpFlashlight.target = fpTarget;
fpFlashlight.visible = false;

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// Estado global da partida
let game = null;
const keys = new Set();
let mouseLeftDown = false;
let mouseRightDown = false;

function showBanner(text, isInfo = false, duration = 4.0) {
  if (!game) return;
  alertBanner.textContent = text;
  alertBanner.className = isInfo ? 'info' : '';
  alertBanner.classList.remove('hidden');
  game.bannerTimer = duration;
}

function makeSurvivorState(spawn, name, isPlayer=false) {
  return {
    id: name.toLowerCase().replace(/[^a-z0-9]+/g,'_'),
    name,
    isPlayer,
    x: spawn.x,
    y: 0,
    z: spawn.z,
    vx: 0,
    vy: 0,
    vz: 0,
    yaw: spawn.yaw + Math.PI,
    radius: SURVIVOR_PROFILE.radius,
    height: SURVIVOR_PROFILE.standHeight,
    eyeHeight: SURVIVOR_PROFILE.standEye,
    grounded: true,
    crouching: false,
    crouchToggle: false,
    hitsTaken: 0,
    downed: false,
    captured: false,
    trappedCapsule: null,
    timesCaptured: 0,
    struggleProgress: 0,
    invulnTimer: 0,
    speedBoostTimer: 0,
    escaped: false,
    inLocker: null,
    hpTimeMax: 30,
    hpTime: 30,
    eliminated: false,
    rescuedFlash: 0,
    downedTimer: 0,
    safe: false,
  };
}

function createMatch(role) {
  // Limpa cena anterior mantendo cÃ¢mera
  while (scene.children.length > 0) {
    scene.remove(scene.children[0]);
  }
  scene.add(camera);

  const map = new AbandonedCityMap(scene);
  const nullMesh = createNullMesh(scene);
  const survivorMesh = createSurvivorMesh(scene);

  const spS = map.spawnPoints.survivor;
  const spM = map.spawnPoints.monster;

  const survivor = makeSurvivorState(spS, role === 'infinite' ? 'Voce' : 'Sobrevivente', true);
  const survivors = [survivor];
  const survivorBots = [];
  const survivorMeshes = [survivorMesh];

  if (role === 'infinite') {
    const extraSpawns = [
      { x: spS.x + 4, z: spS.z + 4, yaw: spS.yaw },
      { x: spS.x - 4, z: spS.z + 4, yaw: spS.yaw },
      { x: spS.x + 4, z: spS.z - 4, yaw: spS.yaw },
    ].map((s) => ({ ...s, x: Math.max(-92, Math.min(92, s.x)), z: Math.max(-92, Math.min(92, s.z)) }));
    const names = ['Bot Azul', 'Bot Verde', 'Bot Rosa'];
    for (let i = 0; i < 3; i++) {
      const sv = makeSurvivorState(extraSpawns[i], names[i], false);
      survivors.push(sv);
      const mesh = createSurvivorMesh(scene);
      survivorMeshes.push(mesh);
      survivorBots.push({ survivor: sv, ai: new SurvivorBotAI(map), mesh });
    }
  }

  const monster = {
    x: spM.x,
    y: 0,
    z: spM.z,
    vx: 0,
    vy: 0,
    vz: 0,
    yaw: spM.yaw + Math.PI,
    radius: MONSTER_PROFILE.radius,
    height: MONSTER_PROFILE.standHeight,
    eyeHeight: MONSTER_PROFILE.standEye,
    grounded: true,
    sprinting: false,
    carrying: false,
    attackCooldown: 0,
    attackAnim: 0,
    blockedJumpMsgTimer: 0,
    corruptedTimer: 0,
    corruptedCooldown: 0,
    selectedPower: 'red',
    powerCooldown: 0,
    powerCooldownMax: 25,
    dashTimer: 0,
    dashStunTimer: 0,
    trapCooldown: 0,
    overloadCooldown: 0,
    visionCorruptCooldown: 0,
    eyeRevealTimer: 0,
  };

  const hackUI = {
    overlay: document.getElementById('hack-overlay'),
    pcTitle: document.getElementById('hack-pc-title'),
    progressBar: document.getElementById('hack-progress-bar'),
    progressText: document.getElementById('hack-progress-text'),
    statusMsg: document.getElementById('hack-status-msg'),
    cancelBtn: document.getElementById('hack-cancel-btn'),
    puzzleBox: document.getElementById('puzzle-box'),
    puzzleTitle: document.getElementById('puzzle-title'),
    puzzleHint: document.getElementById('puzzle-hint'),
    puzzleTimerBar: document.getElementById('puzzle-timer-bar'),
    timingWrap: document.getElementById('puzzle-timing-wrap'),
    timingZone: document.getElementById('puzzle-timing-zone'),
    timingNeedle: document.getElementById('puzzle-timing-needle'),
    timingBtn: document.getElementById('puzzle-timing-btn'),
    choicesWrap: document.getElementById('puzzle-choices-wrap'),
    choiceBtns: Array.from(document.querySelectorAll('.puzzle-choice-btn')),
  };

  const state = {
    role, // 'survivor' | 'monster' | 'infinite' | 'pvp-survivor' | 'pvp-monster'
    active: true,
    ended: false,
    time: 0,
    thirdPerson: false,
    cameraYaw: (role === 'monster' || role === 'pvp-monster') ? spM.yaw : spS.yaw,
    cameraPitch: -0.05,
    map,
    survivor,
    survivors,
    survivorBots,
    survivorMeshes,
    monster,
    nullMesh,
    survivorMesh,
    nullAI: new NullAI(map),
    survivorAI: new SurvivorBotAI(map),
    completedCount: 0,
    fourHintShown: false,
    footstepTimer: 0,
    bannerTimer: 0,
    alerts: [], // { x, y, z, label, timer }
    hacking: null,
    visionTimer: 0,
    visionCooldown: 0,
    preRoundTimer: (role === 'monster' || role === 'survivor' || role === 'infinite' || role === 'pvp-monster' || role === 'pvp-survivor') ? 10 : 0,
    preRoundActive: true,
    traps: [],
    overloadTimer: 0,
    globalEyeTimer: 0,
    globalEyeWarnTimer: 0,
  };

  state.hacking = new HackingController(hackUI, audio, {
    onComplete: (pc) => {
      audio.stopComputerLoop();
      onComputerCompleted(state, pc);
      if (state.role === 'survivor' || state.role === 'infinite') {
        requestLockSafe();
      }
    },
    onFail: (pc) => {
      audio.stopComputerLoop();
      triggerComputerAlert(state, pc);
    },
    onCancel: () => {
      audio.stopComputerLoop();
      if ((state.role === 'survivor' || state.role === 'infinite') && state.active) {
        requestLockSafe();
      }
    },
  });

  game = state;
  setupPowerOverlay(state);

  // Configurar HUD
  menuOverlay.classList.add('hidden');
  endOverlay.classList.add('hidden');
  hud.classList.remove('hidden');
  capsuleHud.classList.add('hidden');
  alertBanner.classList.add('hidden');
  hackUI.overlay.classList.add('hidden');

  if (role === 'survivor' || role === 'infinite' || role === 'pvp-survivor') {
    roleBadge.textContent = role === 'pvp-survivor' ? 'PVP - SOBREVIVENTE (online)' : (role === 'infinite' ? 'MODO INFINITO (Voce + 3 Bots vs Null Bot)' : 'SOBREVIVENTE (vs IA Null)');
    roleBadge.className = 'hud-title';
    controlsMini.innerHTML =
      '<b>WASD</b> Mover | <b>Espaco</b> Pular | <b>C</b> Agachar | <b>E</b> Interagir/Salvar | <b>Z</b> Vidente | <b>F</b> Tela Cheia';
  } else {
    roleBadge.textContent = role === 'pvp-monster' ? 'PVP - NULL (online)' : 'MONSTRO: NULL (vs Bot)';
    roleBadge.className = 'hud-title monster';
    controlsMini.innerHTML =
      '<b>WASD</b> Mover | <b>Shift</b> Correr | <b>Espaco</b> Pular | <b>M1</b> Bater | <b>M2</b> Capturar/Levar | <b>Z</b> Corrupted (atravessa parede) | <b>F</b> Tela Cheia';
  }
  survivorsHud.classList.toggle('hidden', role !== 'infinite');

  updateDotsHUD(state);
  updateNullVisuals(nullMesh, monster, 0);
  updateSurvivorVisuals(survivorMesh, survivor, 0);
  updateCamera(state, 0);
  requestLockSafe();
}

function requestLockSafe() {
  if (document.pointerLockElement !== canvas) {
    try {
      const p = canvas.requestPointerLock?.();
      if (p && typeof p.catch === 'function') p.catch(() => {});
    } catch (_) {}
  }
}

async function enterFullscreenAndLockKeys() {
  try {
    if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
      await document.documentElement.requestFullscreen();
    }
    if (navigator.keyboard && navigator.keyboard.lock) {
      await navigator.keyboard.lock(['ControlLeft', 'ControlRight', 'KeyW', 'KeyA', 'KeyS', 'KeyD']);
    }
  } catch (_) {
    // Alguns navegadores exigem clique direto ou nÃ£o suportam Keyboard Lock
  }
}

window.addEventListener('beforeunload', (e) => {
  if (game && game.active) {
    e.preventDefault();
    e.returnValue = '';
  }
});

function triggerComputerAlert(state, pc) {
  state.nullAI.notifyAt(pc.x, pc.z);
  state.alerts.push({
    x: pc.x,
    y: 2.5,
    z: pc.z,
    label: `ALERTA! Erro no ${pc.name}`,
    timer: 6.5,
  });
  audio.playAlertPing();
  if (state.role === 'monster' || state.role === 'pvp-monster') {
    showBanner(`ALERTA! O Sobrevivente errou um puzzle no ${pc.name}!`, false, 5.0);
  } else {
    showBanner('ERRO NO PUZZLE! Null recebeu sua localizacao!', false, 4.0);
  }
  // no pvp, sobrevivente avisa o null
  if (state.role === 'pvp-survivor') {
    window.EFTN_NET?.send({ type:'event', event:{ kind:'pc-failed', pcId: pc.id, pcName: pc.name, x: pc.x, z: pc.z } });
  }
}

function onComputerCompleted(state, pc) {
  state.completedCount = state.map.computers.filter((c) => c.completed).length;
  state.nullAI.notifyAt(pc.x, pc.z);

  if (state.completedCount === 4 && !state.fourHintShown) {
    state.fourHintShown = true;
    showBanner(
      state.role === 'survivor'
        ? '4 computadores concluÃ­dos! Falta 1 para abrir a Porta 1!'
        : 'Bot completou 4 computadores! Falta 1 para abrir a Porta 1!',
      true,
      4.5
    );
  }

  // No 5Âº computador abre a Porta 1; no 6Âº computador abre a Porta 2
  for (const door of state.map.doors) {
    if (!door.isOpen && state.completedCount >= door.unlockAt) {
      state.map.openDoor(door);
      audio.playDoorOpen();
      showBanner(
        `${door.name.toUpperCase()} ABERTA! (${state.completedCount} PCs concluÃ­dos)`,
        true,
        6.0
      );
    }
  }
}

function performMonsterAttack(state, targetSurvivor = null) {
  const { monster } = state;
  const survivor = targetSurvivor || state.nullTarget || state.survivor;
  if (!survivor || survivor.eliminated) return;
  if (monster.attackCooldown > 0 || monster.carrying || survivor.captured || survivor.trappedCapsule) {
    return;
  }
  monster.attackCooldown = 1.15;
  monster.attackAnim = 1.0;
  audio.playSwing();

  const dist = Math.hypot(survivor.x - monster.x, survivor.z - monster.z);
  const dx = survivor.x - monster.x;
  const dz = survivor.z - monster.z;
  const forwardX = Math.sin(monster.yaw);
  const forwardZ = Math.cos(monster.yaw);
  const dot = dist > 0.01 ? (dx / dist) * forwardX + (dz / dist) * forwardZ : 1;

  if (dist <= 2.65 && dot > 0.25 && !survivor.downed && survivor.invulnTimer <= 0) {
    audio.playHit();
    survivor.hitsTaken += 1;
    survivor.invulnTimer = 1.15;
    if (survivor.isPlayer && state.hacking && state.hacking.isHacking) {
      state.hacking.stop(true);
    }
    if (survivor.hitsTaken >= 2) {
      survivor.downed = true;
      survivor.downedTimer = 15.0;
      survivor.crouching = false;
      survivor.crouchToggle = false;
      showBanner(survivor.isPlayer ? 'Voce foi derrubado por Null! Se nao for capturado em 15s, levanta.' : `${survivor.name} foi derrubado!`, false, 3.5);
    } else {
      if (survivor.isPlayer && state.survivorAI && state.survivorAI.onHit) state.survivorAI.onHit();
      showBanner(survivor.isPlayer ? 'Null acertou voce! Mais 1 golpe e voce cai!' : `Null acertou ${survivor.name}! (1/2)`, false, 2.5);
    }
  }
  if (state.role === 'pvp-monster') {
    window.EFTN_NET?.send({ type:'event', event:{ kind:'monster-hit', hitsTaken: survivor.hitsTaken, downed: survivor.downed, downedTimer: survivor.downedTimer } });
  }
}

function tryMonsterGrab(state, targetSurvivor = null) {
  const { monster } = state;
  const survivor = targetSurvivor || state.nullTarget || state.survivor;
  if (!survivor || survivor.eliminated) return;
  if (monster.carrying || !survivor.downed || survivor.captured || survivor.trappedCapsule) return;
  const dist = Math.hypot(survivor.x - monster.x, survivor.z - monster.z);
  if (dist <= 3.0) {
    monster.carrying = true;
    monster.carriedSurvivor = survivor;
    survivor.captured = true;
    audio.playGrab();
    showBanner(survivor.isPlayer ? 'Null capturou voce! Indo para a Capsula...' : `Null capturou ${survivor.name}!`, false, 3.0);
    if (state.role === 'pvp-monster') {
      window.EFTN_NET?.send({ type:'event', event:{ kind:'monster-grab', x: survivor.x, y: survivor.y, z: survivor.z } });
    }
  }
}

function releaseMonsterCarry(state) {
  const { monster } = state;
  if (!monster.carrying) return;
  const survivor = monster.carriedSurvivor || state.survivor;

  // Se soltar perto de uma capsula, coloca dentro da capsula
  for (const cap of state.map.capsules) {
    if (!cap.occupied && Math.hypot(cap.x - monster.x, cap.z - monster.z) <= 3.3) {
      depositSurvivorInCapsule(state, cap, survivor);
      return;
    }
  }

  // Caso contrario, solta no chao (ainda caido)
  monster.carrying = false;
  monster.carriedSurvivor = null;
  survivor.captured = false;
  survivor.y = 0;
  if (state.role === 'pvp-monster') {
    window.EFTN_NET?.send({ type:'event', event:{ kind:'monster-drop' } });
  }
}

function depositSurvivorInCapsule(state, cap, targetSurvivor = null) {
  const { monster } = state;
  const survivor = targetSurvivor || monster.carriedSurvivor || state.survivor;
  if (!cap || cap.occupied) {
    // capsula ocupada: solta no chao para nao bugar
    if (monster.carrying) {
      monster.carrying = false;
      monster.carriedSurvivor = null;
      if (survivor) { survivor.captured = false; survivor.y = 0; }
    }
    return;
  }
  monster.carrying = false;
  monster.carriedSurvivor = null;
  survivor.captured = false;
  survivor.downed = false;
  survivor.trappedCapsule = cap;
  survivor.timesCaptured += 1;
  survivor.struggleProgress = 0;
  survivor.x = cap.x;
  survivor.y = 0.25;
  survivor.z = cap.z;

  cap.occupied = true;
  cap.occupant = survivor;
  cap.freezeProgress = 0; // seconds elapsed in this trap
  cap.freezePaused = false;
  cap.light.color.setHex(0xff2233);
  cap.beaconMat.color.setHex(0xff2233);
  survivor.capsuleId = cap.id;
  survivor.hpTime = Math.max(0, 30 - (cap.freezeProgress || 0));
  audio.playCapsuleSeal();
  state.nullAI.onDepositSurvivor(cap);
  if (state.role === 'pvp-monster') {
    window.EFTN_NET?.send({ type:'event', event:{ kind:'monster-deposit', capsuleId: cap.id, x: cap.x, z: cap.z, hpTime: survivor.hpTime } });
  }

  if (survivor.isPlayer) {
    capsuleHud.classList.remove('hidden');
    capsuleHudTitle.textContent = state.role === 'infinite' ? 'PRESO NA CAPSULA (PRECISA DE RESGATE)' : 'PRESO NA CAPSULA';
    capsuleHudHint.textContent = state.role === 'infinite'
      ? 'Aguarde um bot/aliado te salvar com [E]. Se o Null ficar perto, o tempo congela.'
      : 'Outro sobrevivente precisa te salvar com [E].';
  }

  if (state.role === 'infinite') {
    showBanner(`${survivor.name} foi preso na capsula! Tempo restante: ${survivor.hpTime.toFixed(0)}s`, false, 3.5);
  }
}

function rescueFromCapsule(state, rescuer, cap) {
  if (!cap || !cap.occupied || !cap.occupant) return false;
  const victim = cap.occupant;
  if (victim === rescuer) return false;
  if (victim.eliminated) return false;
  // salvar
  cap.occupied = false;
  cap.occupant = null;
  cap.freezeProgress = 0;
  cap.freezePaused = false;
  cap.light.color.setHex(0x22d3ee);
  cap.beaconMat.color.setHex(0x22d3ee);

  victim.trappedCapsule = null;
  victim.captured = false;
  victim.downed = false;
  victim.hitsTaken = 0;
  victim.invulnTimer = 4.0;
  victim.speedBoostTimer = 2.0;
  victim.y = 0;
  victim.x = cap.x + (cap.x >= 0 ? -2.2 : 2.2);
  victim.z = cap.z + (cap.z >= 0 ? -2.2 : 2.2);

  if (victim.isPlayer) {
    capsuleHud.classList.add('hidden');
    showBanner('Voce foi salvo! Sua vida (tempo) nao resetou.', true, 3.0);
  } else {
    showBanner(`${victim.name} foi salvo por ${rescuer.name || 'um aliado'}!`, true, 2.5);
  }
  return true;
}
function endMatch(state, playerWon, title, desc) {
  state.active = false;
  state.ended = true;
  if (state.hacking.isHacking) {
    state.hacking.stop(false);
  }
  document.exitPointerLock?.();
  audio.update(0, false, false);

  hud.classList.add('hidden');
  capsuleHud.classList.add('hidden');
  terrorVignette.style.opacity = '0';
  endOverlay.classList.remove('hidden');

  endBadge.textContent = playerWon ? 'VITÃ“RIA' : 'DERROTA';
  endBadge.style.color = playerWon ? '#4ade80' : '#fca5a5';
  endTitle.textContent = title;
  endTitle.style.color = playerWon ? '#4ade80' : '#f87171';
  endDesc.textContent = desc;
}

// Eventos de teclado e mouse
window.addEventListener('contextmenu', (e) => e.preventDefault());

canvas.addEventListener('click', () => {
  if (game && game.active && !game.hacking.isHacking) {
    audio.init();
    requestLockSafe();
  }
});

window.addEventListener('mousemove', (e) => {
  if (!game || !game.active || game.hacking.isHacking) return;
  if (document.pointerLockElement !== canvas) return;
  const sens = 0.0022;
  game.cameraYaw -= e.movementX * sens;
  game.cameraPitch = Math.max(-1.25, Math.min(1.25, game.cameraPitch - e.movementY * sens));
});

window.addEventListener('mousedown', (e) => {
  if (!game || !game.active || game.hacking.isHacking) return;
  if (document.pointerLockElement !== canvas) return;

  if (e.button === 0) {
    mouseLeftDown = true;
    if (game.role === 'monster' || game.role === 'pvp-monster') {
      performMonsterAttack(game);
    }
  } else if (e.button === 2) {
    mouseRightDown = true;
    if (game.role === 'monster' || game.role === 'pvp-monster') {
      tryMonsterGrab(game);
    }
  }
});

window.addEventListener('mouseup', (e) => {
  if (e.button === 0) mouseLeftDown = false;
  if (e.button === 2) {
    mouseRightDown = false;
    if (game && game.active && game.role === 'monster' && game.monster.carrying) {
      releaseMonsterCarry(game);
    }
  }
});

window.addEventListener('keydown', (e) => {
  if (['Space', 'ControlLeft', 'ControlRight'].includes(e.code)) {
    e.preventDefault();
  }
  keys.add(e.code);

  if (!game || !game.active) return;

  // Se estiver hackeando, repassa teclas ao mÃ³dulo de puzzles
  if (game.hacking.isHacking) {
    if (game.hacking.handleKeyDown(e)) return;
    if (['KeyW', 'KeyA', 'KeyS', 'KeyD'].includes(e.code)) {
      // Correr cancela hackeamento imediatamente
      game.hacking.stop(game.hacking.activePuzzle !== null);
    }
    return;
  }

  // Alternar cÃ¢mera 1Âª / 3Âª pessoa
  if (e.code === 'KeyV') {
    game.thirdPerson = !game.thirdPerson;
  }

  // Tela Cheia + trava de Ctrl+W (F)
  if (e.code === 'KeyF') {
    if (document.fullscreenElement) {
      document.exitFullscreen?.();
    } else {
      enterFullscreenAndLockKeys();
    }
  }

  // Aviso amigÃ¡vel caso aperte Ctrl fora da Tela Cheia
  if ((e.code === 'ControlLeft' || e.code === 'ControlRight') && (game.role === 'survivor' || game.role === 'infinite' || game.role === 'pvp-survivor') && !document.fullscreenElement) {
    showBanner('Dica: Use [C] para agachar ou pressione [F] para Tela Cheia (impede Ctrl+W de fechar a aba)!', true, 4.0);
  }

  // Agachar (apenas Sobrevivente; Monstro nÃ£o pode agachar!)
  if (e.code === 'KeyC' && (game.role === 'survivor' || game.role === 'infinite' || game.role === 'pvp-survivor')) {
    const s = game.survivor;
    if (!s.downed && !s.trappedCapsule) {
      if (s.crouchToggle) {
        if (hasHeadroom(s.x, s.y, s.z, s.radius, SURVIVOR_PROFILE.standHeight, game.map.colliders)) {
          s.crouchToggle = false;
        }
      } else {
        s.crouchToggle = true;
      }
    }
  }

  // Capsula: no modo infinito NAO foge sozinho (precisa resgate). Nos modos normais mantem mecanica antiga.
  if (e.code === 'Space' && game.survivor.trappedCapsule) {
    if (game.role === 'infinite') {
      showBanner('Modo infinito: espere outro sobrevivente te salvar com [E]!', true, 1.2);
      return;
    }
    if (game.role === 'survivor' && game.survivor.timesCaptured === 1) {
      game.survivor.struggleProgress = Math.min(1, game.survivor.struggleProgress + 0.11);
      audio.playKeyClick();
      if (game.survivor.struggleProgress >= 1) {
        const cap = game.survivor.trappedCapsule;
        cap.occupied = false;
        cap.occupant = null;
        cap.light.color.setHex(0x22d3ee);
        cap.beaconMat.color.setHex(0x22d3ee);
        game.survivor.trappedCapsule = null;
        game.survivor.hitsTaken = 0;
        game.survivor.invulnTimer = 4.5;
        game.survivor.speedBoostTimer = 3.5;
        game.survivor.y = 0;
        game.survivor.x = cap.x + (cap.x >= 0 ? -2.2 : 2.2);
        game.survivor.z = cap.z + (cap.z >= 0 ? -2.2 : 2.2);
        game.nullAI.onSurvivorEscapedCapsule();
        capsuleHud.classList.add('hidden');
        showBanner('Voce quebrou a capsula! Corra! (4.5s de protecao + impulso)', true, 5.0);
      }
    }
    return;
  }
  // Pular (EspaÃ§o)
  if (e.code === 'Space') {

    if (game.role === 'survivor') {
      const s = game.survivor;
      if (s.grounded && !s.downed && !s.captured && !s.trappedCapsule && !s.inLocker) {
        s.vy = SURVIVOR_PROFILE.jumpSpeed;
        s.grounded = false;
        audio.playJump(false);
      }
    } else {
      const m = game.monster;
      const holdingShift = keys.has('ShiftLeft') || keys.has('ShiftRight');
      if (holdingShift || m.sprinting) {
        m.blockedJumpMsgTimer = 1.6;
        showBanner('Null nao pode pular enquanto corre (solte o Shift)!', false, 1.5);
      } else if (m.grounded && m.corruptedTimer <= 0) {
        m.vy = MONSTER_PROFILE.jumpSpeed;
        m.grounded = false;
        audio.playJump(true);
      }
    }
  }

  // Habilidade (Z): Poder do Null / Vidente (Sobrevivente)
  if (e.code === 'KeyZ') {
    if (game.role === 'monster' || game.role === 'pvp-monster') {
      useNullPower(game);
    } else {
      if (game.visionTimer > 0) return;
      if (game.visionCooldown > 0) {
        showBanner(`Vidente em recarga (${game.visionCooldown.toFixed(1)}s)`, true, 1.0);
        return;
      }
      game.visionTimer = 3.0;
      game.visionCooldown = 15.0;
      audio.playAlertPing();
      showBanner('VIDENTE ATIVO! Localizacao do Null revelada por 3s.', true, 2.0);
    }
  }

  // Interagir / Hackear / Porta / Armario / Salvar (E)
  if (e.code === 'KeyE' && (game.role === 'survivor' || game.role === 'infinite' || game.role === 'pvp-survivor')) {
    const s = game.survivor;
    if (s.downed || s.captured || s.trappedCapsule) return;

    if (s.inLocker) {
      toggleLockerForSurvivorState(game, s, s.inLocker, false);
      return;
    }

    // salvar aliado preso na capsula (modo infinito / geral)
    const nearCapsule = (game.map.capsules || []).find(cap => cap.occupied && cap.occupant && cap.occupant !== s && Math.hypot(cap.x - s.x, cap.z - s.z) <= 2.8);
    if (nearCapsule) {
      rescueFromCapsule(game, s, nearCapsule);
      return;
    }

    const nearLocker = findNearestLocker(game, s.x, s.z);
    if (nearLocker) {
      toggleLockerForSurvivorState(game, s, nearLocker, false);
      return;
    }

    const nearDoor = findNearestInteractiveDoor(game, s.x, s.z);
    if (nearDoor) {
      game.map.toggleInteractiveDoor(nearDoor);
      audio.playDoorOpen();
      showBanner(nearDoor.isOpen ? 'Porta aberta.' : 'Porta fechada.', true, 1.2);
      return;
    }

    const nearPC = findNearestInteractablePC(game, s.x, s.z);
    if (nearPC) {
      if (isPCBlocked(nearPC)) { showBanner('SOBRECARGA! PC bloqueado temporariamente.', true, 1.2); return; }
      document.exitPointerLock?.();
      game.hacking.start(nearPC, game.time);
      audio.playComputerLoop();
    }
  }
});

window.addEventListener('keyup', (e) => {
  keys.delete(e.code);
});

function findNearestLocker(state, x, z) {
  let best = null;
  let bestD = 2.4;
  for (const l of state.map.lockers) {
    if (l.occupied) continue;
    const d = Math.hypot(l.exitX - x, l.exitZ - z);
    if (d < bestD) { bestD = d; best = l; }
  }
  return best;
}

function findNearestInteractiveDoor(state, x, z) {
  let best = null;
  let bestD = 2.8;
  for (const d of state.map.interactiveDoors) {
    const dist = Math.hypot(d.x - x, d.z - z);
    if (dist < bestD) { bestD = dist; best = d; }
  }
  return best;
}

function toggleLockerForSurvivorState(state, s, locker, isBot = false) {
  if (!locker || !s) return false;
  if (s.inLocker) {
    const l = s.inLocker;
    l.occupied = false;
    s.inLocker = null;
    s.x = l.exitX;
    s.z = l.exitZ;
    s.y = 0;
    s.vx = 0; s.vz = 0; s.vy = 0;
    if (!isBot && s.isPlayer) showBanner('Voce saiu do armario.', true, 1.5);
    return true;
  }
  if (locker.occupied) return false;
  locker.occupied = true;
  s.inLocker = locker;
  s.x = locker.x;
  s.y = 0;
  s.z = locker.z;
  s.vx = 0; s.vz = 0; s.vy = 0;
  s.crouching = false;
  s.crouchToggle = false;
  if (!isBot && s.isPlayer) showBanner('Escondido no armario. Pressione [E] para sair.', true, 2.0);
  return true;
}
function toggleLockerForSurvivor(state, locker, isBot = false) {
  return toggleLockerForSurvivorState(state, state.survivor, locker, isBot);
}

function tryNullCheckLocker(state, locker) {
  if (!locker || !locker.occupied) return false;
  const s = state.survivor;
  if (s.inLocker === locker) {
    toggleLockerForSurvivor(state, locker, true);
    s.hitsTaken = Math.max(s.hitsTaken, 1);
    s.invulnTimer = 0;
    s.downed = true;
    showBanner(state.role === 'monster' ? 'Voce encontrou o sobrevivente no armario!' : 'Null te encontrou no armario!', false, 3.0);
    return true;
  }
  // armario vazio
  return false;
}

function activateCorrupted(state) {
  const m = state.monster;
  if (m.corruptedTimer > 0) return;
  if (m.corruptedCooldown > 0) {
    if (state.role === 'monster' || state.role === 'pvp-monster') showBanner(`Corrupted em recarga (${m.corruptedCooldown.toFixed(1)}s)`, true, 1.2);
    return;
  }
  if (m.carrying) {
    if (state.role === 'monster' || state.role === 'pvp-monster') showBanner('Solte o sobrevivente antes de usar Corrupted.', true, 1.5);
    return;
  }
  m.corruptedTimer = 5.0;
  m.corruptedCooldown = 25.0;
  audio.playAlertPing();
  audio.playCorrupted();
  if (state.role === 'monster' || state.role === 'pvp-monster') showBanner('CORRUPTED ATIVO! Voce pode atravessar paredes por 5s.', true, 2.5);
}

function isPCBlocked(pc){ return (pc.blockedFor || 0) > 0; }
function findNearestInteractablePC(state, x, z) {
  let best = null;
  let bestD = 3.1;
  for (const pc of state.map.computers) {
    if (pc.completed) continue;
    const d = Math.hypot(pc.x - x, pc.z - z);
    if (d < bestD) {
      bestD = d;
      best = pc;
    }
  }
  return best;
}

function getMoveInputVector(yaw) {
  let fwd = 0;
  let strafe = 0;
  if (keys.has('KeyW') || keys.has('ArrowUp')) fwd += 1;
  if (keys.has('KeyS') || keys.has('ArrowDown')) fwd -= 1;
  if (keys.has('KeyD') || keys.has('ArrowRight')) strafe += 1;
  if (keys.has('KeyA') || keys.has('ArrowLeft')) strafe -= 1;
  if (fwd === 0 && strafe === 0) return { x: 0, z: 0, moving: false };
  const len = Math.hypot(fwd, strafe);
  fwd /= len; strafe /= len;
  const fx = -Math.sin(yaw);
  const fz = -Math.cos(yaw);
  const rx = Math.cos(yaw);
  const rz = -Math.sin(yaw);
  return { x: fx * fwd + rx * strafe, z: fz * fwd + rz * strafe, moving: true };
}

function updatePlayerSurvivor(state, dt) {
  const s = state.survivor;
  if (s.captured || s.trappedCapsule || s.safe) return;
  if (s.inLocker) {
    s.vx = 0; s.vz = 0; s.vy = 0;
    s.x = s.inLocker.x; s.z = s.inLocker.z; s.y = 0;
    return;
  }
  if (state.hacking.isHacking) {
    s.vx = 0; s.vz = 0;
    state.hacking.update(dt, state.time);
    return;
  }
  const ctrlHeld = keys.has('ControlLeft') || keys.has('ControlRight');
  const wantsCrouch = !s.downed && (ctrlHeld || s.crouchToggle);
  if (wantsCrouch) {
    s.crouching = true;
  } else if (s.crouching) {
    if (hasHeadroom(s.x, s.y, s.z, s.radius, SURVIVOR_PROFILE.standHeight, state.map.colliders)) {
      s.crouching = false;
    }
  }
  s.height = s.crouching ? SURVIVOR_PROFILE.crouchHeight : SURVIVOR_PROFILE.standHeight;
  s.eyeHeight = s.downed ? 0.48 : s.crouching ? SURVIVOR_PROFILE.crouchEye : SURVIVOR_PROFILE.standEye;
  const dir = getMoveInputVector(state.cameraYaw);
  let speed = SURVIVOR_PROFILE.walkSpeed;
  if (s.downed) speed = SURVIVOR_PROFILE.downedSpeed;
  else if (s.crouching) speed = SURVIVOR_PROFILE.crouchSpeed;
  else if (s.hitsTaken > 0) speed = SURVIVOR_PROFILE.walkSpeed * SURVIVOR_PROFILE.injuredSpeedMult;
  if (s.speedBoostTimer > 0 && !s.downed) speed *= 1.38;
  s.vx = dir.x * speed; s.vz = dir.z * speed; s.yaw = state.cameraYaw + Math.PI;
  moveEntity(s, s.vx, s.vz, dt, state.map.colliders);
  resolveWallOverlap(s, state.map.colliders, state.map.navNodes);
  if (dir.moving && s.grounded) {
    state.footstepTimer -= dt;
    if (state.footstepTimer <= 0) {
      audio.playFootstep(false, false, s.crouching);
      state.footstepTimer = s.crouching ? 0.52 : 0.36;
    }
  }
}

function updatePlayerMonster(state, dt) {
  const m = state.monster;
  if (m.dashStunTimer > 0) {
    m.vx = 0; m.vz = 0; m.sprinting = false;
    audio.stopFootstep();
    return;
  }
  if (m.dashTimer > 0) {
    // dash controla movimento
    m.yaw = state.cameraYaw + Math.PI;
    audio.stopFootstep();
    return;
  }
  const dir = getMoveInputVector(state.cameraYaw);
  const shiftHeld = keys.has('ShiftLeft') || keys.has('ShiftRight');
  m.sprinting = shiftHeld && dir.moving;
  const baseSpeed = (m.sprinting ? MONSTER_PROFILE.sprintSpeed : MONSTER_PROFILE.walkSpeed) * (m.carrying ? MONSTER_PROFILE.carrySpeedMult : 1);
  const speed = baseSpeed * (m.corruptedTimer > 0 ? 1.12 : 1);
  m.vx = dir.x * speed; m.vz = dir.z * speed; m.yaw = state.cameraYaw + Math.PI;
  moveEntity(m, m.vx, m.vz, dt, state.map.colliders, { ignoreInteriorWalls: m.corruptedTimer > 0 });
  resolveWallOverlap(m, state.map.colliders, state.map.navNodes);
  if (m.carrying) {
    for (const cap of state.map.capsules) {
      if (!cap.occupied && Math.hypot(cap.x - m.x, cap.z - m.z) <= 2.75) {
        depositSurvivorInCapsule(state, cap);
        mouseRightDown = false;
        break;
      }
    }
  }
  if (dir.moving && m.grounded && !m.carrying) {
    state.footstepTimer -= dt;
    if (state.footstepTimer <= 0) {
      audio.playFootstep(true, m.sprinting, false);
      state.footstepTimer = m.sprinting ? 0.28 : 0.44;
    }
  } else {
    audio.stopFootstep();
  }
}

function updateAISurvivorFor(state, dt, s, ai) {
  if (!s || s.eliminated || s.safe) return;
  if (s.captured || s.trappedCapsule) return;
  const cmd = ai.update(dt, s, state.monster, state.time, {
    onBotPuzzleFail: (pc) => triggerComputerAlert(state, pc),
    onBotCompletePC: (pc) => onComputerCompleted(state, pc),
    onBotToggleLocker: (locker) => {
      if (!locker) return;
      if (s.inLocker) {
        toggleLockerForSurvivorState(state, s, locker, true);
      } else if (!locker.occupied && !s.captured && !s.downed && !s.trappedCapsule) {
        const d = Math.hypot(locker.exitX - s.x, locker.exitZ - s.z);
        if (d <= 2.4) toggleLockerForSurvivorState(state, s, locker, true);
      }
    },
  });
  if (s.inLocker) return;
  const wantsCrouch = Boolean(cmd.crouch);
  // forca agachar se nao ha espaco para ficar em pe
  if (!wantsCrouch && !hasHeadroom(s.x, s.y, s.z, s.radius, SURVIVOR_PROFILE.standHeight, state.map.colliders)) {
    s.crouching = true;
  } else if (wantsCrouch) {
    s.crouching = true;
  } else if (s.crouching) {
    // so levanta se tiver espaco
    if (hasHeadroom(s.x, s.y, s.z, s.radius, SURVIVOR_PROFILE.standHeight, state.map.colliders)) {
      s.crouching = false;
    } else {
      s.crouching = true;
    }
  }
  s.height = s.crouching ? SURVIVOR_PROFILE.crouchHeight : SURVIVOR_PROFILE.standHeight;
  s.eyeHeight = s.crouching ? SURVIVOR_PROFILE.crouchEye : SURVIVOR_PROFILE.standEye;
  s.vx = cmd.moveX; s.vz = cmd.moveZ;
  if (cmd.jump && s.grounded && !s.crouching) {
    s.vy = SURVIVOR_PROFILE.jumpSpeed;
    s.grounded = false;
  }
  moveEntity(s, s.vx, s.vz, dt, state.map.colliders);
  resolveWallOverlap(s, state.map.colliders, state.map.navNodes);
}

function updateAISurvivor(state, dt) {
  return updateAISurvivorFor(state, dt, state.survivor, state.survivorAI);
}

function pickNullTarget(state) {
  const list = (state.survivors && state.survivors.length ? state.survivors : [state.survivor]).filter(s => s && !s.eliminated);
  if (list.length === 0) return state.survivor;
  const m = state.monster;

  // manter alvo atual se ainda valido (evita trocar no meio do combate)
  const cur = state.nullTarget;
  if (cur && !cur.eliminated && !cur.safe && !cur.trappedCapsule && !cur.captured) {
    const dCur = Math.hypot(cur.x - m.x, cur.z - m.z);
    if (cur.downed || dCur < 12 || (cur.hitsTaken > 0 && dCur < 20)) {
      return cur;
    }
  }

  let best = null;
  let bestScore = Infinity;
  for (const s of list) {
    if (s.captured || s.trappedCapsule || s.safe) continue;
    const d = Math.hypot(s.x - m.x, s.z - m.z);
    // prioriza ferido/caido e perto
    let score = d;
    if (s.downed) score -= 8;
    if (s.hitsTaken > 0) score -= 4;
    if (score < bestScore) { bestScore = score; best = s; }
  }
  if (!best) return list[0];
  return best;
}

function updateAIMonster(state, dt) {
  const m = state.monster;
  const target = pickNullTarget(state);
  state.nullTarget = target;
  // bot usa poder
  const pwr = m.selectedPower || 'red';
  const cd = nullPowerOnCooldown(state);
  if (!state.preRoundActive && cd <= 0 && !m.carrying && !m.dashStunTimer && !m.dashTimer) {
    const distT = Math.hypot((target?.x||0)-m.x,(target?.z||0)-m.z);
    if (pwr==='red' && (state.nullAI.state==='chase' || state.nullAI.memoryTimer>0)) useNullPower(state);
    if (pwr==='blue' && (state.nullAI.state==='chase' || distT < 25)) useNullPower(state);
    if (pwr==='purple' && state.nullAI.state==='chase' && distT > 5 && distT < 25) useNullPower(state);
    if (pwr==='green' && (state.nullAI.state==='chase' || state.nullAI.state==='patrol')) useNullPower(state);
    if (pwr==='yellow' && state.completedCount>=1) useNullPower(state);
  }
  // se estiver carregando e nao houver capsula livre, solta
  if (m.carrying) {
    const freeCap = (state.map.capsules || []).find(c => !c.occupied);
    if (!freeCap) {
      const carried = m.carriedSurvivor;
      m.carrying = false; m.carriedSurvivor = null;
      if (carried) { carried.captured = false; carried.y = 0; }
    }
  }
  const cmd = state.nullAI.update(dt, m, target, {
    tryAttack: () => performMonsterAttack(state, target),
    tryGrab: () => tryMonsterGrab(state, target),
    tryDeposit: (cap) => depositSurvivorInCapsule(state, cap, m.carriedSurvivor || target),
    tryCheckLocker: (locker) => tryNullCheckLocker(state, locker),
  });
  m.sprinting = cmd.sprinting;
  m.vx = cmd.moveX; m.vz = cmd.moveZ;
  moveEntity(m, m.vx, m.vz, dt, state.map.colliders, { ignoreInteriorWalls: m.corruptedTimer > 0 });
  resolveWallOverlap(m, state.map.colliders, state.map.navNodes);
}

function updateDotsHUD(state) {
  if (pcDotsEl.children.length !== state.map.computers.length) {
    pcDotsEl.innerHTML = '';
    for (let i = 0; i < state.map.computers.length; i++) pcDotsEl.appendChild(document.createElement('span'));
  }
  for (let i = 0; i < state.map.computers.length; i++) {
    const pc = state.map.computers[i];
    const el = pcDotsEl.children[i];
    let cls = 'pc-dot';
    if (pc.alertTimer > 0) cls += ' alert';
    else if (pc.completed) cls += ' done';
    else if (pc.progress > 0) cls += ' progress';
    const txt = pc.completed ? `PC${pc.id} OK` : pc.progress > 0 ? `PC${pc.id} ${Math.floor((pc.progress / pc.duration) * 100)}%` : `PC${pc.id}`;
    if (el.className !== cls) el.className = cls;
    if (el.textContent !== txt) el.textContent = txt;
  }
}

function updateWorldMarkers(state) {
  worldMarkersEl.innerHTML = '';
  const items = [];
  for (const a of state.alerts) items.push({ x: a.x, y: a.y, z: a.z, text: a.label, cls: 'marker-alert' });
  for (const d of state.map.doors) { if (d.isOpen) items.push({ x: d.x, y: 4.3, z: d.z, text: `${d.name} ABERTA`, cls: 'marker-door' }); }
  if (state.role === 'monster' && state.monster.carrying) {
    for (const c of state.map.capsules) { if (!c.occupied) items.push({ x: c.x, y: 3.4, z: c.z, text: c.name, cls: 'marker-capsule' }); }
  }
  // capsulas ocupadas (resgate)
  for (const c of state.map.capsules) {
    if (c.occupied && c.occupant) {
      const t = c.occupant;
      items.push({ x: c.x, y: 3.5, z: c.z, text: `SALVAR ${t.name} (${Math.max(0,t.hpTime).toFixed(0)}s)`, cls: 'marker-capsule' });
    }
  }
  if ((state.role === 'survivor' || state.role === 'infinite' || state.role === 'pvp-survivor') && state.visionTimer > 0) {
    const dist = Math.hypot(state.monster.x - state.survivor.x, state.monster.z - state.survivor.z);
    items.push({ x: state.monster.x, y: 2.6, z: state.monster.z, text: `NULL AQUI (${dist.toFixed(0)}m)`, cls: 'marker-alert' });
  }
  const w = window.innerWidth, h = window.innerHeight; const v = new THREE.Vector3();
  for (const item of items) {
    v.set(item.x, item.y, item.z); v.project(camera);
    if (v.z > 1) continue;
    const sx = Math.max(60, Math.min(w - 60, (v.x * 0.5 + 0.5) * w));
    const sy = Math.max(70, Math.min(h - 30, (-v.y * 0.5 + 0.5) * h));
    const div = document.createElement('div');
    div.className = `world-marker ${item.cls}`;
    div.style.left = `${sx}px`; div.style.top = `${sy}px`; div.textContent = item.text;
    worldMarkersEl.appendChild(div);
  }
}

function updateCamera(state, dt) {
  const isSurv = state.role === 'survivor' || state.role === 'infinite' || state.role === 'pvp-survivor';
  const target = isSurv ? state.survivor : state.monster;
  if (state.thirdPerson) {
    clawGroup.visible = false; fpFlashlight.visible = false;
    state.survivorMesh.root.visible = true; state.nullMesh.root.visible = true; state.nullMesh.bodyGroup.visible = true;
    const fx = -Math.sin(state.cameraYaw); const fz = -Math.cos(state.cameraYaw);
    const camX = target.x - fx * 3.8; const camY = target.y + target.eyeHeight + 0.7 - Math.sin(state.cameraPitch) * 1.4; const camZ = target.z - fz * 3.8;
    camera.position.set(camX, Math.max(0.6, camY), camZ);
    camera.lookAt(target.x, target.y + target.eyeHeight * 0.85, target.z);
  } else {
    state.survivorMesh.root.visible = !isSurv;
    state.nullMesh.root.visible = true;
    state.nullMesh.bodyGroup.visible = isSurv;
    fpFlashlight.visible = isSurv && !state.survivor.trappedCapsule && !state.survivor.inLocker;
    clawGroup.visible = !isSurv && state.monster.corruptedTimer <= 0;
    camera.position.set(target.x, target.y + target.eyeHeight, target.z);
    camera.rotation.y = state.cameraYaw; camera.rotation.x = state.cameraPitch;
    if (!isSurv) {
      const lunge = state.monster.attackAnim > 0 ? Math.sin(state.monster.attackAnim * Math.PI) * 0.42 : 0;
      const sway = Math.sin(state.time * (state.monster.sprinting ? 12 : 4)) * 0.02;
      rightViewClaw.position.z = -0.58 - lunge; rightViewClaw.position.y = -0.34 + sway;
      leftViewClaw.position.z = -0.58 - (state.monster.carrying ? 0.16 : 0); leftViewClaw.position.y = -0.34 - sway;
    }
  }
}

let lastFrameTime = performance.now();
function animate(now) {
  
// Menu / controles
document.getElementById('play-survivor-btn')?.addEventListener('click', () => { audio.init(); enterFullscreenAndLockKeys(); createMatch('survivor'); });
document.getElementById('play-monster-btn')?.addEventListener('click', () => { audio.init(); enterFullscreenAndLockKeys(); createMatch('monster'); });
const infBtn=document.getElementById('play-infinite-btn'); if(infBtn) infBtn.addEventListener('click', () => { audio.init(); enterFullscreenAndLockKeys(); createMatch('infinite'); });

document.getElementById('resume-btn')?.addEventListener('click', () => {
  const pauseOverlay = document.getElementById('pause-overlay');
  pauseOverlay?.classList.add('hidden');
  if (game) game.paused = false;
  requestLockSafe();
});
document.getElementById('pause-menu-btn')?.addEventListener('click', () => {
  const pauseOverlay = document.getElementById('pause-overlay');
  pauseOverlay?.classList.add('hidden');
  endOverlay.classList.add('hidden'); hud.classList.add('hidden'); menuOverlay.classList.remove('hidden'); game = null;
});
document.getElementById('restart-btn')?.addEventListener('click', () => {
  const pauseOverlay = document.getElementById('pause-overlay');
  pauseOverlay?.classList.add('hidden');
  if (game) { const r = game.role; game = null; createMatch(r); }
});
document.getElementById('menu-btn')?.addEventListener('click', () => {
  const powerOv = document.getElementById('null-power-overlay');
  if (powerOv) powerOv.classList.add('hidden');
  endOverlay.classList.add('hidden'); hud.classList.add('hidden'); menuOverlay.classList.remove('hidden'); game = null;
});

requestAnimationFrame(animate);
  const dt = Math.min(0.05, (now - lastFrameTime) / 1000);
  lastFrameTime = now;
  if (game && game.active) {
    game.time += dt;
    const { monster, survivor, map } = game;
    if (monster.attackCooldown > 0) monster.attackCooldown = Math.max(0, monster.attackCooldown - dt);
    if (monster.attackAnim > 0) monster.attackAnim = Math.max(0, monster.attackAnim - dt * 3.4);
    if (monster.corruptedTimer > 0) monster.corruptedTimer = Math.max(0, monster.corruptedTimer - dt);
    if (monster.corruptedCooldown > 0) monster.corruptedCooldown = Math.max(0, monster.corruptedCooldown - dt);
    if (game.visionTimer > 0) game.visionTimer = Math.max(0, game.visionTimer - dt);
    if (game.visionCooldown > 0) game.visionCooldown = Math.max(0, game.visionCooldown - dt);
    if (survivor.invulnTimer > 0) survivor.invulnTimer = Math.max(0, survivor.invulnTimer - dt);
    if (survivor.speedBoostTimer > 0) survivor.speedBoostTimer = Math.max(0, survivor.speedBoostTimer - dt);
    if (game.bannerTimer > 0) { game.bannerTimer -= dt; if (game.bannerTimer <= 0) alertBanner.classList.add('hidden'); }
    for (let i = game.alerts.length - 1; i >= 0; i--) { game.alerts[i].timer -= dt; if (game.alerts[i].timer <= 0) game.alerts.splice(i, 1); }

    // Auto-levantar se ficou caido por 15s sem ser colocado na capsula
    const downedList = (game.survivors && game.survivors.length) ? game.survivors : [survivor];
    for (const sv of downedList) {
      if (sv.eliminated) continue;
      if (sv.downed && !sv.captured && !sv.trappedCapsule) {
        sv.downedTimer = Math.max(0, (sv.downedTimer || 0) - dt);
        if (sv.downedTimer <= 0) {
          sv.downed = false;
          sv.hitsTaken = Math.max(0, sv.hitsTaken - 1); // volta machucado, nao zerado
          sv.invulnTimer = 2.0;
          sv.speedBoostTimer = 1.5;
          showBanner(sv.isPlayer ? 'Voce levantou sozinho!' : `${sv.name} levantou sozinho!`, true, 2.0);
        }
      } else if (!sv.downed) {
        sv.downedTimer = 0;
      }
    }

    updatePowerOverlay(game, dt);
    if (game.preRoundActive) {
      // sala do Null / contagem inicial: ninguem joga ainda
      monster.vx = 0; monster.vz = 0;
      survivor.vx = 0; survivor.vz = 0;
      for (const bot of (game.survivorBots || [])) { bot.survivor.vx = 0; bot.survivor.vz = 0; }
      audio.stopFootstep?.();
    } else if (game.role === 'monster') {
      updateNullPowers(game, dt);
      updatePlayerMonster(game, dt);
      // bot survivor (modo normal)
      updateAISurvivor(game, dt);
    } else if (game.role === 'pvp-survivor') {
      updatePlayerSurvivor(game, dt);
      // monster remoto
    } else if (game.role === 'pvp-monster') {
      updateNullPowers(game, dt);
      updatePlayerMonster(game, dt);
      // survivor remoto
    } else {
      // survivor player
      updatePlayerSurvivor(game, dt);
      // bots survivors (modo infinito)
      if (game.role === 'infinite') {
        for (const bot of game.survivorBots) {
          // nudge: priorizar resgate de aliado preso
          const bs = bot.survivor;
          if (!bs.eliminated && !bs.captured && !bs.downed && !bs.trappedCapsule && !bs.inLocker) {
            const occupiedCap = game.map.capsules.find(c => c.occupied && c.occupant && c.occupant !== bs);
            if (occupiedCap && Math.random() < 0.02) {
              bot.ai.exploreTarget = { x: occupiedCap.x, z: occupiedCap.z };
              bot.ai.targetPC = null;
              bot.ai.path = [];
            }
          }
          updateAISurvivorFor(game, dt, bot.survivor, bot.ai);
          // auto-resgate ao chegar perto de capsula ocupada
          if (!bs.eliminated && !bs.captured && !bs.downed && !bs.trappedCapsule && !bs.inLocker) {
            for (const cap of game.map.capsules) {
              if (cap.occupied && cap.occupant && cap.occupant !== bs && Math.hypot(cap.x - bs.x, cap.z - bs.z) <= 2.8) {
                rescueFromCapsule(game, bs, cap);
                break;
              }
            }
          }
        }
      }
      // Null bot
      updateNullPowers(game, dt);
      updateAIMonster(game, dt);
    }

    if (monster.carrying) {
      const carried = monster.carriedSurvivor || survivor;
      if (carried && carried.captured) {
        carried.x = monster.x + Math.sin(monster.yaw) * 0.85;
        carried.y = monster.y + 0.95;
        carried.z = monster.z + Math.cos(monster.yaw) * 0.85;
        carried.yaw = monster.yaw + Math.PI * 0.5;
      }
    }

    // Capsulas (suporta varios sobreviventes)
    const survivorsList = (game.survivors && game.survivors.length) ? game.survivors : [survivor];
    let playerCapsule = null;
    for (const sv of survivorsList) {
      if (!sv.trappedCapsule || sv.eliminated) continue;
      const cap = sv.trappedCapsule;
      const nullNear = Math.hypot(monster.x - cap.x, monster.z - cap.z) < 8.5;
      cap.freezePaused = nullNear;
      if (!nullNear) {
        // congela se Null perto, senao conta
        cap.freezeProgress = (cap.freezeProgress || 0) + dt;
        sv.hpTime = Math.max(0, sv.hpTime - dt);
      }
      if (sv.isPlayer) playerCapsule = { sv, cap, nullNear };

      if (sv.hpTime <= 0) {
        sv.eliminated = true;
        sv.trappedCapsule = null;
        cap.occupied = false;
        cap.occupant = null;
        cap.freezeProgress = 0;
        cap.light.color.setHex(0x6b7280);
        cap.beaconMat.color.setHex(0x6b7280);
        showBanner(`${sv.name} foi congelado na capsula!`, false, 4.0);
        if (sv.isPlayer) {
          capsuleHud.classList.add('hidden');
          endMatch(game, false, 'VOCE FOI CONGELADO!', 'Seu tempo na capsula acabou e ninguem conseguiu te salvar.');
          return;
        }
        // modo monstro/pvp-monstro: se o sobrevivente bot/remoto foi congelado, Null vence
        if (game.role === 'monster' || game.role === 'pvp-monster') {
          const survivorsLeft = (game.survivors && game.survivors.length ? game.survivors : [game.survivor]).filter(s => !s.eliminated && !s.escaped && !s.safe);
          if (survivorsLeft.length === 0) {
            endMatch(game, true, 'VOCE VENCEU!', `${sv.name} congelou na capsula. Ninguem conseguiu salvar.`);
            return;
          }
        }
        // modo sobrevivente contra bot: se todos eliminados
        if (game.role === 'survivor' || game.role === 'pvp-survivor' || game.role === 'infinite') {
          const survivorsLeft = (game.survivors && game.survivors.length ? game.survivors : [game.survivor]).filter(s => !s.eliminated && !s.escaped);
          if (survivorsLeft.length === 0) {
            endMatch(game, false, 'DERROTA!', 'Todos os sobreviventes foram congelados.');
            return;
          }
        }
      }
    }

    // HUD da capsula (player)
    if (playerCapsule) {
      capsuleHud.classList.remove('hidden');
      const { sv, cap, nullNear } = playerCapsule;
      const max = Math.max(0.001, sv.hpTimeMax);
      capsuleHudBar.style.width = `${Math.max(0, Math.min(100, (sv.hpTime / max) * 100)).toFixed(0)}%`;
      capsuleHudTitle.textContent = nullNear ? 'CAPSULA PAUSADA (NULL PERTO)' : 'PRESO NA CAPSULA (AGUARDE RESGATE)';
      capsuleHudHint.textContent = nullNear
        ? `Null esta perto! Tempo congelado. Vida restante: ${sv.hpTime.toFixed(1)}s`
        : `Outro sobrevivente precisa te salvar com [E]. Vida restante: ${sv.hpTime.toFixed(1)}s`;
    } else if (game.role !== 'monster') {
      // se jogador nao preso, esconder (modo infinito pode usar isso)
      if (!survivor.trappedCapsule) capsuleHud.classList.add('hidden');
    }
    for (const ez of map.escapeZones) {
      const door = map.doors.find((d) => d.id === ez.doorId);
      if (!door || !door.isOpen) continue;
      const escList = (game.survivors && game.survivors.length) ? game.survivors : [survivor];
      for (const sv of escList) {
        if (sv.eliminated || sv.trappedCapsule || sv.captured || sv.safe) continue;
        if (sv.x >= ez.minX && sv.x <= ez.maxX && sv.z >= ez.minZ && sv.z <= ez.maxZ) {
          if (game.role === 'infinite') {
            // manda para casinha segura ate todos os vivos passarem
            sv.safe = true;
            const sh = map.safeHouse || { x: -88, z: 88 };
            sv.x = sh.x + (Math.random()*2-1); sv.z = sh.z + (Math.random()*2-1); sv.y = 0; sv.vx = 0; sv.vz = 0; sv.vy = 0;
            sv.crouching = false; sv.downed = false; sv.captured = false; sv.inLocker = null;
            showBanner(`${sv.name} chegou na saida e foi para a casinha segura!`, true, 2.5);
            const alive = escList.filter(x => !x.eliminated);
            const allSafe = alive.length > 0 && alive.every(x => x.safe);
            if (allSafe) {
              // nova rodada: todos vivos voltam
              for (const a of alive) {
                a.safe = false;
                a.x = map.spawnPoints.survivor.x + (Math.random()*6-3);
                a.z = map.spawnPoints.survivor.z + (Math.random()*6-3);
                a.y = 0; a.vx=0; a.vz=0; a.vy=0; a.downed=false; a.captured=false; a.hitsTaken=0; a.inLocker=null;
              }
              showBanner('Todos os sobreviventes vivos passaram! Nova rodada iniciada.', true, 3.5);
            }
            continue;
          }
          sv.escaped = true;
          if (game.role === 'survivor' || game.role === 'pvp-survivor') endMatch(game, true, 'VOCE ESCAPOU!', `Voce hackeou ${game.completedCount} computadores e fugiu pela ${door.name}!`);
          else if (game.role === 'monster' || game.role === 'pvp-monster') endMatch(game, false, 'O SOBREVIVENTE ESCAPOU!', `O sobrevivente hackeou ${game.completedCount} computadores e fugiu pela ${door.name}.`);
          else endMatch(game, false, 'O SOBREVIVENTE ESCAPOU!', `Um sobrevivente fugiu pela ${door.name}.`);
          return;
        }
      }
    }

    map.update(dt, game.time);
    updateNullVisuals(game.nullMesh, monster, game.time);
    // atualizar visuais de todos sobreviventes
    const survList = (game.survivors && game.survivors.length) ? game.survivors : [survivor];
    for (let i=0;i<survList.length;i++) {
      const sv = survList[i];
      const mesh = (game.survivorMeshes && game.survivorMeshes[i]) ? game.survivorMeshes[i] : game.survivorMesh;
      if (sv.eliminated) { mesh.root.visible = false; continue; }
      mesh.root.visible = true;
      // no modo normal, o updateSurvivorVisuals cuida da visibilidade da 1a pessoa
      updateSurvivorVisuals(mesh, sv, game.time);
    }
    updateCamera(game, dt);

    const distToMonster = Math.hypot(survivor.x - monster.x, survivor.z - monster.z);
    const terror = Math.max(0, Math.min(1, (36 - distToMonster) / 29));
    audio.update(terror, game.role === 'monster', true);
    if (game.role === 'survivor') {
      const pulse = 0.75 + Math.sin(game.time * (5 + terror * 10)) * 0.25;
      terrorVignette.style.opacity = (terror * 0.85 * pulse).toFixed(2);
    } else {
      terrorVignette.style.opacity = '0';
    }

    pcCounterEl.textContent = `Computadores: ${game.completedCount} / 5 (6 no mapa)`;
    const d1 = map.doors[0]; const d2 = map.doors[1];
    door1StatusEl.textContent = `Porta 1 (5 PCs): ${d1.isOpen ? 'ABERTA!' : 'TRANCADA'}`;
    door1StatusEl.className = d1.isOpen ? 'status-open' : 'status-locked';
    door2StatusEl.textContent = `Porta 2 (6o PC): ${d2.isOpen ? 'ABERTA!' : 'TRANCADA'}`;
    door2StatusEl.className = d2.isOpen ? 'status-open' : 'status-locked';
    updateDotsHUD(game);

    if (game.role === 'survivor' || game.role === 'infinite' || game.role === 'pvp-survivor') {
      const visionTxt = (game.role !== 'pvp-survivor' && game.role !== 'survivor' && game.role !== 'infinite') ? '' : (game.visionTimer > 0
        ? ` | VIDENTE ${game.visionTimer.toFixed(1)}s`
        : game.visionCooldown > 0
          ? ` | Vidente CD ${game.visionCooldown.toFixed(0)}s`
          : ' | Vidente [Z] pronto');
      entityStateLabel.textContent = (survivor.trappedCapsule
        ? 'Estado: Preso na Capsula!'
        : survivor.captured
          ? 'Estado: Sendo carregado por Null!'
          : survivor.downed
            ? 'Estado: Caido!'
            : survivor.inLocker
              ? 'Estado: Escondido no armario'
              : survivor.hitsTaken > 0
                ? `Estado: Ferido (1/2) ${survivor.crouching ? '- Agachado' : ''}`
                : `Estado: Saudavel ${survivor.crouching ? '- Agachado' : ''}`) + visionTxt;
      const nearPC = findNearestInteractablePC(game, survivor.x, survivor.z);
      const nearDoor = findNearestInteractiveDoor(game, survivor.x, survivor.z);
      const nearLocker = findNearestLocker(game, survivor.x, survivor.z);
      if (survivor.inLocker) {
        interactPrompt.textContent = 'Pressione [E] para sair do armario';
        interactPrompt.classList.remove('hidden');
      } else if (nearLocker && !game.hacking.isHacking && !survivor.downed && !survivor.trappedCapsule) {
        interactPrompt.textContent = 'Pressione [E] para entrar no armario';
        interactPrompt.classList.remove('hidden');
      } else if (nearDoor && !game.hacking.isHacking && !survivor.downed && !survivor.trappedCapsule) {
        interactPrompt.textContent = nearDoor.isOpen ? 'Pressione [E] para fechar a porta' : 'Pressione [E] para abrir a porta';
        interactPrompt.classList.remove('hidden');
      } else if (nearPC && !game.hacking.isHacking && !survivor.downed && !survivor.trappedCapsule) {
        interactPrompt.textContent = `Pressione [E] para hackear ${nearPC.name} (${nearPC.progress.toFixed(0)}s / 35s)`;
        interactPrompt.classList.remove('hidden');
      } else {
        interactPrompt.classList.add('hidden');
      }
    } else {
      const p = monster.selectedPower || 'red';
      const cd = nullPowerOnCooldown(game);
      const activeTxt = (p==='red' && monster.corruptedTimer>0) ? ` | CORRUPTED ${monster.corruptedTimer.toFixed(1)}s`
        : (p==='purple' && monster.dashTimer>0) ? ` | DASH ${monster.dashTimer.toFixed(1)}s`
        : (p==='purple' && monster.dashStunTimer>0) ? ` | TONTO ${monster.dashStunTimer.toFixed(1)}s`
        : (p==='blue' && game.globalEyeTimer>0) ? ' | VISAO CORRUPTA ATIVA'
        : (p==='yellow' && game.overloadTimer>0) ? ` | SOBRECARGA ${game.overloadTimer.toFixed(1)}s`
        : '';
      const cdTxt = activeTxt || (cd > 0 ? ` | ${powerName(p)} CD ${cd.toFixed(0)}s` : ` | ${powerName(p)} [Z] pronto`);
      entityStateLabel.textContent = monster.carrying
        ? `Null: Carregando Sobrevivente${cdTxt}`
        : survivor.trappedCapsule
          ? `Null: Sobrevivente na Capsula!${cdTxt}`
          : survivor.downed
            ? `Null: Alvo Caido - Segure [M2]${cdTxt}`
            : monster.sprinting
              ? `Null: Correndo (Shift)${cdTxt}`
              : `Null: Cacando (Alvo: ${survivor.hitsTaken}/2 golpes)${cdTxt}`;
      const distS = Math.hypot(survivor.x - monster.x, survivor.z - monster.z);
      if (!monster.carrying && survivor.downed && !survivor.trappedCapsule && distS <= 3.2) {
        interactPrompt.textContent = 'Segure [M2 / Botao Direito] para pegar e levar a Capsula';
        interactPrompt.classList.remove('hidden');
      } else if (monster.carrying) {
        interactPrompt.textContent = 'Leve ate uma Capsula ciano para prender o sobrevivente!';
        interactPrompt.classList.remove('hidden');
      } else {
        interactPrompt.textContent = cd > 0 ? `${powerName(p)} recarregando: ${cd.toFixed(1)}s` : `[Z] ${powerName(p)} pronto`;
        interactPrompt.classList.remove('hidden');
      }
    }

    updateWorldMarkers(game);
  }
  // sync PvP
  if (game && game.active && (game.role === 'pvp-survivor' || game.role === 'pvp-monster')) {
    const nowMs = performance.now();
    if (nowMs - _netLastSend > 50) {
      _netLastSend = nowMs;
      const net = window.EFTN_NET;
      if (net && net.send) {
        if (game.role === 'pvp-survivor') {
          net.send({ type:'state', state: { survivor: { x:game.survivor.x,y:game.survivor.y,z:game.survivor.z,yaw:game.survivor.yaw,crouching:game.survivor.crouching,inLocker:!!game.survivor.inLocker }, completedCount: game.completedCount } });
        } else {
          net.send({ type:'state', state: { monster: { x:game.monster.x,y:game.monster.y,z:game.monster.z,yaw:game.monster.yaw,vx:game.monster.vx,vz:game.monster.vz,carrying:game.monster.carrying,attackAnim:game.monster.attackAnim,corruptedTimer:game.monster.corruptedTimer,corruptedCooldown:game.monster.corruptedCooldown } } });
          if (game.monster.carrying && game.monster.carriedSurvivor) {
            const cs = game.monster.carriedSurvivor;
            net.send({ type:'event', event:{ kind:'monster-carry', x:cs.x, y:cs.y, z:cs.z, yaw:cs.yaw } });
          }
        }
      }
    }
  }

  const eye = document.getElementById('global-eye-overlay');
  if (eye) eye.classList.toggle('hidden', !(game && game.globalEyeWarnTimer > 0));
  const ovl = document.getElementById('overload-overlay');
  if (ovl) ovl.classList.toggle('hidden', !(game && game.overloadTimer > 0));
  renderer.render(scene, camera);
}

function powerName(p){
  return ({red:'Corrupted (Vermelho)', blue:'Visao Corrupta (Azul)', purple:'Dash Absoluto (Roxo)', green:'Prisao Esmeralda (Verde)', yellow:'Sobrecarga (Amarelo)'}[p] || p);
}
function powerColorHex(p){
  return ({red:0xff3333, blue:0x3b82f6, purple:0xa855f7, green:0x22c55e, yellow:0xfacc15}[p] || 0xff3333);
}
function applyNullPowerAura(state){
  if (!state || !state.nullMesh) return;
  const c = powerColorHex(state.monster?.selectedPower || 'red');
  const nm = state.nullMesh;
  const light = nm.redLight || nm.userData?.light;
  if (light && light.color) { light.color.setHex(c); light.intensity = 2.4; }
  if (nm.auraSphere?.material?.color) { nm.auraSphere.material.color.setHex(c); nm.auraSphere.material.opacity = 0.14; }
  if (nm.groundRing?.material?.color) { nm.groundRing.material.color.setHex(c); }
  try {
    (nm.root || nm).traverse?.((obj)=>{
      if (!obj.isMesh || !obj.material) return;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const mat of mats) {
        if (!mat) continue;
        if (mat.emissive && (mat.emissive.r > 0.15 || mat.emissive.g > 0.15 || mat.emissive.b > 0.15)) {
          // tint emissive accents toward power color
          mat.emissive.setHex(c);
        }
        if (mat.color) {
          const hex = mat.color.getHex();
          // recolor red/dark-red accents and black-red details
          const r = (hex >> 16) & 255, g = (hex >> 8) & 255, b = hex & 255;
          if ((r > g + 20 && r > b + 20) || (r < 40 && g < 40 && b < 40) || hex === 0x0b0b10 || hex === 0x09090d) {
            // keep very dark parts dark, tint red parts
            if (r > g + 20 && r > b + 20) mat.color.setHex(c);
          }
        }
      }
    });
  } catch {}
}

function nullPowerOnCooldown(state){
  const m = state.monster; const p = m.selectedPower || 'red';
  if (p==='red') return m.corruptedCooldown || 0;
  if (p==='blue') return m.visionCorruptCooldown || 0;
  if (p==='purple') return m.powerCooldown || 0;
  if (p==='green') return m.trapCooldown || 0;
  if (p==='yellow') return m.overloadCooldown || 0;
  return 0;
}
function setNullPowerCooldown(state, secs){
  const m = state.monster; const p = m.selectedPower || 'red';
  if (p==='red') m.corruptedCooldown = secs;
  else if (p==='blue') m.visionCorruptCooldown = secs;
  else if (p==='purple') m.powerCooldown = secs;
  else if (p==='green') m.trapCooldown = secs;
  else if (p==='yellow') m.overloadCooldown = secs;
}

function useNullPower(state){
  const m = state.monster;
  if (state.preRoundActive) return;
  const p = m.selectedPower || 'red';
  const cd = nullPowerOnCooldown(state);
  if (cd > 0) { showBanner(`${powerName(p)} em recarga (${cd.toFixed(1)}s)`, true, 1.2); return; }
  if (m.carrying && (p==='red' || p==='purple')) { showBanner('Solte o sobrevivente antes de usar esse poder.', true, 1.2); return; }

  if (p === 'red') { activateCorrupted(state); return; }

  if (p === 'blue') {
    m.visionCorruptCooldown = 30;
    state.globalEyeTimer = 1.0;
    state.globalEyeWarnTimer = 6.0;
    state._eyeResolved = false;
    showBanner('VISÃO CORRUPTA! Se mexer, sua posicao sera revelada.', false, 2.5);
    audio.playEyeOpen();
    window.EFTN_NET?.send({ type:'event', event:{ kind:'power-used', power:'blue' } });
    return;
  }

  if (p === 'purple') {
    m.powerCooldown = 45;
    m.dashTimer = 8.0;
    m.dashStunTimer = 0;
    showBanner('DASH ABSOLUTO! Avanco brutal por 8s.', false, 2.0);
    audio.playDash();
    window.EFTN_NET?.send({ type:'event', event:{ kind:'power-used', power:'purple' } });
    return;
  }

  if (p === 'green') {
    m.trapCooldown = 40;
    state.traps.push({ x: m.x, z: m.z, r: 1.8, active:true, life: 120 });
    showBanner('PRISÃO ESMERALDA armada no chao.', true, 2.0);
    window.EFTN_NET?.send({ type:'event', event:{ kind:'power-used', power:'green' } });
    return;
  }

  if (p === 'yellow') {
    m.overloadCooldown = 55;
    state.overloadTimer = 5.0;
    for (const pc of state.map.computers) { pc.blockedFor = Math.max(pc.blockedFor || 0, 5.0); }
    showBanner('SOBRECARGA! Computadores bloqueados por 5s.', false, 2.5);
    audio.playError();
    window.EFTN_NET?.send({ type:'event', event:{ kind:'power-used', power:'yellow' } });
    return;
  }
}

function updateNullPowers(state, dt){
  const m = state.monster;
  m.corruptedCooldown = Math.max(0, (m.corruptedCooldown||0) - dt);
  m.visionCorruptCooldown = Math.max(0, (m.visionCorruptCooldown||0) - dt);
  m.powerCooldown = Math.max(0, (m.powerCooldown||0) - dt);
  m.trapCooldown = Math.max(0, (m.trapCooldown||0) - dt);
  m.overloadCooldown = Math.max(0, (m.overloadCooldown||0) - dt);
  m.dashStunTimer = Math.max(0, (m.dashStunTimer||0) - dt);
  state.globalEyeTimer = Math.max(0, (state.globalEyeTimer||0) - dt);
  state.globalEyeWarnTimer = Math.max(0, (state.globalEyeWarnTimer||0) - dt);
  state.overloadTimer = Math.max(0, (state.overloadTimer||0) - dt);

  for (const pc of state.map.computers) {
    if (pc.blockedFor > 0) pc.blockedFor = Math.max(0, pc.blockedFor - dt);
  }

  if (m.dashTimer > 0 && m.dashStunTimer <= 0) {
    m.dashTimer = Math.max(0, m.dashTimer - dt);
    const speed = 16.0;
    const dx = Math.sin(m.yaw) * speed;
    const dz = Math.cos(m.yaw) * speed;
    const beforeX = m.x, beforeZ = m.z;
    moveEntity(m, dx, dz, dt, state.map.colliders, { ignoreInteriorWalls: false });
    const moved = Math.hypot(m.x - beforeX, m.z - beforeZ);
    if (moved < speed * dt * 0.25) {
      m.dashTimer = 0;
      m.dashStunTimer = 3.0;
      showBanner('Null bateu na parede e ficou tonto!', true, 2.0);
      audio.playError();
      audio.playStun();
      try {
        const impactX = m.x + Math.sin(m.yaw) * 1.5;
        const impactZ = m.z + Math.cos(m.yaw) * 1.5;
        const holeGeo = new THREE.CircleGeometry(0.75, 20);
        const holeMat = new THREE.MeshBasicMaterial({ color: 0x050505, side: THREE.DoubleSide });
        const hole = new THREE.Mesh(holeGeo, holeMat);
        hole.position.set(impactX, 1.4, impactZ);
        hole.rotation.y = m.yaw + Math.PI;
        state.map.scene.add(hole);
        const ring = new THREE.Mesh(new THREE.RingGeometry(0.75, 0.98, 20), new THREE.MeshBasicMaterial({ color: 0x4b5563, side: THREE.DoubleSide }));
        ring.position.copy(hole.position);
        ring.rotation.copy(hole.rotation);
        ring.position.y += 0.01;
        state.map.scene.add(ring);
        m.x = beforeX - Math.sin(m.yaw) * 0.35;
        m.z = beforeZ - Math.cos(m.yaw) * 0.35;
      } catch {}
    } else {
      const targets = (state.survivors && state.survivors.length ? state.survivors : [state.survivor]).filter(s=>s && !s.eliminated && !s.captured && !s.trappedCapsule && !s.safe);
      for (const sv of targets) {
        if (Math.hypot(sv.x - m.x, sv.z - m.z) <= 2.2) {
          sv.downed = true; sv.downedTimer = 15.0;
          m.carrying = true; m.carriedSurvivor = sv; sv.captured = true;
          m.dashTimer = 0;
          audio.playGrab();
          showBanner('Dash atingiu o sobrevivente! Null capturou.', false, 2.5);
          if (state.role === 'pvp-monster') window.EFTN_NET?.send({ type:'event', event:{ kind:'monster-grab', x: sv.x, y: sv.y, z: sv.z } });
          break;
        }
      }
    }
  }

  const targets = (state.survivors && state.survivors.length ? state.survivors : [state.survivor]).filter(s=>s && !s.eliminated && !s.safe);
  for (const trap of state.traps) {
    if (!trap.active) continue;
    trap.life -= dt; if (trap.life <= 0) { trap.active = false; continue; }
    for (const sv of targets) {
      if ((sv.trapImmuneTimer||0) > 0) continue;
      if (sv.captured || sv.trappedCapsule) continue;
      if (Math.hypot(sv.x - trap.x, sv.z - trap.z) <= trap.r) {
        trap.active = false;
        sv.trappedByRoot = 3.0;
        sv.trapImmuneTimer = 6.0;
        sv.vx = 0; sv.vz = 0;
        showBanner(`${sv.name || 'Sobrevivente'} pisou na Prisao Esmeralda!`, false, 2.0);
        if (state.role === 'monster' || state.role === 'pvp-monster') audio.playAlertPing();
        window.EFTN_NET?.send?.({ type:'event', event:{ kind:'trap-triggered', name: sv.name || 'Sobrevivente' } });
        break;
      }
    }
  }
  state.traps = (state.traps || []).filter(t=>t.active);

  for (const sv of (state.survivors && state.survivors.length ? state.survivors : [state.survivor])) {
    if (sv.trapImmuneTimer > 0) sv.trapImmuneTimer = Math.max(0, sv.trapImmuneTimer - dt);
    if (sv.trappedByRoot > 0) { sv.trappedByRoot = Math.max(0, sv.trappedByRoot - dt); sv.vx = 0; sv.vz = 0; }
  }

  if (state.globalEyeWarnTimer > 0) {
    if (state.globalEyeTimer <= 0 && !state._eyeResolved) {
      state._eyeResolved = true;
      for (const sv of targets) {
        const moving = Math.hypot(sv.vx||0, sv.vz||0) > 0.25;
        const doingPc = !!(state.hacking && state.hacking.isHacking && sv.isPlayer);
        if (moving || doingPc) {
          state.visionRevealTimer = 5.0;
          state.visionRevealTarget = sv;
          state.alerts.push({ x: sv.x, y: 2.5, z: sv.z, label: `VISÃO CORRUPTA: ${sv.name || 'Sobrevivente'}`, timer: 5.0 });
          showBanner(`Visao Corrupta revelou ${sv.name || 'um sobrevivente'}!`, false, 2.5);
          audio.playAlertPing();
        }
      }
    }
  } else {
    state._eyeResolved = false;
  }
  if (state.visionRevealTimer > 0) {
    state.visionRevealTimer = Math.max(0, state.visionRevealTimer - dt);
  }

  applyNullPowerAura(state);
}

function setupPowerOverlay(state){
  const ov = document.getElementById('null-power-overlay');
  const timerEl = document.getElementById('null-power-timer');
  const pickedEl = document.getElementById('null-power-picked');
  if (!ov) { state.preRoundActive = false; return; }
  const isNull = (state.role === 'monster' || state.role === 'pvp-monster');
  const isSurv = (state.role === 'survivor' || state.role === 'pvp-survivor' || state.role === 'infinite');
  ov.classList.remove('hidden');
  state.preRoundActive = true;
  state.preRoundTimer = 10;
  const btns = Array.from(ov.querySelectorAll('.power-pick'));
  const setPicked = (p)=>{
    state.monster.selectedPower = p;
    const names = {red:'Corrupted (Vermelho)',blue:'Visao Corrupta (Azul)',purple:'Dash Absoluto (Roxo)',green:'Prisao Esmeralda (Verde)',yellow:'Sobrecarga (Amarelo)'};
    if (pickedEl) pickedEl.innerHTML = `Poder selecionado: <b style="color:#fff;">${names[p] || p}</b>`;
    btns.forEach(b=>{ b.style.outline = (b.dataset.power===p)?'3px solid #fff':'none'; b.style.opacity = (b.dataset.power===p)?'1':'0.75'; });
    applyNullPowerAura(state);
    if (state.role === 'pvp-monster') window.EFTN_NET?.send({ type:'event', event:{ kind:'power-selected', power:p } });
  };
  btns.forEach(b=>{
    b.onclick = null;
    b.disabled = !isNull;
    b.style.cursor = isNull ? 'pointer' : 'default';
    b.onclick = ()=>{ if (!isNull) return; setPicked(b.dataset.power); };
  });
  const isBotNull = (state.role === 'survivor' || state.role === 'infinite' || state.role === 'pvp-survivor');
  const pick = isBotNull ? (['red','blue','purple','green','yellow'][Math.floor(Math.random()*5)]) : (state.monster.selectedPower || 'red');
  setPicked(pick);
  if (timerEl) timerEl.textContent = isNull ? 'Escolha seu poder: 10s (depois voce sera teleportado para o mapa)' : 'Null esta escolhendo um poder... 10s';
  if (isSurv) {
    if (pickedEl) pickedEl.innerHTML = 'Aguarde... o Null esta escolhendo o poder.';
  }
}

function updatePowerOverlay(state, dt){
  if (!state.preRoundActive) return;
  state.preRoundTimer = Math.max(0, state.preRoundTimer - dt);
  const ov = document.getElementById('null-power-overlay');
  const timerEl = document.getElementById('null-power-timer');
  const isNull = (state.role === 'monster' || state.role === 'pvp-monster');
  if (timerEl) timerEl.textContent = isNull ? `Escolha seu poder: ${Math.ceil(state.preRoundTimer)}s (depois voce sera teleportado para o mapa)` : `Null esta escolhendo um poder... ${Math.ceil(state.preRoundTimer)}s`;
  if (state.preRoundTimer <= 0) {
    state.preRoundActive = false;
    if (ov) ov.classList.add('hidden');
    applyNullPowerAura(state);
    showBanner(isNull ? `Poder escolhido: ${powerName(state.monster.selectedPower)}. Cace!` : 'O Null entrou no mapa!', isNull ? false : true, 3.0);
  }
}

// PvP (WebSocket) - MVP
let _netLastSend = 0;
window.addEventListener('eftn-start-pvp', (e) => {
  const role = e.detail?.role || 'survivor';
  audio.init(); enterFullscreenAndLockKeys();
  createMatch(role === 'monster' ? 'pvp-monster' : 'pvp-survivor');
});

window.addEventListener('eftn-net-message', (e) => {
  const msg = e.detail;
  if (!game || !game.active || !msg) return;
  if (msg.type === 'state' && msg.state) {
    const s = msg.state;
    if (game.role === 'pvp-survivor') {
      if (s.monster) Object.assign(game.monster, s.monster);
    } else if (game.role === 'pvp-monster') {
      if (s.survivor) {
        const keep = { hitsTaken: game.survivor.hitsTaken, downed: game.survivor.downed, downedTimer: game.survivor.downedTimer, captured: game.survivor.captured, trappedCapsule: game.survivor.trappedCapsule, capsuleId: game.survivor.capsuleId, hpTime: game.survivor.hpTime, eliminated: game.survivor.eliminated, safe: game.survivor.safe, escaped: game.survivor.escaped };
        if (game.monster.carrying || game.survivor.captured || game.survivor.trappedCapsule) {
          keep.x = game.survivor.x; keep.y = game.survivor.y; keep.z = game.survivor.z; keep.yaw = game.survivor.yaw;
        }
        Object.assign(game.survivor, s.survivor, keep);
      }
      if (typeof s.completedCount === 'number') game.completedCount = s.completedCount;
    }
  }
  if (msg.type === 'event' && msg.event) {
    const ev = msg.event;
    if (ev.kind === 'pc-completed' && game.role === 'pvp-monster') {
      const pc = game.map.computers.find(p=>p.id===ev.pcId);
      if (pc && !pc.completed) { pc.completed = true; pc.progress = pc.duration; onComputerCompleted(game, pc); }
    }
    if (ev.kind === 'power-selected') {
      game.monster.selectedPower = ev.power || 'red';
      applyNullPowerAura(game);
    }
    if (ev.kind === 'power-used') {
      if (ev.power === 'blue') { game.globalEyeWarnTimer = 6.0; game.globalEyeTimer = 1.0; game._eyeResolved = false; showBanner('VISÃO CORRUPTA! Pare por 1s ou sera revelado!', false, 2.5); audio.playAlertPing(); }
      if (ev.power === 'yellow') { game.overloadTimer = 5.0; for (const pc of game.map.computers) pc.blockedFor = Math.max(pc.blockedFor||0,5.0); showBanner('SOBRECARGA! Computadores bloqueados por 5s.', false, 2.5); }
      if (ev.power === 'purple') { showBanner('Null usou Dash Absoluto!', false, 2.0); audio.playDash(); }
      if (ev.power === 'green') { showBanner('Null armou uma Prisao Esmeralda!', false, 2.0); }
    }
    if (ev.kind === 'trap-triggered') {
      showBanner(`${ev.name || 'Sobrevivente'} pisou na Prisao Esmeralda!`, false, 2.0);
      audio.playAlertPing();
    }
    if (ev.kind === 'pc-failed' && (game.role === 'monster' || game.role === 'pvp-monster')) {
      showBanner(`ALERTA! Sobrevivente errou puzzle no ${ev.pcName || 'PC'}!`, false, 4.0);
      audio.playAlertPing();
      if (typeof ev.x === 'number') {
        game.alerts.push({ x: ev.x, y: 2.5, z: ev.z, label: `ALERTA! Erro no ${ev.pcName||'PC'}`, timer: 6.5 });
        game.nullAI.notifyAt(ev.x, ev.z);
      }
    }
    if (game.role === 'pvp-survivor') {
      const s = game.survivor;
      if (ev.kind === 'monster-hit') {
        s.hitsTaken = ev.hitsTaken ?? s.hitsTaken;
        s.downed = !!ev.downed;
        s.downedTimer = ev.downedTimer ?? s.downedTimer;
        s.invulnTimer = Math.max(s.invulnTimer || 0, 0.8);
        showBanner(ev.downed ? 'Voce foi derrubado por Null!' : 'Null te acertou!', false, 2.2);
        if (ev.downed) { s.crouching = false; s.crouchToggle = false; }
      }
      if (ev.kind === 'monster-grab') {
        s.captured = true; s.downed = false; s.carryingBy = 'null';
        s.x = ev.x ?? s.x; s.y = ev.y ?? s.y; s.z = ev.z ?? s.z;
        showBanner('Null te capturou!', false, 2.0);
      }
      if (ev.kind === 'monster-carry') {
        if (s.captured) { s.x = ev.x ?? s.x; s.y = ev.y ?? s.y; s.z = ev.z ?? s.z; s.yaw = ev.yaw ?? s.yaw; }
      }
      if (ev.kind === 'monster-deposit') {
        s.captured = false; s.trappedCapsule = true; s.capsuleId = ev.capsuleId;
        s.hpTime = ev.hpTime ?? 30; s.eliminated = false; s.downed = false;
        s.x = ev.x ?? s.x; s.y = 0; s.z = ev.z ?? s.z;
        showBanner('Voce foi colocado na capsula!', false, 3.0);
      }
      if (ev.kind === 'monster-drop') {
        s.captured = false; s.y = 0; s.carryingBy = null;
      }
    }
    if (ev.kind === 'match-end') {
      if (game.active) endMatch(game, !!ev.youWon, ev.title || 'Partida encerrada', ev.desc || '');
    }
  }
});

requestAnimationFrame(animate);
