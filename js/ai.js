import { hasLineOfSight, MONSTER_PROFILE, SURVIVOR_PROFILE } from './physics.js';

// IA do Null (monstro) e do Sobrevivente (bot)
// - Null patrulha, investiga PCs errados, persegue e captura
// - Sobrevivente explora, hackeia, foge quando visto, se esconde, usa dutos agachado

function lerpAngle(current, target, maxStep) {
  let diff = ((target - current + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  if (Math.abs(diff) <= maxStep) return target;
  return current + Math.sign(diff) * maxStep;
}

function shuffleArr(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function isPointInFrontFOV(observerX, observerZ, observerYaw, targetX, targetZ, cosHalfAngle = 0.5) {
  const dx = targetX - observerX;
  const dz = targetZ - observerZ;
  const dist = Math.hypot(dx, dz);
  if (dist < 0.05) return true;
  const fx = Math.sin(observerYaw);
  const fz = Math.cos(observerYaw);
  return (dx / dist) * fx + (dz / dist) * fz >= cosHalfAngle;
}

function autoOpenNearbyDoors(map, ex, ez) {
  for (const d of map.interactiveDoors) {
    if (!d.isOpen && Math.hypot(d.x - ex, d.z - ez) <= 2.8) {
      map.toggleInteractiveDoor(d);
    }
  }
}

function clampToWorld(v, maxAbs = 92) {
  return Math.max(-maxAbs, Math.min(maxAbs, v));
}

export class NullAI {
  constructor(map) {
    this.map = map;
    this.state = 'patrol'; // 'patrol' | 'investigate' | 'chase' | 'carry'
    this.path = [];
    this.pathIdx = 0;
    this.lastGoal = null;
    this.chaseRepathTimer = 0;

    this.sectorRoute = shuffleArr([
      { x: -34, z: -34 },
      { x: 34, z: -34 },
      { x: 34, z: 34 },
      { x: -34, z: 34 },
      { x: -64, z: -34 },
      { x: 34, z: -64 },
      { x: -34, z: 64 },
      { x: 64, z: 34 },
      { x: 0, z: 0 },
      { x: 0, z: -78 },
      { x: 0, z: 78 },
      { x: -78, z: 0 },
      { x: 78, z: 0 },
      { x: -70, z: -70 },
      { x: 70, z: 70 },
      { x: -70, z: 70 },
      { x: 70, z: -70 },
    ]);
    this.sectorIdx = 0;
    this.patrolTarget = null;
    this.alertTarget = null;
    this.lastKnownSurvivor = null;
    this.memoryTimer = 0;
    this.stuckTimer = 0;
    this.stuckCount = 0;
    this.forceNavTimer = 0;
    this.ignoreSurvivorTimer = 0;
    this.lastProgressX = null;
    this.lastProgressZ = null;
    this.progressCheckTimer = 0;
    this.suspectedLocker = null;
    this.investigateCooldown = 0;
  }

  notifyAt(x, z) {
    if (this.investigateCooldown > 0 && this.alertTarget &&
        Math.hypot(this.alertTarget.x - x, this.alertTarget.z - z) < 4) {
      return;
    }
    this.alertTarget = { x, z };
    if (this.state !== 'carry') {
      this.state = 'investigate';
      this.path = [];
      this.lastGoal = null;
      this.stuckCount = 0;
    }
  }

  onDepositSurvivor(cap) {
    this.state = 'patrol';
    this.lastKnownSurvivor = null;
    this.memoryTimer = 0;
    this.alertTarget = null;
    this.suspectedLocker = null;
    this.path = [];
    this.lastGoal = null;
    this.stuckCount = 0;
    this.patrolTarget = this._pickDistantPatrolTarget(cap.x, cap.z, 40);
  }

  onSurvivorEscapedCapsule() {
    this.state = 'patrol';
    this.lastKnownSurvivor = null;
    this.memoryTimer = 0;
    this.alertTarget = null;
    this.ignoreSurvivorTimer = 4.5;
    this.path = [];
    this.lastGoal = null;
    this.stuckCount = 0;
  }

  _pickDistantPatrolTarget(fromX, fromZ, minDist) {
    const far = this.sectorRoute.filter((p) => Math.hypot(p.x - fromX, p.z - fromZ) >= minDist);
    if (far.length > 0) {
      return far[Math.floor(Math.random() * far.length)];
    }
    return this._advanceSectorTarget(fromX, fromZ);
  }

  _advanceSectorTarget(curX = 0, curZ = 0) {
    for (let tries = 0; tries < this.sectorRoute.length; tries++) {
      const pt = this.sectorRoute[this.sectorIdx % this.sectorRoute.length];
      this.sectorIdx = (this.sectorIdx + 1) % this.sectorRoute.length;
      if (Math.hypot(pt.x - curX, pt.z - curZ) > 18) {
        return { x: pt.x, z: pt.z };
      }
    }
    const pt = this.sectorRoute[this.sectorIdx % this.sectorRoute.length];
    this.sectorIdx = (this.sectorIdx + 1) % this.sectorRoute.length;
    return { x: pt.x, z: pt.z };
  }

  _findNearestCapsule(x, z) {
    let best = null;
    let bestD = Infinity;
    for (const c of this.map.capsules) {
      if (c.occupied) continue;
      const d = Math.hypot(c.x - x, c.z - z);
      if (d < bestD) {
        bestD = d;
        best = c;
      }
    }
    return best;
  }

  update(dt, monster, survivor, actions) {
    if (survivor.escaped) {
      return { moveX: 0, moveZ: 0, sprinting: false, jump: false };
    }

    if (this.ignoreSurvivorTimer > 0) this.ignoreSurvivorTimer = Math.max(0, this.ignoreSurvivorTimer - dt);
    if (this.investigateCooldown > 0) this.investigateCooldown = Math.max(0, this.investigateCooldown - dt);
    if (this.forceNavTimer > 0) this.forceNavTimer -= dt;
    if (this.chaseRepathTimer > 0) this.chaseRepathTimer -= dt;

    autoOpenNearbyDoors(this.map, monster.x, monster.z);

    const distToSurv = Math.hypot(survivor.x - monster.x, survivor.z - monster.z);
    const sightRange = survivor.crouching ? 18 : 30;
    const inFov = isPointInFrontFOV(monster.x, monster.z, monster.yaw, survivor.x, survivor.z, 0.5);

    const canSee =
      !survivor.captured &&
      !survivor.trappedCapsule &&
      !survivor.inLocker &&
      this.ignoreSurvivorTimer <= 0 &&
      inFov &&
      distToSurv < sightRange &&
      hasLineOfSight(
        monster.x,
        monster.y + 1.65,
        monster.z,
        survivor.x,
        survivor.y + (survivor.crouching ? 0.7 : 1.3),
        survivor.z,
        this.map.colliders
      );

    // Se Null viu o player entrar no armario, suspeita desse armario
    if (!canSee && survivor.inLocker && this.memoryTimer > 1.5 && distToSurv < 16) {
      this.suspectedLocker = survivor.inLocker;
    } else if (!survivor.inLocker && this.suspectedLocker) {
      // sobrevivente saiu antes de Null checar
      this.suspectedLocker = null;
    }

    if (canSee) {
      this.lastKnownSurvivor = { x: survivor.x, z: survivor.z };
      this.memoryTimer = 3.5;
      this.suspectedLocker = null;
    } else if (this.memoryTimer > 0) {
      this.memoryTimer -= dt;
    }

    // Decisao de estado
    if (survivor.trappedCapsule) {
      this.state = 'patrol';
    } else if (monster.carrying) {
      this.state = 'carry';
    } else if (this.suspectedLocker && survivor.inLocker) {
      this.state = 'investigate';
      if (Math.hypot(this.suspectedLocker.x - monster.x, this.suspectedLocker.z - monster.z) <= 2.6) {
        actions.tryCheckLocker(this.suspectedLocker);
        this.suspectedLocker = null;
        this.path = [];
        this.lastGoal = null;
      }
    } else if (this.suspectedLocker && !survivor.inLocker) {
      this.suspectedLocker = null;
    } else if (survivor.downed && !survivor.captured) {
      if (canSee || distToSurv < 5.5) {
        this.state = 'chase';
        if (distToSurv <= 2.4 && (survivor.invulnTimer || 0) <= 0) {
          actions.tryGrab();
        }
      }
    } else if (canSee || (this.memoryTimer > 0 && this.ignoreSurvivorTimer <= 0)) {
      this.state = 'chase';
      this.alertTarget = null;
      if (distToSurv <= 2.25 && monster.attackCooldown <= 0 && (survivor.invulnTimer || 0) <= 0) {
        actions.tryAttack();
      }
    } else if (this.alertTarget) {
      this.state = 'investigate';
      if (Math.hypot(this.alertTarget.x - monster.x, this.alertTarget.z - monster.z) < 3.6) {
        // Chegou ao PC errado: limpa alerta e segue para outro setor distante
        this.alertTarget = null;
        this.investigateCooldown = 2.5;
        this.state = 'patrol';
        this.patrolTarget = this._pickDistantPatrolTarget(monster.x, monster.z, 45);
        this.path = [];
        this.lastGoal = null;
        this.stuckCount = 0;
      }
    } else {
      this.state = 'patrol';
    }

    let goal = null;
    let sprinting = false;

    if (this.state === 'carry') {
      const cap = this._findNearestCapsule(monster.x, monster.z);
      if (!cap) {
        // sem capsula livre: patrulha esperando
        this.state = 'patrol';
        this.patrolTarget = this._pickDistantPatrolTarget(monster.x, monster.z, 30);
        goal = this.patrolTarget;
        sprinting = false;
      } else {
        goal = { x: cap.x, z: cap.z };
        sprinting = true;
        if (Math.hypot(cap.x - monster.x, cap.z - monster.z) <= 2.8) {
          actions.tryDeposit(cap);
        }
      }
    } else if (this.state === 'chase') {
      goal = canSee
        ? { x: survivor.x, z: survivor.z }
        : this.lastKnownSurvivor || { x: survivor.x, z: survivor.z };
      sprinting = !survivor.downed;
    } else if (this.state === 'investigate') {
      if (this.suspectedLocker) {
        goal = { x: this.suspectedLocker.exitX, z: this.suspectedLocker.exitZ };
      } else if (this.alertTarget) {
        goal = this.alertTarget;
      }
      sprinting = true;
    } else {
      if (
        !this.patrolTarget ||
        Math.hypot(this.patrolTarget.x - monster.x, this.patrolTarget.z - monster.z) < 3.2
      ) {
        this.patrolTarget = this._advanceSectorTarget(monster.x, monster.z);
        this.path = [];
        this.lastGoal = null;
      }
      goal = this.patrolTarget;
      sprinting = false;
    }

    if (!goal) {
      return { moveX: 0, moveZ: 0, sprinting: false, jump: false };
    }

    const goalMoved =
      !this.lastGoal || Math.hypot(goal.x - this.lastGoal.x, goal.z - this.lastGoal.z) > 3.5;

    // Em chase com visao direta, segue direto (sem pathfinding travando)
    if (this.state === 'chase' && canSee && this.forceNavTimer <= 0) {
      this.path = [{ x: goal.x, z: goal.z, edgeType: 'normal', door: null }];
      this.pathIdx = 0;
      this.lastGoal = { x: goal.x, z: goal.z };
    } else if (this.path.length === 0 || goalMoved || (this.state === 'chase' && this.chaseRepathTimer <= 0) || (this.forceNavTimer <= 0 && this.stuckCount >= 2)) {
      this.path = this.map.findPath(monster.x, monster.z, goal.x, goal.z, false);
      this.pathIdx = 0;
      this.lastGoal = { x: goal.x, z: goal.z };
      this.chaseRepathTimer = this.state === 'chase' ? 0.65 : 1.2;
    }

    // Deteccao de travamento suave (evita loop anda/para/volta)
    if (this.lastProgressX === null) {
      this.lastProgressX = monster.x;
      this.lastProgressZ = monster.z;
    }
    this.progressCheckTimer += dt;
    if (this.progressCheckTimer >= 0.8) {
      const distMoved = Math.hypot(monster.x - this.lastProgressX, monster.z - this.lastProgressZ);
      this.lastProgressX = monster.x;
      this.lastProgressZ = monster.z;
      this.progressCheckTimer = 0;
      if (distMoved < 0.28) {
        this.stuckCount += 1;
        this.forceNavTimer = 1.2;
        if (this.stuckCount >= 2) {
          // preso: tenta desvio e nao insiste no caminho bloqueado
          const detourCandidates = (this.map.navNodes || []).filter(n => {
            const d = Math.hypot(n.x - monster.x, n.z - monster.z);
            return d > 6 && d < 30;
          });
          const detour = detourCandidates.length ? detourCandidates[Math.floor(Math.random() * detourCandidates.length)] : null;

          if (this.state === 'investigate') {
            this.alertTarget = null;
            this.investigateCooldown = 3.0;
            this.state = 'patrol';
          }
          if (this.state === 'patrol') {
            this.patrolTarget = detour ? { x: detour.x, z: detour.z } : this._pickDistantPatrolTarget(monster.x, monster.z, 35);
            goal = this.patrolTarget;
          } else if (this.state === 'chase' && !canSee) {
            this.memoryTimer = 0;
            this.state = 'patrol';
            this.patrolTarget = detour ? { x: detour.x, z: detour.z } : this._pickDistantPatrolTarget(monster.x, monster.z, 35);
            goal = this.patrolTarget;
          } else if (detour) {
            goal = { x: detour.x, z: detour.z };
          }
          this.path = this.map.findPath(monster.x, monster.z, goal.x, goal.z, false);
          this.pathIdx = 0;
          this.lastGoal = { x: goal.x, z: goal.z };
          this.stuckCount = 0;
          this.progressCheckTimer = 0;
        }
      } else {
        this.stuckCount = 0;
      }
    }

    let moveX = 0;
    let moveZ = 0;
    if (this.path.length > 0) {
      while (
        this.pathIdx < this.path.length - 1 &&
        Math.hypot(this.path[this.pathIdx].x - monster.x, this.path[this.pathIdx].z - monster.z) < 1.8
      ) {
        this.pathIdx++;
      }
      const wp = this.path[Math.min(this.pathIdx, this.path.length - 1)];
      const dx = wp.x - monster.x;
      const dz = wp.z - monster.z;
      const len = Math.hypot(dx, dz);
      if (len > 0.12) {
        const speed =
          (sprinting ? MONSTER_PROFILE.sprintSpeed : MONSTER_PROFILE.walkSpeed) *
          (monster.carrying ? MONSTER_PROFILE.carrySpeedMult : 1);
        moveX = (dx / len) * speed;
        moveZ = (dz / len) * speed;
        monster.yaw = lerpAngle(monster.yaw, Math.atan2(dx, dz), dt * 7.5);
      } else if (this.state === 'patrol' && this.patrolTarget && Math.hypot(this.patrolTarget.x - monster.x, this.patrolTarget.z - monster.z) < 3.5) {
        this.patrolTarget = this._advanceSectorTarget(monster.x, monster.z);
        this.path = [];
      }
    }

    return { moveX, moveZ, sprinting, jump: false };
  }
}


export class SurvivorBotAI {
  constructor(map) {
    this.map = map;
    this.state = 'explore'; // 'explore' | 'seek_pc' | 'hacking' | 'flee' | 'sneak' | 'hide' | 'escape'
    this.discoveredPCs = new Set();
    this.targetPC = null;
    this.searchRoute = shuffleArr([
      { x: 0, z: 0 },
      { x: -34, z: -34 },
      { x: 34, z: -34 },
      { x: -34, z: 34 },
      { x: 34, z: 34 },
      { x: -64, z: -34 },
      { x: 34, z: -64 },
      { x: -34, z: 64 },
      { x: 64, z: 34 },
      { x: -16, z: -56 },
      { x: 56, z: 16 },
      { x: -70, z: 0 },
      { x: 70, z: 0 },
      { x: 0, z: -78 },
      { x: 0, z: 78 },
      { x: -80, z: -70 },
      { x: 80, z: 70 },
      { x: -80, z: 70 },
      { x: 80, z: -70 },
    ]);
    this.searchIdx = 0;
    this.exploreTarget = null;
    this.path = [];
    this.pathIdx = 0;
    this.lastGoal = null;
    this.fleeGoal = null;
    this.fleeRepathTimer = 0;
    this.puzzleTimer = 5.5;
    this.panicTimer = 0;
    this.hideTimer = 0;
    this.targetLocker = null;
    this.lastProgressX = null;
    this.lastProgressZ = null;
    this.progressCheckTimer = 0;
    this.jumpCooldown = 0;
    this.stuckCount = 0;
    this.sneakGoal = null;
    this.sneakRepathTimer = 0;
  }

  onHit() {
    this.panicTimer = 3.2;
    this.path = [];
    this.lastGoal = null;
    this.stuckCount = 0;
  }

  _scanForNearbyPCs(sx, sz) {
    for (const pc of this.map.computers) {
      if (pc.completed || this.discoveredPCs.has(pc.id)) continue;
      const d = Math.hypot(pc.x - sx, pc.z - sz);
      if (
        d <= 14 ||
        (d <= 26 && hasLineOfSight(sx, 1.35, sz, pc.x, 1.2, pc.z, this.map.colliders))
      ) {
        this.discoveredPCs.add(pc.id);
      }
    }
  }

  _pickDiscoveredPC(sx, sz) {
    const remaining = this.map.computers.filter(
      (c) => !c.completed && this.discoveredPCs.has(c.id)
    );
    if (remaining.length === 0) return null;
    let best = remaining[0];
    let bestScore = Infinity;
    for (const c of remaining) {
      const d = Math.hypot(c.x - sx, c.z - sz);
      const score = d - c.progress * 0.45;
      if (score < bestScore) {
        bestScore = score;
        best = c;
      }
    }
    return best;
  }

  _advanceExploreTarget(sx, sz) {
    for (let i = 0; i < this.searchRoute.length; i++) {
      const pt = this.searchRoute[this.searchIdx % this.searchRoute.length];
      this.searchIdx = (this.searchIdx + 1) % this.searchRoute.length;
      if (Math.hypot(pt.x - sx, pt.z - sz) > 12) {
        return { x: pt.x, z: pt.z };
      }
    }
    const pt = this.searchRoute[this.searchIdx % this.searchRoute.length];
    this.searchIdx = (this.searchIdx + 1) % this.searchRoute.length;
    return { x: pt.x, z: pt.z };
  }

  _pickFleeGoal(sx, sz, mx, mz) {
    let best = this.map.navNodes[0];
    let bestScore = -Infinity;
    const monsterYawAway = Math.atan2(sx - mx, sz - mz);
    for (const n of this.map.navNodes) {
      const distFromMonster = Math.hypot(n.x - mx, n.z - mz);
      const distFromSelf = Math.hypot(n.x - sx, n.z - sz);
      if (distFromSelf < 6) continue;
      // favorece nos longe do monstro, atras do sobrevivente relativo ao monstro, e rotas por portas/cantos
      const awayDot = Math.cos(Math.atan2(n.x - sx, n.z - sz) - monsterYawAway);
      const score = distFromMonster * 1.4 - distFromSelf * 0.35 + awayDot * 6 + Math.random() * 5;
      if (score > bestScore) {
        bestScore = score;
        best = n;
      }
    }
    return { x: best.x, z: best.z };
  }

  _pickSneakGoal(sx, sz, mx, mz) {
    // tenta contornar o monstro: escolhe ponto que mantem distancia e evita estar na frente do olhar do monstro
    let best = null;
    let bestScore = -Infinity;
    for (const n of this.map.navNodes) {
      const dSelf = Math.hypot(n.x - sx, n.z - sz);
      const dMon = Math.hypot(n.x - mx, n.z - mz);
      if (dSelf < 5 || dSelf > 55) continue;
      if (dMon < 14) continue;
      // penaliza se estiver no FOV do monstro
      const inFront = isPointInFrontFOV(mx, mz, Math.atan2(sx - mx, sz - mz), n.x, n.z, 0.35);
      const score = dMon - dSelf * 0.25 + (inFront ? -12 : 8) + Math.random() * 4;
      if (score > bestScore) {
        bestScore = score;
        best = n;
      }
    }
    if (best) return { x: best.x, z: best.z };
    return this._pickFleeGoal(sx, sz, mx, mz);
  }

  _findNearbyLocker(sx, sz, maxDist = 16) {
    let best = null;
    let bestD = maxDist;
    for (const l of this.map.lockers) {
      if (l.occupied) continue;
      const d = Math.hypot(l.exitX - sx, l.exitZ - sz);
      if (d < bestD) {
        bestD = d;
        best = l;
      }
    }
    return best;
  }

  _hasLowBarrierAhead(x, z, yaw) {
    const fx = Math.sin(yaw);
    const fz = Math.cos(yaw);
    const probeX = x + fx * 1.1;
    const probeZ = z + fz * 1.1;
    for (const c of this.map.colliders) {
      if (!c.solid) continue;
      if (c.maxY <= 0.95 && probeX >= c.minX - 0.35 && probeX <= c.maxX + 0.35 && probeZ >= c.minZ - 0.35 && probeZ <= c.maxZ + 0.35) {
        return true;
      }
    }
    return false;
  }

  update(dt, survivor, monster, nowSec, callbacks) {
    if (survivor.captured || survivor.trappedCapsule || survivor.escaped) {
      return { moveX: 0, moveZ: 0, crouch: false, jump: false, hackingPC: null };
    }

    if (this.jumpCooldown > 0) this.jumpCooldown -= dt;
    if (this.panicTimer > 0) this.panicTimer -= dt;
    if (this.fleeRepathTimer > 0) this.fleeRepathTimer -= dt;
    if (this.sneakRepathTimer > 0) this.sneakRepathTimer -= dt;

    autoOpenNearbyDoors(this.map, survivor.x, survivor.z);

    // Se estiver escondido dentro de um armario, espera Null se afastar
    if (survivor.inLocker) {
      this.hideTimer -= dt;
      const distM = Math.hypot(monster.x - survivor.x, monster.z - survivor.z);
      const monsterClose = distM < 18;
      if (this.hideTimer <= 0 && !monsterClose) {
        callbacks.onBotToggleLocker?.(survivor.inLocker);
        this.targetLocker = null;
        this.path = [];
        this.lastGoal = null;
      }
      return { moveX: 0, moveZ: 0, crouch: false, jump: false, hackingPC: null };
    }

    if (survivor.downed) {
      const dx = survivor.x - monster.x;
      const dz = survivor.z - monster.z;
      const len = Math.max(0.01, Math.hypot(dx, dz));
      survivor.yaw = Math.atan2(dx, dz);
      return {
        moveX: (dx / len) * SURVIVOR_PROFILE.downedSpeed,
        moveZ: (dz / len) * SURVIVOR_PROFILE.downedSpeed,
        crouch: false,
        jump: false,
        hackingPC: null,
      };
    }

    this._scanForNearbyPCs(survivor.x, survivor.z);

    const distMonster = Math.hypot(monster.x - survivor.x, monster.z - survivor.z);
    const botHasLOS =
      distMonster < 40 &&
      hasLineOfSight(survivor.x, 1.4, survivor.z, monster.x, 1.6, monster.z, this.map.colliders);

    // O monstro esta olhando para o bot? (cone frontal de Null + linha de visao)
    const monsterSeesBot =
      botHasLOS &&
      distMonster < 32 &&
      isPointInFrontFOV(monster.x, monster.z, monster.yaw, survivor.x, survivor.z, 0.42);

    const openDoors = this.map.doors.filter((d) => d.isOpen);

    // 1. Se percebeu que o monstro viu ele: FOGE!
    if (monsterSeesBot || distMonster < 10 || this.panicTimer > 0) {
      this.state = 'flee';
      this.targetLocker = null;
      if (!this.fleeGoal || this.fleeRepathTimer <= 0 || Math.hypot(this.fleeGoal.x - monster.x, this.fleeGoal.z - monster.z) < 16) {
        this.fleeGoal = this._pickFleeGoal(survivor.x, survivor.z, monster.x, monster.z);
        this.fleeRepathTimer = 1.4;
        this.path = [];
        this.lastGoal = null;
      }
    } else if (botHasLOS && distMonster < 30 && !monsterSeesBot) {
      // 2. Monstro perto mas NAO olhando: tenta passar agachado / se esconder sem ser visto
      if (!this.targetLocker && Math.random() < 0.03) {
        this.targetLocker = this._findNearbyLocker(survivor.x, survivor.z, 18);
      }
      if (this.targetLocker && !this.targetLocker.occupied) {
        this.state = 'hide';
        if (Math.hypot(this.targetLocker.exitX - survivor.x, this.targetLocker.exitZ - survivor.z) <= 2.2) {
          callbacks.onBotToggleLocker?.(this.targetLocker);
          this.hideTimer = 5.0 + Math.random() * 2.5;
          this.targetLocker = null;
          this.path = [];
          this.lastGoal = null;
          return { moveX: 0, moveZ: 0, crouch: false, jump: false, hackingPC: null };
        }
      } else {
        this.state = 'sneak';
        if (!this.sneakGoal || this.sneakRepathTimer <= 0) {
          this.sneakGoal = this._pickSneakGoal(survivor.x, survivor.z, monster.x, monster.z);
          this.sneakRepathTimer = 1.8;
          this.path = [];
          this.lastGoal = null;
        }
      }
    } else if (openDoors.length > 0 && !monsterSeesBot) {
      this.state = 'escape';
      this.targetLocker = null;
    } else {
      this.targetLocker = null;
      if (!this.targetPC || this.targetPC.completed) {
        this.targetPC = this._pickDiscoveredPC(survivor.x, survivor.z);
        this.path = [];
        this.lastGoal = null;
      }

      if (this.targetPC) {
        const dPC = Math.hypot(this.targetPC.x - survivor.x, this.targetPC.z - survivor.z);
        this.state = dPC <= 2.8 ? 'hacking' : 'seek_pc';
      } else {
        this.state = 'explore';
      }
    }

    // Hackear computador (35s) com erro periodico
    if (this.state === 'hacking' && this.targetPC) {
      const pc = this.targetPC;
      const dx = pc.x - survivor.x;
      const dz = pc.z - survivor.z;
      survivor.yaw = Math.atan2(dx, dz);

      if (nowSec >= pc.lockedUntil) {
        pc.progress = Math.min(pc.duration, pc.progress + dt);
        this.puzzleTimer -= dt;
        if (this.puzzleTimer <= 0 && pc.progress < pc.duration - 2.0) {
          this.puzzleTimer = 5.5 + Math.random() * 2.5;
          if (Math.random() < 0.30) {
            pc.progress = Math.max(0, pc.progress - 3.0);
            pc.lockedUntil = nowSec + 1.5;
            pc.alertTimer = 5.0;
            callbacks.onBotPuzzleFail?.(pc);
          }
        }
        if (pc.progress >= pc.duration) {
          pc.completed = true;
          callbacks.onBotCompletePC?.(pc);
        }
      }
      return { moveX: 0, moveZ: 0, crouch: true, jump: false, hackingPC: pc };
    }

    let goal = null;
    if (this.state === 'flee') {
      goal = this.fleeGoal;
    } else if (this.state === 'hide' && this.targetLocker) {
      goal = { x: this.targetLocker.exitX, z: this.targetLocker.exitZ };
    } else if (this.state === 'sneak') {
      goal = this.sneakGoal || this.exploreTarget || { x: 0, z: 0 };
    } else if (this.state === 'escape' && openDoors.length > 0) {
      let bestDoor = openDoors[0];
      let bestD = Infinity;
      for (const d of openDoors) {
        const dist = Math.hypot(d.x - survivor.x, d.z - survivor.z);
        if (dist < bestD) {
          bestD = dist;
          bestDoor = d;
        }
      }
      const ox = bestDoor.axis === 'EW' ? bestDoor.x + bestDoor.escapeSign * 5.0 : bestDoor.x;
      const oz = bestDoor.axis === 'NS' ? bestDoor.z + bestDoor.escapeSign * 5.0 : bestDoor.z;
      goal = { x: ox, z: oz };
    } else if (this.state === 'seek_pc' && this.targetPC) {
      goal = { x: this.targetPC.x, z: this.targetPC.z };
    } else {
      // Explore: anda pelos setores procurando PCs
      if (
        !this.exploreTarget ||
        Math.hypot(this.exploreTarget.x - survivor.x, this.exploreTarget.z - survivor.z) < 3.5
      ) {
        this.exploreTarget = this._advanceExploreTarget(survivor.x, survivor.z);
        this.path = [];
        this.lastGoal = null;
      }
      goal = this.exploreTarget;
    }

    if (!goal) {
      return { moveX: 0, moveZ: 0, crouch: false, jump: false, hackingPC: null };
    }

    const goalMoved =
      !this.lastGoal || Math.hypot(goal.x - this.lastGoal.x, goal.z - this.lastGoal.z) > 3.5;

    if (this.path.length === 0 || goalMoved) {
      this.path = this.map.findPath(survivor.x, survivor.z, goal.x, goal.z, true);
      this.pathIdx = 0;
      this.lastGoal = { x: goal.x, z: goal.z };
    }

    // Deteccao de travamento suave (corrige loop no spawn / anda-para-anda)
    if (this.lastProgressX === null) {
      this.lastProgressX = survivor.x;
      this.lastProgressZ = survivor.z;
    }
    this.progressCheckTimer += dt;
    if (this.progressCheckTimer >= 0.8) {
      const distMoved = Math.hypot(survivor.x - this.lastProgressX, survivor.z - this.lastProgressZ);
      this.lastProgressX = survivor.x;
      this.lastProgressZ = survivor.z;
      this.progressCheckTimer = 0;
      if (distMoved < 0.25) {
        this.stuckCount += 1;
        if (this.stuckCount >= 2) {
          // preso: escolhe desvio e nao insiste no caminho bloqueado
          const detourCandidates = (this.map.navNodes || []).filter(n => {
            const d = Math.hypot(n.x - survivor.x, n.z - survivor.z);
            return d > 6 && d < 28;
          });
          const detour = detourCandidates.length ? detourCandidates[Math.floor(Math.random() * detourCandidates.length)] : null;

          if (this.state === 'explore' || this.state === 'seek_pc') {
            this.exploreTarget = detour ? { x: detour.x, z: detour.z } : this._advanceExploreTarget(survivor.x, survivor.z);
            goal = this.exploreTarget;
            this.targetPC = null;
          } else if (this.state === 'flee') {
            this.fleeGoal = detour ? { x: detour.x, z: detour.z } : this._pickFleeGoal(survivor.x, survivor.z, monster.x, monster.z);
            goal = this.fleeGoal;
          } else if (this.state === 'sneak') {
            this.sneakGoal = detour ? { x: detour.x, z: detour.z } : this._pickSneakGoal(survivor.x, survivor.z, monster.x, monster.z);
            goal = this.sneakGoal;
          } else if (this.state === 'hide') {
            this.targetLocker = null;
            this.state = 'flee';
            this.fleeGoal = detour ? { x: detour.x, z: detour.z } : this._pickFleeGoal(survivor.x, survivor.z, monster.x, monster.z);
            goal = this.fleeGoal;
          } else if (this.state === 'escape') {
            // tenta outro ponto antes de ir pra porta
            if (detour) {
              this.exploreTarget = { x: detour.x, z: detour.z };
              goal = this.exploreTarget;
            }
          }
          this.path = this.map.findPath(survivor.x, survivor.z, goal.x, goal.z, true);
          this.pathIdx = 0;
          this.lastGoal = { x: goal.x, z: goal.z };
          this.stuckCount = 0;
          this.progressCheckTimer = 0;
        }
      } else {
        this.stuckCount = 0;
      }
    }

    let moveX = 0;
    let moveZ = 0;
    let wantsCrouch = this.state === 'sneak' || this.state === 'hide';
    let wantsJump = false;

    if (this.path.length > 0) {
      while (
        this.pathIdx < this.path.length - 1 &&
        Math.hypot(this.path[this.pathIdx].x - survivor.x, this.path[this.pathIdx].z - survivor.z) < 1.6
      ) {
        this.pathIdx++;
      }
      const wp = this.path[Math.min(this.pathIdx, this.path.length - 1)];
      const nextWp = this.path[Math.min(this.pathIdx + 1, this.path.length - 1)];
      const next2 = this.path[Math.min(this.pathIdx + 2, this.path.length - 1)];
      if (wp.edgeType === 'crouch' || (nextWp && nextWp.edgeType === 'crouch') || (next2 && next2.edgeType === 'crouch')) wantsCrouch = true;
      // se alvo/rota está perto de duto (entrada baixa), agacha preventivamente
      for (const duct of (this.map.ducts || [])) {
        const nearA = Math.hypot(duct.x1 - survivor.x, duct.z1 - survivor.z) < 3.0;
        const nearB = Math.hypot(duct.x2 - survivor.x, duct.z2 - survivor.z) < 3.0;
        const nearWpA = Math.hypot(duct.x1 - wp.x, duct.z1 - wp.z) < 2.5 || Math.hypot(duct.x2 - wp.x, duct.z2 - wp.z) < 2.5;
        const nearNextA = nextWp && (Math.hypot(duct.x1 - nextWp.x, duct.z1 - nextWp.z) < 2.5 || Math.hypot(duct.x2 - nextWp.x, duct.z2 - nextWp.z) < 2.5);
        // dentro do corredor do duto
        const minX = Math.min(duct.x1, duct.x2) - 1.5, maxX = Math.max(duct.x1, duct.x2) + 1.5;
        const minZ = Math.min(duct.z1, duct.z2) - 1.5, maxZ = Math.max(duct.z1, duct.z2) + 1.5;
        const inside = survivor.x >= minX && survivor.x <= maxX && survivor.z >= minZ && survivor.z <= maxZ;
        if (inside || ((nearA || nearB) && (nearWpA || nearNextA || Math.hypot(wp.x - survivor.x, wp.z - survivor.z) < 8))) {
          wantsCrouch = true; break;
        }
      }

      const dx = wp.x - survivor.x;
      const dz = wp.z - survivor.z;
      const len = Math.hypot(dx, dz);
      if (len > 0.12) {
        const baseSpeed = wantsCrouch
          ? SURVIVOR_PROFILE.crouchSpeed
          : SURVIVOR_PROFILE.walkSpeed * (this.state === 'flee' || this.panicTimer > 0 ? 1.18 : 1.0);
        moveX = (dx / len) * baseSpeed;
        moveZ = (dz / len) * baseSpeed;
        survivor.yaw = lerpAngle(survivor.yaw, Math.atan2(dx, dz), dt * 9.0);

        if (!wantsCrouch && this.jumpCooldown <= 0 && survivor.grounded && this._hasLowBarrierAhead(survivor.x, survivor.z, survivor.yaw)) {
          wantsJump = true;
          this.jumpCooldown = 0.85;
        }
      } else if (this.state === 'explore' && this.exploreTarget) {
        // chegou
        this.exploreTarget = this._advanceExploreTarget(survivor.x, survivor.z);
        this.path = [];
        this.lastGoal = null;
      }
    }

    // Se estiver fugindo e o monstro estiver muito perto, tenta pular obstaculos tambem
    if (this.state === 'flee' && !wantsCrouch && this.jumpCooldown <= 0 && survivor.grounded && this._hasLowBarrierAhead(survivor.x, survivor.z, survivor.yaw)) {
      wantsJump = true;
      this.jumpCooldown = 0.85;
    }

    return { moveX, moveZ, crouch: wantsCrouch, jump: wantsJump, hackingPC: null };
  }
}
