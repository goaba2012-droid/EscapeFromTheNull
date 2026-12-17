import * as THREE from '../vendor/three.module.js';
import { hasLineOfSight } from './physics.js';

// Cidade Abandonada expandida (156x156):
// - 8 prédios entráveis com portas interativas [E], armários para se esconder [E],
//   passagens de agachar e barreiras para pular
// - 4 dutos metálicos reais de ventilação conectando prédios (uso exclusivo agachado)
// - 6 computadores sorteados entre 12 locais e 4 cápsulas entre 8 locais
// - Portas de saída nos eixos N/S ou L/O (5º PC abre Porta 1, 6º PC abre Porta 2)

function createAsphaltTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#191d24';
  ctx.fillRect(0, 0, 256, 256);

  for (let i = 0; i < 1800; i++) {
    const x = Math.random() * 256;
    const y = Math.random() * 256;
    const v = 20 + Math.floor(Math.random() * 24);
    ctx.fillStyle = `rgb(${v},${v + 2},${v + 5})`;
    ctx.fillRect(x, y, 2, 2);
  }
  ctx.strokeStyle = 'rgba(8, 10, 14, 0.75)';
  ctx.lineWidth = 1.5;
  for (let c = 0; c < 6; c++) {
    ctx.beginPath();
    let cx = Math.random() * 256;
    let cy = Math.random() * 256;
    ctx.moveTo(cx, cy);
    for (let s = 0; s < 5; s++) {
      cx += (Math.random() - 0.5) * 45;
      cy += (Math.random() - 0.5) * 45;
      ctx.lineTo(cx, cy);
    }
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(42, 42);
  return tex;
}

function createBrickWallTexture(baseHex = '#2c313b', accentHex = '#21252d') {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = accentHex;
  ctx.fillRect(0, 0, 256, 256);

  const rows = 16;
  const cols = 8;
  const rh = 256 / rows;
  const cw = 256 / cols;
  for (let r = 0; r < rows; r++) {
    const offset = (r % 2) * (cw * 0.5);
    for (let c = -1; c <= cols; c++) {
      ctx.fillStyle = baseHex;
      ctx.fillRect(c * cw + offset + 2, r * rh + 2, cw - 4, rh - 4);
      if (Math.random() < 0.25) {
        ctx.fillStyle = 'rgba(0,0,0,0.22)';
        ctx.fillRect(c * cw + offset + 2, r * rh + 2, cw - 4, rh - 4);
      }
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 2);
  return tex;
}

function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export class AbandonedCityMap {
  constructor(scene) {
    this.scene = scene;
    this.colliders = [];
    this.computers = [];
    this.capsules = [];
    this.doors = []; // Portas de saída principais (5º e 6º PC)
    this.interactiveDoors = []; // Portas internas abertas com [E]
    this.lockers = []; // Armários para se esconder [E]
    this.ducts = []; // Dutos de ventilação agachados
    this.navNodes = [];
    this.flickerLights = [];
    this.escapeZones = [];
    this.spawnPoints = null;

    this.doorsAxis = Math.random() < 0.5 ? 'NS' : 'EW';
    this.skyVariant = Math.floor(Math.random() * 3);

    this._materials = {
      wall: new THREE.MeshStandardMaterial({
        map: createBrickWallTexture('#313642', '#1c2028'),
        roughness: 0.9,
      }),
      wallAlt: new THREE.MeshStandardMaterial({
        map: createBrickWallTexture('#3c3332', '#211c1c'),
        roughness: 0.9,
      }),
      wallSlate: new THREE.MeshStandardMaterial({
        map: createBrickWallTexture('#2b383b', '#172022'),
        roughness: 0.9,
      }),
      darkConcrete: new THREE.MeshStandardMaterial({
        map: createBrickWallTexture('#242831', '#14171d'),
        roughness: 0.92,
      }),
      shutter: new THREE.MeshStandardMaterial({
        color: 0x4b5563,
        metalness: 0.65,
        roughness: 0.45,
      }),
      ductMetal: new THREE.MeshStandardMaterial({
        color: 0x334155,
        metalness: 0.75,
        roughness: 0.35,
      }),
      interiorDoor: new THREE.MeshStandardMaterial({
        color: 0x7c2d12,
        roughness: 0.7,
        metalness: 0.2,
      }),
      lockerBody: new THREE.MeshStandardMaterial({
        color: 0x1e293b,
        metalness: 0.6,
        roughness: 0.45,
      }),
      barrierStripe: new THREE.MeshStandardMaterial({
        color: 0xd99b26,
        emissive: 0x3a2400,
        roughness: 0.6,
      }),
      roof: new THREE.MeshStandardMaterial({
        color: 0x161920,
        roughness: 0.95,
      }),
      metal: new THREE.MeshStandardMaterial({
        color: 0x3b4252,
        metalness: 0.7,
        roughness: 0.4,
      }),
      rustCar: new THREE.MeshStandardMaterial({
        color: 0x5c2c24,
        metalness: 0.4,
        roughness: 0.65,
      }),
      glass: new THREE.MeshPhysicalMaterial({
        color: 0x5eead4,
        transparent: true,
        opacity: 0.32,
        roughness: 0.1,
        metalness: 0.1,
      }),
    };

    this._buildingConfigs = [];
    this._jumpLinks = [];
    this._crouchLinks = [];
    this._build();
  }

  _addBox(x, y, z, w, h, d, material, options = {}) {
    const {
      solid = true,
      blocksSight = true,
      tag = 'wall',
      castShadow = false,
      receiveShadow = true,
    } = options;

    const geo = new THREE.BoxGeometry(w, h, d);
    const mesh = new THREE.Mesh(geo, material);
    mesh.position.set(x, y + h * 0.5, z);
    mesh.castShadow = castShadow;
    mesh.receiveShadow = receiveShadow;
    this.scene.add(mesh);

    const collider = {
      minX: x - w * 0.5,
      maxX: x + w * 0.5,
      minY: y,
      maxY: y + h,
      minZ: z - d * 0.5,
      maxZ: z + d * 0.5,
      solid,
      blocksSight,
      tag,
      mesh,
    };
    if (solid) {
      this.colliders.push(collider);
    }
    return collider;
  }

  _addJumpObstacle(x, z, w, d, h = 0.84, label = 'jump') {
    this._addBox(x, 0, z, w, h - 0.12, d, this._materials.darkConcrete, {
      tag: label,
      blocksSight: false,
    });
    this._addBox(x, h - 0.12, z, w + 0.02, 0.12, d + 0.02, this._materials.barrierStripe, {
      tag: label,
      blocksSight: false,
    });
  }

  _addCrouchShutter(x, z, w, d, wallHeight = 3.2, clearance = 1.24) {
    this._addBox(x, clearance, z, w, wallHeight - clearance, d, this._materials.shutter, {
      tag: 'crouch_shutter',
      blocksSight: true,
    });
    const trim = new THREE.Mesh(
      new THREE.BoxGeometry(w + 0.04, 0.08, d + 0.04),
      new THREE.MeshStandardMaterial({
        color: 0x38bdf8,
        emissive: 0x0c4a6e,
        roughness: 0.4,
      })
    );
    trim.position.set(x, clearance + 0.04, z);
    this.scene.add(trim);
  }

  _addInteractiveDoor(x, z, horizontal, sideKey) {
    // Porta articulada que abre/fecha com [E]
    const w = horizontal ? 3.8 : 0.32;
    const d = horizontal ? 0.32 : 3.8;
    const h = 2.95;

    // Batentes laterais
    if (horizontal) {
      this._addBox(x - 2.05, 0, z, 0.3, 3.1, 0.85, this._materials.metal);
      this._addBox(x + 2.05, 0, z, 0.3, 3.1, 0.85, this._materials.metal);
    } else {
      this._addBox(x, 0, z - 2.05, 0.85, 3.1, 0.3, this._materials.metal);
      this._addBox(x, 0, z + 2.05, 0.85, 3.1, 0.3, this._materials.metal);
    }

    const pivot = new THREE.Group();
    const hingeX = horizontal ? x - 1.9 : x;
    const hingeZ = horizontal ? z : z - 1.9;
    pivot.position.set(hingeX, 0, hingeZ);

    const panel = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), this._materials.interiorDoor);
    panel.position.set(horizontal ? 1.9 : 0, h * 0.5, horizontal ? 0 : 1.9);
    pivot.add(panel);

    const handleMat = new THREE.MeshBasicMaterial({ color: 0xfbbf24 });
    const handle = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.12, 0.45), handleMat);
    handle.position.set(horizontal ? 3.3 : 0, 1.35, horizontal ? 0 : 3.3);
    pivot.add(handle);

    this.scene.add(pivot);

    // Colisor quando fechada
    const collider = {
      minX: x - w * 0.5,
      maxX: x + w * 0.5,
      minY: 0,
      maxY: h,
      minZ: z - d * 0.5,
      maxZ: z + d * 0.5,
      solid: true,
      blocksSight: true,
      tag: 'interactive_door',
    };
    this.colliders.push(collider);

    const startOpen = Math.random() < 0.25;
    if (startOpen) {
      pivot.rotation.y = Math.PI * 0.5;
      collider.solid = false;
      collider.blocksSight = false;
    }

    const doorObj = {
      id: this.interactiveDoors.length + 1,
      x,
      z,
      horizontal,
      sideKey,
      isOpen: startOpen,
      animProgress: startOpen ? 1 : 0,
      pivot,
      collider,
    };
    this.interactiveDoors.push(doorObj);
    return doorObj;
  }

  toggleInteractiveDoor(door) {
    door.isOpen = !door.isOpen;
    door.collider.solid = !door.isOpen;
    door.collider.blocksSight = !door.isOpen;
  }

  _addLocker(x, z, facingYaw) {
    // Armário metálico para o sobrevivente se esconder com [E]
    const body = this._addBox(x, 0, z, 1.05, 2.2, 1.05, this._materials.lockerBody, {
      tag: 'locker',
      blocksSight: true,
    });

    const fx = Math.sin(facingYaw);
    const fz = Math.cos(facingYaw);

    // Frestas frontais visuais
    const slitMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8 });
    const slit = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.08, 0.06), slitMat);
    slit.position.set(x + fx * 0.54, 1.65, z + fz * 0.54);
    slit.rotation.y = facingYaw;
    this.scene.add(slit);

    const locker = {
      id: this.lockers.length + 1,
      x,
      z,
      exitX: x + fx * 1.45,
      exitZ: z + fz * 1.45,
      facingYaw,
      occupied: false,
      collider: body,
      slitMat,
    };
    this.lockers.push(locker);
    return locker;
  }

  _addDuctTunnel(x1, z1, x2, z2, horizontal) {
    // Duto metálico real para rastejar agachado (vão livre de 1.24m)
    const len = horizontal ? Math.abs(x2 - x1) : Math.abs(z2 - z1);
    const cx = (x1 + x2) * 0.5;
    const cz = (z1 + z2) * 0.5;
    const clearance = 1.24;
    const tunnelWidth = 2.2;
    const wallT = 0.25;

    if (horizontal) {
      // Paredes laterais (Norte e Sul do duto) e teto
      this._addBox(cx, 0, cz - tunnelWidth * 0.5 - wallT * 0.5, len, 1.65, wallT, this._materials.ductMetal, { tag: 'duct_wall' });
      this._addBox(cx, 0, cz + tunnelWidth * 0.5 + wallT * 0.5, len, 1.65, wallT, this._materials.ductMetal, { tag: 'duct_wall' });
      this._addBox(cx, clearance, cz, len, 0.4, tunnelWidth + wallT * 2, this._materials.ductMetal, { tag: 'duct_ceiling' });
    } else {
      // Paredes laterais (Oeste e Leste do duto) e teto
      this._addBox(cx - tunnelWidth * 0.5 - wallT * 0.5, 0, cz, wallT, 1.65, len, this._materials.ductMetal, { tag: 'duct_wall' });
      this._addBox(cx + tunnelWidth * 0.5 + wallT * 0.5, 0, cz, wallT, 1.65, len, this._materials.ductMetal, { tag: 'duct_wall' });
      this._addBox(cx, clearance, cz, tunnelWidth + wallT * 2, 0.4, len, this._materials.ductMetal, { tag: 'duct_ceiling' });
    }

    // Iluminação interna amarela/âmbar nos dutos
    const light = new THREE.PointLight(0xf59e0b, 1.2, 11);
    light.position.set(cx, 0.9, cz);
    this.scene.add(light);

    const stripMat = new THREE.MeshBasicMaterial({ color: 0xf59e0b });
    for (const [ex, ez] of [[x1, z1], [x2, z2]]) {
      const marker = new THREE.Mesh(
        new THREE.BoxGeometry(horizontal ? 0.14 : 1.6, 0.08, horizontal ? 1.6 : 0.14),
        stripMat
      );
      marker.position.set(ex, clearance + 0.04, ez);
      this.scene.add(marker);
    }

    this.ducts.push({ x1, z1, x2, z2, cx, cz, horizontal });
  }

  _build() {
    this._buildAtmosphereAndGround();
    this._buildPerimeterWallsAndDoors();
    this._buildCityBlocks();
    this._buildDucts();
    this._buildOuterSheds();
    this._buildExtraDucts();
    this._buildCentralPlazaAndProps();
    this._buildStreetLights();
    this._buildComputers();
    this._buildCapsules();
    this._buildLockers();
    this._buildSafeHouse();
    this._buildNavGraph();
    this._buildSpawns();
  }

  _buildAtmosphereAndGround() {
    const skyColors = [0x05070c, 0x050b09, 0x090a10];
    const fogColors = [0x060911, 0x06100d, 0x0c0e16];
    const moonColors = [0x7c96c8, 0x6ee7b7, 0x94a3b8];

    this.scene.background = new THREE.Color(skyColors[this.skyVariant]);
    this.scene.fog = new THREE.FogExp2(fogColors[this.skyVariant], 0.0165);

    const ambient = new THREE.AmbientLight(0x2d3c59, 0.95);
    this.scene.add(ambient);

    const moonLight = new THREE.DirectionalLight(moonColors[this.skyVariant], 0.9);
    moonLight.position.set(-36, 56, -28);
    this.scene.add(moonLight);

    const moon = new THREE.Mesh(
      new THREE.SphereGeometry(5.5, 16, 16),
      new THREE.MeshBasicMaterial({ color: 0xcbd5e1 })
    );
    moon.position.set(-85, 92, -80);
    this.scene.add(moon);

    const groundMat = new THREE.MeshStandardMaterial({
      map: createAsphaltTexture(),
      roughness: 0.92,
      metalness: 0.08,
    });
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(230, 230), groundMat);
    ground.rotation.x = -Math.PI * 0.5;
    ground.receiveShadow = true;
    this.scene.add(ground);

    const lineMat = new THREE.MeshStandardMaterial({ color: 0x9ca3af, roughness: 0.8 });
    for (let i = -70; i <= 70; i += 6) {
      if (Math.abs(i) < 9) continue;
      const dashNS = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.02, 2.5), lineMat);
      dashNS.position.set(0, 0.01, i);
      this.scene.add(dashNS);

      const dashEW = new THREE.Mesh(new THREE.BoxGeometry(2.5, 0.02, 0.24), lineMat);
      dashEW.position.set(i, 0.01, 0);
      this.scene.add(dashEW);
    }

    const skylineMat = new THREE.MeshBasicMaterial({ color: 0x0b0f18 });
    const skylineCoords = [
      [-120, -110, 24, 52, 18],
      [-55, -122, 22, 38, 16],
      [55, -122, 24, 54, 18],
      [122, -85, 20, 42, 22],
      [122, 35, 18, 50, 22],
      [118, 110, 24, 36, 20],
      [-118, 80, 20, 44, 20],
      [-45, 122, 22, 40, 18],
      [45, 122, 20, 52, 18],
      [0, -126, 28, 30, 14],
      [0, 126, 28, 30, 14],
      [-126, 0, 18, 34, 28],
      [126, 0, 18, 34, 28],
    ];
    for (const [sx, sz, sw, sh, sd] of skylineCoords) {
      const b = new THREE.Mesh(new THREE.BoxGeometry(sw, sh, sd), skylineMat);
      b.position.set(sx, sh * 0.5, sz);
      this.scene.add(b);
    }
  }

  _buildPerimeterWallsAndDoors() {
    const H = 7.5;
    const swap = Math.random() < 0.5;
    const P = 97.5; // mapa maior (195x195)

    if (this.doorsAxis === 'NS') {
      this._addBox(-P, 0, 0, 2, H, P * 2 + 2, this._materials.darkConcrete, { tag: 'perimeter' });
      this._addBox(P, 0, 0, 2, H, P * 2 + 2, this._materials.darkConcrete, { tag: 'perimeter' });

      for (const zPos of [-P, P]) {
        this._addBox(-50.25, 0, zPos, 94.5, H, 2, this._materials.darkConcrete, { tag: 'perimeter' });
        this._addBox(50.25, 0, zPos, 94.5, H, 2, this._materials.darkConcrete, { tag: 'perimeter' });
        this._addBox(0, 3.6, zPos, 6, H - 3.6, 2, this._materials.darkConcrete, { tag: 'perimeter' });
      }

      const d1z = swap ? P : -P;
      const d2z = swap ? -P : P;
      const s1 = swap ? 1 : -1;
      const s2 = swap ? -1 : 1;

      this.doors.push(this._createExitDoor({ id: 1, name: swap ? 'Porta 1 (Saida Sul)' : 'Porta 1 (Saida Norte)', x: 0, z: d1z, axis: 'NS', unlockAt: 5, escapeSign: s1 }));
      this.doors.push(this._createExitDoor({ id: 2, name: swap ? 'Porta 2 (Saida Norte)' : 'Porta 2 (Saida Sul)', x: 0, z: d2z, axis: 'NS', unlockAt: 6, escapeSign: s2 }));

      this.escapeZones.push({ doorId: 1, minX: -4, maxX: 4, minZ: s1 < 0 ? -(P + 8) : P + 0.3, maxZ: s1 < 0 ? -(P + 0.3) : P + 8 });
      this.escapeZones.push({ doorId: 2, minX: -4, maxX: 4, minZ: s2 < 0 ? -(P + 8) : P + 0.3, maxZ: s2 < 0 ? -(P + 0.3) : P + 8 });
      this._addExtractionPad(0, -(P + 4), 8, 7);
      this._addExtractionPad(0, (P + 4), 8, 7);
    } else {
      this._addBox(0, 0, -P, P * 2 + 2, H, 2, this._materials.darkConcrete, { tag: 'perimeter' });
      this._addBox(0, 0, P, P * 2 + 2, H, 2, this._materials.darkConcrete, { tag: 'perimeter' });

      for (const xPos of [-P, P]) {
        this._addBox(xPos, 0, -50.25, 2, H, 94.5, this._materials.darkConcrete, { tag: 'perimeter' });
        this._addBox(xPos, 0, 50.25, 2, H, 94.5, this._materials.darkConcrete, { tag: 'perimeter' });
        this._addBox(xPos, 3.6, 0, 2, H - 3.6, 6, this._materials.darkConcrete, { tag: 'perimeter' });
      }

      const d1x = swap ? P : -P;
      const d2x = swap ? -P : P;
      const s1 = swap ? 1 : -1;
      const s2 = swap ? -1 : 1;

      this.doors.push(this._createExitDoor({ id: 1, name: swap ? 'Porta 1 (Saida Leste)' : 'Porta 1 (Saida Oeste)', x: d1x, z: 0, axis: 'EW', unlockAt: 5, escapeSign: s1 }));
      this.doors.push(this._createExitDoor({ id: 2, name: swap ? 'Porta 2 (Saida Oeste)' : 'Porta 2 (Saida Leste)', x: d2x, z: 0, axis: 'EW', unlockAt: 6, escapeSign: s2 }));

      this.escapeZones.push({ doorId: 1, minX: s1 < 0 ? -(P + 8) : P + 0.3, maxX: s1 < 0 ? -(P + 0.3) : P + 8, minZ: -4, maxZ: 4 });
      this.escapeZones.push({ doorId: 2, minX: s2 < 0 ? -(P + 8) : P + 0.3, maxX: s2 < 0 ? -(P + 0.3) : P + 8, minZ: -4, maxZ: 4 });
      this._addExtractionPad(-(P + 4), 0, 7, 8);
      this._addExtractionPad((P + 4), 0, 7, 8);
    }
  }

  _addExtractionPad(x, z, w, d) {
    const extMat = new THREE.MeshStandardMaterial({
      color: 0x064e3b,
      emissive: 0x022c22,
      roughness: 0.7,
    });
    const pad = new THREE.Mesh(new THREE.BoxGeometry(w, 0.1, d), extMat);
    pad.position.set(x, 0.05, z);
    this.scene.add(pad);
  }

  _createExitDoor({ id, name, x, z, axis, unlockAt, escapeSign }) {
    const doorMat = new THREE.MeshStandardMaterial({
      color: 0x374151,
      metalness: 0.75,
      roughness: 0.35,
    });
    const w = axis === 'NS' ? 5.8 : 0.8;
    const d = axis === 'NS' ? 0.8 : 5.8;
    const collider = this._addBox(x, 0, z, w, 3.6, d, doorMat, {
      tag: 'perimeter',
      blocksSight: true,
    });

    const signMat = new THREE.MeshBasicMaterial({ color: 0xef4444 });
    const signMesh = new THREE.Mesh(
      new THREE.BoxGeometry(axis === 'NS' ? 3.2 : 0.95, 0.45, axis === 'NS' ? 0.95 : 3.2),
      signMat
    );
    signMesh.position.set(x, 4.1, z);
    this.scene.add(signMesh);

    const light = new THREE.PointLight(0xef4444, 2.4, 18);
    light.position.set(
      axis === 'EW' ? x - escapeSign * 2.2 : x,
      4.0,
      axis === 'NS' ? z - escapeSign * 2.2 : z
    );
    this.scene.add(light);

    return {
      id,
      name,
      x,
      z,
      axis,
      unlockAt,
      isOpen: false,
      openProgress: 0,
      collider,
      mesh: collider.mesh,
      signMat,
      light,
      escapeSign,
    };
  }

  _buildBuilding(idx, cx, cz, halfSize, ductSide, wallMat) {
    // Prédio quadrado (halfSize=10 -> 20x20, ou halfSize=8 -> 16x16)
    // ductSide: lado reservado para boca do duto (vão 1.24m livre)
    // Os outros 3 lados recebem: 1 passagem aberta normal, 1 porta interativa [E], 1 persiana de agachar
    const H = 4.2;
    const T = 0.8;
    const doorW = 4.4;
    const fullLen = halfSize * 2;
    const segLen = (fullLen - doorW) * 0.5;
    const segOff = doorW * 0.5 + segLen * 0.5;

    const otherSides = shuffle(['N', 'S', 'E', 'W'].filter((s) => s !== ductSide));
    const openSide = otherSides[0];
    const doorSide = otherSides[1];
    const crouchSide = otherSides[2];

    const sides = [
      { key: 'N', x: cx, z: cz - halfSize, horiz: true },
      { key: 'S', x: cx, z: cz + halfSize, horiz: true },
      { key: 'W', x: cx - halfSize, z: cz, horiz: false },
      { key: 'E', x: cx + halfSize, z: cz, horiz: false },
    ];

    for (const s of sides) {
      if (s.horiz) {
        this._addBox(s.x - segOff, 0, s.z, segLen, H, T, wallMat);
        this._addBox(s.x + segOff, 0, s.z, segLen, H, T, wallMat);
        this._addBox(s.x, 3.1, s.z, doorW, H - 3.1, T, wallMat);

        if (s.key === ductSide) {
          // Boca do duto: fechada acima de 1.24m e laterais estreitas para encaixar duto de 2.2m
          this._addBox(s.x - 1.65, 0, s.z, 1.1, 3.1, T, wallMat);
          this._addBox(s.x + 1.65, 0, s.z, 1.1, 3.1, T, wallMat);
          this._addBox(s.x, 1.24, s.z, 2.2, 1.86, T, this._materials.ductMetal);
        } else if (s.key === crouchSide) {
          this._addCrouchShutter(s.x, s.z, doorW, T, 3.1, 1.24);
        } else if (s.key === doorSide) {
          this._addInteractiveDoor(s.x, s.z, true, s.key);
        }
      } else {
        this._addBox(s.x, 0, s.z - segOff, T, H, segLen, wallMat);
        this._addBox(s.x, 0, s.z + segOff, T, H, segLen, wallMat);
        this._addBox(s.x, 3.1, s.z, T, H - 3.1, doorW, wallMat);

        if (s.key === ductSide) {
          this._addBox(s.x, 0, s.z - 1.65, T, 3.1, 1.1, wallMat);
          this._addBox(s.x, 0, s.z + 1.65, T, 3.1, 1.1, wallMat);
          this._addBox(s.x, 1.24, s.z, T, 1.86, 2.2, this._materials.ductMetal);
        } else if (s.key === crouchSide) {
          this._addCrouchShutter(s.x, s.z, T, doorW, 3.1, 1.24);
        } else if (s.key === doorSide) {
          this._addInteractiveDoor(s.x, s.z, false, s.key);
        }
      }
    }

    // Teto com abertura central
    const roofW = fullLen + 0.6;
    const strip = halfSize * 0.72;
    if (idx % 2 === 0) {
      this._addBox(cx - halfSize * 0.62, H, cz, strip, 0.35, roofW, this._materials.roof, { blocksSight: false });
      this._addBox(cx + halfSize * 0.62, H, cz, strip, 0.35, roofW, this._materials.roof, { blocksSight: false });
    } else {
      this._addBox(cx, H, cz - halfSize * 0.62, roofW, 0.35, strip, this._materials.roof, { blocksSight: false });
      this._addBox(cx, H, cz + halfSize * 0.62, roofW, 0.35, strip, this._materials.roof, { blocksSight: false });
    }

    this._buildingConfigs.push({ idx, cx, cz, halfSize, openSide, doorSide, crouchSide, ductSide });
  }

  _buildCityBlocks() {
    // 4 Prédios de Quadrante (20x20) + 4 Prédios Externos (16x16) conectados por dutos
    const specs = [
      { cx: -34, cz: -34, half: 10, ductSide: 'W', mat: this._materials.wall },      // 0: Delegacia NW
      { cx: 34, cz: -34, half: 10, ductSide: 'N', mat: this._materials.wallAlt },    // 1: Hospital NE
      { cx: -34, cz: 34, half: 10, ductSide: 'S', mat: this._materials.wallSlate },  // 2: Oficina SW
      { cx: 34, cz: 34, half: 10, ductSide: 'E', mat: this._materials.wall },       // 3: Prédio SE
      { cx: -64, cz: -34, half: 8, ductSide: 'E', mat: this._materials.wallAlt },    // 4: Mercado Oeste
      { cx: 34, cz: -64, half: 8, ductSide: 'S', mat: this._materials.wallSlate },   // 5: Subestação Norte
      { cx: -34, cz: 64, half: 8, ductSide: 'N', mat: this._materials.wall },        // 6: Garagem Sul
      { cx: 64, cz: 34, half: 8, ductSide: 'W', mat: this._materials.wallAlt },      // 7: Estação Leste
    ];

    specs.forEach((s, i) => {
      this._buildBuilding(i, s.cx, s.cz, s.half, s.ductSide, s.mat);
    });

    // Barreiras puláveis estratégicas (com rotas livres ao redor)
    const jumpSlots = shuffle([
      { x: -16, z: -34, w: 0.85, d: 4.4 },
      { x: 16, z: 34, w: 0.85, d: 4.4 },
      { x: -34, z: 16, w: 4.4, d: 0.85 },
      { x: 34, z: -16, w: 4.4, d: 0.85 },
      { x: -51, z: 14, w: 0.85, d: 4.4 },
      { x: 51, z: -14, w: 0.85, d: 4.4 },
    ]);
    for (let i = 0; i < 4; i++) {
      const j = jumpSlots[i];
      this._addJumpObstacle(j.x, j.z, j.w, j.d, 0.84, 'jump_barrier');
    }
  }

  _buildDucts() {
    // 4 Dutos reais conectando cada prédio de quadrante ao seu prédio externo
    // Duto 0 (NW): x = -44..-56 em z = -34
    this._addDuctTunnel(-44, -34, -56, -34, true);
    // Duto 1 (NE): z = -44..-56 em x = 34
    this._addDuctTunnel(34, -44, 34, -56, false);
    // Duto 2 (SW): z = 44..56 em x = -34
    this._addDuctTunnel(-34, 44, -34, 56, false);
    // Duto 3 (SE): x = 44..56 em z = 34
    this._addDuctTunnel(44, 34, 56, 34, true);
  }

  _buildCentralPlazaAndProps() {
    const monX = Math.random() < 0.5 ? -2.8 : 2.8;
    this._addBox(monX, 0, 0, 2.2, 2.6, 2.2, this._materials.darkConcrete);

    // Arco de agachar na Praca Central (contornavel livremente pelos dois lados)
    const archZ = Math.random() < 0.5 ? 6.5 : -6.5;
    this._addBox(-3.4, 0, archZ, 1.0, 3.2, 1.2, this._materials.wall);
    this._addBox(3.4, 0, archZ, 1.0, 3.2, 1.2, this._materials.wall);
    this._addCrouchShutter(0, archZ, 5.8, 1.0, 3.2, 1.24);

    // Bancos pulaveis na praca
    this._addJumpObstacle(-monX * 2.1, -archZ, 3.4, 0.85, 0.78, 'jump_bench');

    // Coberturas/containers extras (mais rotas e esconderijos visuais)
    const coverBoxes = [
      [-20, -8, 2.2, 1.4, 1.2], [20, 8, 2.2, 1.4, 1.2],
      [-8, 20, 1.8, 1.3, 1.8], [8, -20, 1.8, 1.3, 1.8],
      [-52, 52, 2.6, 1.5, 1.4], [52, -52, 2.6, 1.5, 1.4],
      [-76, 24, 2.0, 1.2, 2.0], [76, -24, 2.0, 1.2, 2.0],
      [-24, 76, 2.0, 1.2, 2.0], [24, -76, 2.0, 1.2, 2.0],
      [-58, -58, 2.4, 1.6, 1.2], [58, 58, 2.4, 1.6, 1.2],
    ];
    for (const [cx, cz, w, h, d] of coverBoxes) {
      this._addBox(cx, 0, cz, w, h, d, this._materials.darkConcrete, { tag: 'cover_box', blocksSight: true });
    }

    // Caixas pequenas pulaveis extras
    this._addJumpObstacle(-40, 8, 1.6, 1.6, 0.84, 'jump_crate');
    this._addJumpObstacle(40, -8, 1.6, 1.6, 0.84, 'jump_crate');
    this._addJumpObstacle(8, 40, 1.6, 1.6, 0.84, 'jump_crate');
    this._addJumpObstacle(-8, -40, 1.6, 1.6, 0.84, 'jump_crate');

    // Carros abandonados sorteados nas avenidas largas
    const carSlots = shuffle([
      [-8, -24, 0],
      [8, 24, Math.PI * 0.5],
      [-26, -8, 0],
      [26, 8, 0],
      [-8, 52, Math.PI * 0.5],
      [8, -52, Math.PI * 0.5],
      [-52, 8, 0],
      [52, -8, 0],
      [-72, -20, 0],
      [72, 20, 0],
      [-20, 72, Math.PI * 0.5],
      [20, -72, Math.PI * 0.5],
    ]);
    for (let i = 0; i < 8; i++) {
      const [cx, cz, rot] = carSlots[i];
      this._buildAbandonedCar(cx, cz, rot);
    }
  }

  _buildAbandonedCar(x, z, rotY) {
    const isRotated = Math.abs(Math.sin(rotY)) > 0.5;
    const w = isRotated ? 2.1 : 4.2;
    const d = isRotated ? 4.2 : 2.1;

    this._addBox(x, 0, z, w, 0.82, d, this._materials.rustCar, {
      tag: 'car_body',
      blocksSight: false,
    });
    const cw = isRotated ? 1.8 : 2.1;
    const cd = isRotated ? 2.1 : 1.8;
    this._addBox(x, 0.82, z, cw, 0.75, cd, this._materials.metal, {
      tag: 'car_cabin',
      blocksSight: true,
    });
  }

  _buildStreetLights() {
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x1f2937, metalness: 0.7 });
    const bulbMat = new THREE.MeshBasicMaterial({ color: 0xfef08a });
    const positions = [
      [-10, -10],
      [10, 10],
      [-10, -54],
      [10, 54],
      [-54, 10],
      [54, -10],
      [-50, -50],
      [50, 50],
      [-80, -20],
      [80, 20],
      [-20, 80],
      [20, -80],
      [-80, 80],
      [80, -80],
    ];

    for (let i = 0; i < positions.length; i++) {
      const [lx, lz] = positions[i];
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.14, 5.2, 8), poleMat);
      pole.position.set(lx, 2.6, lz);
      this.scene.add(pole);

      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.22, 8, 8), bulbMat);
      bulb.position.set(lx, 5.2, lz);
      this.scene.add(bulb);

      const light = new THREE.PointLight(0xfde68a, 1.45, 22, 1.5);
      light.position.set(lx, 5.0, lz);
      this.scene.add(light);

      this.flickerLights.push({
        light,
        baseIntensity: 1.45,
        phase: i * 1.7 + Math.random(),
        flickers: Math.random() < 0.5,
      });
    }
  }

  _buildComputers() {
    const candidates = shuffle([
      { name: 'Praca Central (NE)', x: 5.5, z: -2.5 },
      { name: 'Praca Central (SW)', x: -5.5, z: 2.5 },
      { name: 'Delegacia (NW)', x: -34, z: -34 },
      { name: 'Hospital (NE)', x: 34, z: -34 },
      { name: 'Oficina (SW)', x: -34, z: 34 },
      { name: 'Predio Sul (SE)', x: 34, z: 34 },
      { name: 'Mercado Oeste', x: -64, z: -34 },
      { name: 'Subestacao Norte', x: 34, z: -64 },
      { name: 'Garagem Sul', x: -34, z: 64 },
      { name: 'Estacao Leste', x: 64, z: 34 },
      { name: 'Viaduto Norte-Oeste', x: -16, z: -56 },
      { name: 'Patio Leste-Sul', x: 56, z: 16 },
      { name: 'Galpao Oeste', x: -70, z: 0 },
      { name: 'Galpao Leste', x: 70, z: 0 },
      { name: 'Abrigo Norte', x: 0, z: -78 },
      { name: 'Abrigo Sul', x: 0, z: 78 },
    ]).slice(0, 6);

    candidates.forEach((s, index) => {
      const id = index + 1;
      const fullName = `PC #${id} - ${s.name}`;
      const deskCollider = this._addBox(s.x, 0, s.z, 1.3, 0.9, 0.9, this._materials.metal, {
        tag: `computer_${id}`,
        blocksSight: false,
      });

      const monitor = new THREE.Mesh(
        new THREE.BoxGeometry(0.9, 0.62, 0.12),
        new THREE.MeshStandardMaterial({
          color: 0x0f172a,
          emissive: 0x0284c7,
          emissiveIntensity: 0.9,
          roughness: 0.35,
          metalness: 0.25,
        })
      );
      monitor.position.set(s.x, 1.34, s.z);
      this.scene.add(monitor);

      // tela (glow)
      const screen = new THREE.Mesh(
        new THREE.BoxGeometry(0.78, 0.48, 0.03),
        new THREE.MeshStandardMaterial({ color: 0x05263a, emissive: 0x38bdf8, emissiveIntensity: 1.2, transparent:true, opacity:0.95 })
      );
      screen.position.set(s.x, 1.34, s.z + 0.06);
      this.scene.add(screen);

      // base/stand
      const stand = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.18, 0.12), this._materials.metal);
      stand.position.set(s.x, 1.0, s.z);
      this.scene.add(stand);
      const base = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.05, 0.28), this._materials.metal);
      base.position.set(s.x, 0.92, s.z);
      this.scene.add(base);

      // teclado
      const keyboard = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.05, 0.26), new THREE.MeshStandardMaterial({ color: 0x1f2937, roughness:0.7, metalness:0.2 }));
      keyboard.position.set(s.x, 0.93, s.z + 0.45);
      this.scene.add(keyboard);

      // torre
      const tower = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.55, 0.5), new THREE.MeshStandardMaterial({ color: 0x111827, roughness:0.6, metalness:0.3 }));
      tower.position.set(s.x - 0.72, 1.08, s.z - 0.05);
      this.scene.add(tower);

      const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 2.4, 6), this._materials.metal);
      mast.position.set(s.x + 0.45, 2.1, s.z);
      this.scene.add(mast);

      const beaconMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8 });
      const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.15, 10, 10), beaconMat);
      beacon.position.set(s.x + 0.45, 3.3, s.z);
      this.scene.add(beacon);

      const light = new THREE.PointLight(0x38bdf8, 1.8, 13);
      light.position.set(s.x, 2.0, s.z + 0.6);
      this.scene.add(light);

      this.computers.push({
        id,
        name: fullName,
        x: s.x,
        z: s.z,
        progress: 0,
        duration: 35,
        completed: false,
        lockedUntil: 0,
        alertTimer: 0,
        collider: deskCollider,
        monitorMat: monitor.material,
        beaconMat,
        light,
      });
    });
  }

  _buildCapsules() {
    const spots = shuffle([
      { name: 'Cápsula NW', x: -16, z: -16 },
      { name: 'Cápsula NE', x: 16, z: -16 },
      { name: 'Cápsula SW', x: -16, z: 16 },
      { name: 'Cápsula SE', x: 16, z: 16 },
      { name: 'Cápsula Oeste', x: -50, z: -18 },
      { name: 'Cápsula Leste', x: 50, z: 18 },
      { name: 'Cápsula Norte', x: 18, z: -50 },
      { name: 'Cápsula Sul', x: -18, z: 50 },
    ]).slice(0, 4);

    spots.forEach((sp, index) => {
      const id = index + 1;
      this._addBox(sp.x, 0, sp.z, 1.6, 0.25, 1.6, this._materials.metal, {
        tag: `capsule_base_${id}`,
        blocksSight: false,
      });

      const tube = new THREE.Mesh(
        new THREE.CylinderGeometry(0.68, 0.68, 2.35, 16, 1, true),
        this._materials.glass
      );
      tube.position.set(sp.x, 1.42, sp.z);
      this.scene.add(tube);

      const capTop = new THREE.Mesh(
        new THREE.CylinderGeometry(0.76, 0.76, 0.28, 16),
        this._materials.metal
      );
      capTop.position.set(sp.x, 2.7, sp.z);
      this.scene.add(capTop);

      const light = new THREE.PointLight(0x22d3ee, 1.7, 15);
      light.position.set(sp.x, 2.9, sp.z);
      this.scene.add(light);

      const beaconMat = new THREE.MeshBasicMaterial({ color: 0x22d3ee });
      const beacon = new THREE.Mesh(new THREE.OctahedronGeometry(0.22), beaconMat);
      beacon.position.set(sp.x, 3.25, sp.z);
      this.scene.add(beacon);

      this.capsules.push({
        id,
        name: sp.name,
        x: sp.x,
        z: sp.z,
        occupied: false,
        freezeProgress: 0,
        light,
        beaconMat,
        tube,
      });
    });
  }

  _buildLockers() {
    // Armarios para se esconder [E] (dentro de predios, galpoes e pontos externos)
    const lockerSpecs = [
      { x: -41.5, z: -41.5, yaw: Math.PI * 0.25 },
      { x: 41.5, z: -41.5, yaw: -Math.PI * 0.25 },
      { x: -41.5, z: 41.5, yaw: Math.PI * 0.75 },
      { x: 41.5, z: 41.5, yaw: -Math.PI * 0.75 },
      { x: -69.5, z: -39.5, yaw: Math.PI * 0.25 },
      { x: 39.5, z: -69.5, yaw: -Math.PI * 0.75 },
      { x: -39.5, z: 69.5, yaw: Math.PI * 0.25 },
      { x: 69.5, z: 39.5, yaw: -Math.PI * 0.75 },
      { x: 14, z: -14, yaw: -Math.PI * 0.75 },
      { x: -14, z: 14, yaw: Math.PI * 0.25 },
      // galpoes externos
      { x: -72.5, z: -2.5, yaw: Math.PI * 0.5 },
      { x: 72.5, z: 2.5, yaw: -Math.PI * 0.5 },
      { x: -2.5, z: -80.5, yaw: Math.PI },
      { x: 2.5, z: 80.5, yaw: 0 },
      // extras no mapa maior
      { x: -82, z: -60, yaw: Math.PI * 0.25 },
      { x: 82, z: 60, yaw: -Math.PI * 0.75 },
    ];
    for (const l of lockerSpecs) {
      this._addLocker(l.x, l.z, l.yaw);
    }
  }


  _buildOuterSheds() {
    // 4 galpoes/abrigos externos com porta [E], passagem agachada e esconderijo interno
    const sheds = [
      { cx: -70, cz: 0, openSide: 'E', doorSide: 'S', crouchSide: 'N', wall: this._materials.wallAlt },
      { cx: 70, cz: 0, openSide: 'W', doorSide: 'N', crouchSide: 'S', wall: this._materials.wallSlate },
      { cx: 0, cz: -78, openSide: 'S', doorSide: 'E', crouchSide: 'W', wall: this._materials.wall },
      { cx: 0, cz: 78, openSide: 'N', doorSide: 'W', crouchSide: 'E', wall: this._materials.wallAlt },
    ];

    for (let i = 0; i < sheds.length; i++) {
      const s = sheds[i];
      const half = 5;
      const H = 3.6;
      const T = 0.7;
      const doorW = 3.4;
      const fullLen = half * 2;
      const segLen = (fullLen - doorW) * 0.5;
      const segOff = doorW * 0.5 + segLen * 0.5;
      const sides = [
        { key: 'N', x: s.cx, z: s.cz - half, horiz: true },
        { key: 'S', x: s.cx, z: s.cz + half, horiz: true },
        { key: 'W', x: s.cx - half, z: s.cz, horiz: false },
        { key: 'E', x: s.cx + half, z: s.cz, horiz: false },
      ];
      for (const side of sides) {
        if (side.horiz) {
          this._addBox(side.x - segOff, 0, side.z, segLen, H, T, s.wall);
          this._addBox(side.x + segOff, 0, side.z, segLen, H, T, s.wall);
          this._addBox(side.x, 2.8, side.z, doorW, H - 2.8, T, s.wall);
          if (side.key === s.openSide) {
            // entrada aberta
          } else if (side.key === s.crouchSide) {
            this._addCrouchShutter(side.x, side.z, doorW, T, 2.8, 1.24);
          } else if (side.key === s.doorSide) {
            this._addInteractiveDoor(side.x, side.z, true, side.key);
          } else {
            this._addBox(side.x, 0, side.z, doorW, 2.8, T, s.wall);
          }
        } else {
          this._addBox(side.x, 0, side.z - segOff, T, H, segLen, s.wall);
          this._addBox(side.x, 0, side.z + segOff, T, H, segLen, s.wall);
          this._addBox(side.x, 2.8, side.z, T, H - 2.8, doorW, s.wall);
          if (side.key === s.openSide) {
            // entrada aberta
          } else if (side.key === s.crouchSide) {
            this._addCrouchShutter(side.x, side.z, T, doorW, 2.8, 1.24);
          } else if (side.key === s.doorSide) {
            this._addInteractiveDoor(side.x, side.z, false, side.key);
          } else {
            this._addBox(side.x, 0, side.z, T, 2.8, doorW, s.wall);
          }
        }
      }
      this._addBox(s.cx, H, s.cz, fullLen + 0.6, 0.3, fullLen + 0.6, this._materials.roof, { blocksSight: false });
      this._addBox(s.cx, 0, s.cz, 1.4, 0.9, 1.0, this._materials.metal, { tag: 'shed_table', blocksSight: false });

      this._buildingConfigs.push({
        idx: 100 + i,
        cx: s.cx,
        cz: s.cz,
        halfSize: half,
        openSide: s.openSide,
        doorSide: s.doorSide,
        crouchSide: s.crouchSide,
        ductSide: null,
        isShed: true,
      });
    }
  }

  _buildExtraDucts() {
    this._addDuctTunnel(-60, 0, -50, 0, true);
    this._addDuctTunnel(50, 0, 60, 0, true);
    this._addDuctTunnel(0, -68, 0, -58, false);
    this._addDuctTunnel(0, 58, 0, 68, false);
  }

  _buildSafeHouse() {
    // Casa segura para onde sobreviventes vao apos passar pela saida (modo infinito)
    const x = -88, z = 88;
    this.safeHouse = { x, z };
    const wall = this._materials.wallAlt;
    const h = 3.4;
    const t = 0.6;
    // paredes
    this._addBox(x - 4, 0, z, t, h, 8.6, wall);
    this._addBox(x + 4, 0, z, t, h, 8.6, wall);
    this._addBox(x, 0, z - 4, 8.6, h, t, wall);
    this._addBox(x, 0, z + 4, 8.6, h, t, wall);
    // teto
    this._addBox(x, h, z, 8.8, 0.3, 8.8, this._materials.roof, { blocksSight:false });
    // placa luminosa
    const sign = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.5, 0.2), new THREE.MeshBasicMaterial({ color: 0x22c55e }));
    sign.position.set(x, 2.4, z - 3.7);
    this.scene.add(sign);
    const light = new THREE.PointLight(0x86efac, 2.2, 18);
    light.position.set(x, 2.6, z);
    this.scene.add(light);
    // interior marker
    const floor = new THREE.Mesh(new THREE.BoxGeometry(6.8, 0.08, 6.8), new THREE.MeshStandardMaterial({ color: 0x14532d, roughness:0.9 }));
    floor.position.set(x, 0.04, z);
    this.scene.add(floor);
  }
  _buildNavGraph() {
    const nodes = [];
    const edges = []; // { a, b, type: 'normal' | 'crouch' | 'door', door? }
    const addN = (id, x, z) => {
      const idx = nodes.length;
      nodes.push({ id, x, z });
      return idx;
    };
    const addE = (a, b, type = 'normal', door = null) => {
      edges.push({ a, b, type, door });
    };

    // Anel central e eixos principais (100% livres)
    const cNW = addN('c_nw', -9, -9);
    const cNE = addN('c_ne', 9, -9);
    const cSW = addN('c_sw', -9, 9);
    const cSE = addN('c_se', 9, 9);
    addE(cNW, cNE); addE(cNE, cSE); addE(cSE, cSW); addE(cSW, cNW);

    const nMid = addN('n_mid', 0, -34);
    const nEnd = addN('n_end', 0, -64);
    const nFar = addN('n_far', 0, -86);
    const sMid = addN('s_mid', 0, 34);
    const sEnd = addN('s_end', 0, 64);
    const sFar = addN('s_far', 0, 86);
    const wMid = addN('w_mid', -34, 0);
    const wEnd = addN('w_end', -64, 0);
    const wFar = addN('w_far', -86, 0);
    const eMid = addN('e_mid', 34, 0);
    const eEnd = addN('e_end', 64, 0);
    const eFar = addN('e_far', 86, 0);

    addE(cNW, nMid); addE(cNE, nMid); addE(nMid, nEnd); addE(nEnd, nFar);
    addE(cSW, sMid); addE(cSE, sMid); addE(sMid, sEnd); addE(sEnd, sFar);
    addE(cNW, wMid); addE(cSW, wMid); addE(wMid, wEnd); addE(wEnd, wFar);
    addE(cNE, eMid); addE(cSE, eMid); addE(eMid, eEnd); addE(eEnd, eFar);

    // Anel interno (?20) e externo (?50)
    const rNW = addN('r_nw', -20, -20);
    const rNE = addN('r_ne', 20, -20);
    const rSW = addN('r_sw', -20, 20);
    const rSE = addN('r_se', 20, 20);
    addE(cNW, rNW); addE(cNE, rNE); addE(cSW, rSW); addE(cSE, rSE);

    const oNW = addN('o_nw', -50, -50);
    const oNE = addN('o_ne', 50, -50);
    const oSW = addN('o_sw', -50, 50);
    const oSE = addN('o_se', 50, 50);

    const nwCorner = addN('c_out_nw', -90, -90);
    const neCorner = addN('c_out_ne', 90, -90);
    const swCorner = addN('c_out_sw', -90, 90);
    const seCorner = addN('c_out_se', 90, 90);

    // aneis externos extras para mapa maior
    const nnw = addN('o_nnw', -86, -50);
    const nne = addN('o_nne', 86, -50);
    const ssw = addN('o_ssw', -86, 50);
    const sse = addN('o_sse', 86, 50);
    const wnw = addN('o_wnw', -50, -86);
    const ene = addN('o_ene', 50, -86);
    const wsw = addN('o_wsw', -50, 86);
    const ese = addN('o_ese', 50, 86);

    const viaNW = addN('via_nw', -16, -56);
    const patES = addN('pat_es', 56, 16);
    addE(nEnd, viaNW); addE(viaNW, nMid);
    addE(eEnd, patES); addE(patES, oSE);

    // Criar nos externos e internos para cada um dos 8 predios principais
    const bData = [];
    for (const cfg of this._buildingConfigs) {
      if (cfg.isShed) continue;
      const off = cfg.halfSize + 3.2;
      const inOff = cfg.halfSize - 4.2;

      const ext = {
        N: addN(`b${cfg.idx}_ext_n`, cfg.cx, cfg.cz - off),
        S: addN(`b${cfg.idx}_ext_s`, cfg.cx, cfg.cz + off),
        W: addN(`b${cfg.idx}_ext_w`, cfg.cx - off, cfg.cz),
        E: addN(`b${cfg.idx}_ext_e`, cfg.cx + off, cfg.cz),
      };
      const inn = {
        N: addN(`b${cfg.idx}_in_n`, cfg.cx, cfg.cz - inOff),
        S: addN(`b${cfg.idx}_in_s`, cfg.cx, cfg.cz + inOff),
        W: addN(`b${cfg.idx}_in_w`, cfg.cx - inOff, cfg.cz),
        E: addN(`b${cfg.idx}_in_e`, cfg.cx + inOff, cfg.cz),
      };

      // Anel interno livre ao redor da mesa central
      addE(inn.N, inn.W); addE(inn.W, inn.S); addE(inn.S, inn.E); addE(inn.E, inn.N);

      // Lado aberto normal
      addE(ext[cfg.openSide], inn[cfg.openSide], 'normal');

      // Porta interativa [E]
      const iDoor = this.interactiveDoors.find(
        (d) => Math.hypot(d.x - cfg.cx, d.z - cfg.cz) <= cfg.halfSize + 1 && d.sideKey === cfg.doorSide
      );
      addE(ext[cfg.doorSide], inn[cfg.doorSide], 'door', iDoor || null);

      // Passagem de agachar
      addE(ext[cfg.crouchSide], inn[cfg.crouchSide], 'crouch');

      bData.push({ cfg, ext, inn });
    }

    // Conectar os 4 Dutos de ventilacao (edges crouch-only entre os interiores!)
    addE(bData[0].inn.W, bData[4].inn.E, 'crouch'); // NW <-> Mercado Oeste
    addE(bData[1].inn.N, bData[5].inn.S, 'crouch'); // NE <-> Subestacao Norte
    addE(bData[2].inn.S, bData[6].inn.N, 'crouch'); // SW <-> Garagem Sul
    addE(bData[3].inn.E, bData[7].inn.W, 'crouch'); // SE <-> Estacao Leste

    // Conectar aneis externos aos nos das estradas dos predios
    // B0 (NW -34,-34)
    addE(rNW, bData[0].ext.E); addE(rNW, bData[0].ext.S);
    addE(nMid, bData[0].ext.E); addE(wMid, bData[0].ext.S);
    addE(oNW, bData[0].ext.N); addE(bData[0].ext.N, viaNW);
    // B1 (NE 34,-34)
    addE(rNE, bData[1].ext.W); addE(rNE, bData[1].ext.S);
    addE(nMid, bData[1].ext.W); addE(eMid, bData[1].ext.S);
    addE(oNE, bData[1].ext.E);
    // B2 (SW -34,34)
    addE(rSW, bData[2].ext.E); addE(rSW, bData[2].ext.N);
    addE(sMid, bData[2].ext.E); addE(wMid, bData[2].ext.N);
    addE(oSW, bData[2].ext.W);
    // B3 (SE 34,34)
    addE(rSE, bData[3].ext.W); addE(rSE, bData[3].ext.N);
    addE(sMid, bData[3].ext.W); addE(eMid, bData[3].ext.N);
    addE(oSE, bData[3].ext.S);

    // Conectar os 4 predios externos as avenidas
    // B4 (Mercado Oeste -64,-34)
    addE(wEnd, bData[4].ext.S); addE(bData[4].ext.N, oNW); addE(bData[4].ext.N, nwCorner);
    addE(bData[4].ext.W, nnw); addE(nnw, nwCorner); addE(nnw, wFar);
    // B5 (Subestacao Norte 34,-64)
    addE(nEnd, bData[5].ext.W); addE(bData[5].ext.E, oNE); addE(bData[5].ext.E, neCorner);
    addE(bData[5].ext.N, ene); addE(ene, neCorner); addE(ene, nFar);
    // B6 (Garagem Sul -34,64)
    addE(sEnd, bData[6].ext.E); addE(bData[6].ext.W, oSW); addE(bData[6].ext.W, swCorner);
    addE(bData[6].ext.S, wsw); addE(wsw, swCorner); addE(wsw, sFar);
    // B7 (Estacao Leste 64,34)
    addE(eEnd, bData[7].ext.N); addE(bData[7].ext.N, patES); addE(bData[7].ext.S, oSE);
    addE(bData[7].ext.S, sse); addE(sse, seCorner); addE(sse, eFar);
    addE(bData[7].ext.E, nne); addE(nne, neCorner); addE(nne, eFar);

    // Perimetro externo completo (expandido)
    addE(nwCorner, nFar); addE(nFar, neCorner);
    addE(neCorner, eFar); addE(eFar, seCorner);
    addE(seCorner, sFar); addE(sFar, swCorner);
    addE(swCorner, wFar); addE(wFar, nwCorner);
    addE(oNW, bData[0].ext.N); addE(oNE, bData[1].ext.E);
    addE(oSW, bData[2].ext.W); addE(oSE, bData[3].ext.S);
    addE(wnw, oNW); addE(wnw, nwCorner); addE(wnw, nFar);
    addE(ene, oNE);
    addE(wsw, oSW);
    addE(ese, oSE); addE(ese, seCorner); addE(ese, sFar);

    // Sheds externos (galpoes) - mais lugares para entrar
    for (const cfg of this._buildingConfigs) {
      if (!cfg.isShed) continue;
      const off = cfg.halfSize + 2.4;
      const inOff = cfg.halfSize - 2.0;
      const ext = {
        N: addN(`s${cfg.idx}_ext_n`, cfg.cx, cfg.cz - off),
        S: addN(`s${cfg.idx}_ext_s`, cfg.cx, cfg.cz + off),
        W: addN(`s${cfg.idx}_ext_w`, cfg.cx - off, cfg.cz),
        E: addN(`s${cfg.idx}_ext_e`, cfg.cx + off, cfg.cz),
      };
      const inn = addN(`s${cfg.idx}_in`, cfg.cx, cfg.cz);
      const inN = addN(`s${cfg.idx}_in_n`, cfg.cx, cfg.cz - inOff);
      const inS = addN(`s${cfg.idx}_in_s`, cfg.cx, cfg.cz + inOff);
      const inW = addN(`s${cfg.idx}_in_w`, cfg.cx - inOff, cfg.cz);
      const inE = addN(`s${cfg.idx}_in_e`, cfg.cx + inOff, cfg.cz);
      addE(inN, inn); addE(inS, inn); addE(inW, inn); addE(inE, inn);

      const innBySide = { N: inN, S: inS, W: inW, E: inE };
      // open
      addE(ext[cfg.openSide], innBySide[cfg.openSide], 'normal');
      // door
      const iDoor = this.interactiveDoors.find(
        (d) => Math.hypot(d.x - cfg.cx, d.z - cfg.cz) <= cfg.halfSize + 1 && d.sideKey === cfg.doorSide
      );
      addE(ext[cfg.doorSide], innBySide[cfg.doorSide], 'door', iDoor || null);
      // crouch
      addE(ext[cfg.crouchSide], innBySide[cfg.crouchSide], 'crouch');

      // Conectar exterior do shed ao grafo principal
      if (cfg.cx === -70 && cfg.cz === 0) {
        addE(ext.E, wEnd); addE(ext.S, wMid); addE(ext.N, nnw); addE(ext.W, wFar);
      } else if (cfg.cx === 70 && cfg.cz === 0) {
        addE(ext.W, eEnd); addE(ext.N, nne); addE(ext.S, patES); addE(ext.E, eFar);
      } else if (cfg.cx === 0 && cfg.cz === -78) {
        addE(ext.S, nEnd); addE(ext.E, ene); addE(ext.W, wnw); addE(ext.N, nFar);
      } else if (cfg.cx === 0 && cfg.cz === 78) {
        addE(ext.N, sEnd); addE(ext.W, wsw); addE(ext.E, ese); addE(ext.S, sFar);
      }
    }

    // Dutos extras (crouch)
    // Duto A oeste (-60,0) <-> (-50,0)
    const ductA1 = addN('ductA_w', -60, 0);
    const ductA2 = addN('ductA_e', -50, 0);
    addE(ductA1, ductA2, 'crouch');
    addE(ductA1, wEnd); addE(ductA2, wMid);
    // Duto B leste
    const ductB1 = addN('ductB_w', 50, 0);
    const ductB2 = addN('ductB_e', 60, 0);
    addE(ductB1, ductB2, 'crouch');
    addE(ductB1, eMid); addE(ductB2, eEnd);
    // Duto C norte
    const ductC1 = addN('ductC_s', 0, -58);
    const ductC2 = addN('ductC_n', 0, -68);
    addE(ductC1, ductC2, 'crouch');
    addE(ductC1, nMid); addE(ductC2, nEnd);
    // Duto D sul
    const ductD1 = addN('ductD_n', 0, 58);
    const ductD2 = addN('ductD_s', 0, 68);
    addE(ductD1, ductD2, 'crouch');
    addE(ductD1, sMid); addE(ductD2, sEnd);

    // Nos das portas de saida principais
    for (const d of this.doors) {
      const outX = d.axis === 'EW' ? d.x + d.escapeSign * 5.0 : d.x;
      const outZ = d.axis === 'NS' ? d.z + d.escapeSign * 5.0 : d.z;
      const outIdx = addN(`door${d.id}_out`, outX, outZ);
      const near = d.axis === 'NS' ? (d.z < 0 ? nFar : sFar) : (d.x < 0 ? wFar : eFar);
      addE(near, outIdx, 'normal');
    }

    this.navNodes = nodes.map((n, idx) => ({ ...n, idx, edges: [] }));
    for (const e of edges) {
      this.navNodes[e.a].edges.push({ to: e.b, type: e.type, door: e.door });
      this.navNodes[e.b].edges.push({ to: e.a, type: e.type, door: e.door });
    }
  }

  _buildSpawns() {
    const safeHouse = this.safeHouse || { x: -88, z: 88 };
    const isInsideSafeHouse = (p) => Math.abs(p.x - safeHouse.x) < 7 && Math.abs(p.z - safeHouse.z) < 7;
    const spots = [
      { x: -90, z: 90 },
      { x: 90, z: -90 },
      { x: -90, z: -90 },
      { x: 90, z: 90 },
      { x: -86, z: 12 },
      { x: 86, z: -12 },
      { x: -12, z: -86 },
      { x: 12, z: 86 },
      { x: -70, z: 70 },
      { x: 70, z: -70 },
      { x: 70, z: 70 },
      { x: -70, z: -70 },
    ].filter((p) => !isInsideSafeHouse(p));

    const surv = spots[Math.floor(Math.random() * spots.length)];
    const farSpots = spots.filter((p) => Math.hypot(p.x - surv.x, p.z - surv.z) >= 110);
    const mon = farSpots[Math.floor(Math.random() * farSpots.length)] || spots.find((p) => p !== surv) || spots[0];

    this.spawnPoints = {
      survivor: {
        x: surv.x,
        z: surv.z,
        yaw: Math.atan2(surv.x, surv.z),
      },
      monster: {
        x: mon.x,
        z: mon.z,
        yaw: Math.atan2(mon.x, mon.z),
      },
    };
  }

  findPath(startX, startZ, goalX, goalZ, allowCrouch = false) {
    const findNearest = (x, z) => {
      let best = 0;
      let bestD = Infinity;
      for (let i = 0; i < this.navNodes.length; i++) {
        const dx = this.navNodes[i].x - x;
        const dz = this.navNodes[i].z - z;
        const d = dx * dx + dz * dz;
        if (d < bestD) {
          bestD = d;
          best = i;
        }
      }
      return best;
    };

    const startIdx = findNearest(startX, startZ);
    const goalIdx = findNearest(goalX, goalZ);
    if (startIdx === goalIdx) {
      return [{ x: goalX, z: goalZ, edgeType: 'normal', door: null }];
    }

    const open = new Set([startIdx]);
    const cameFrom = new Map();
    const gScore = new Map([[startIdx, 0]]);
    const fScore = new Map([
      [startIdx, Math.hypot(this.navNodes[goalIdx].x - this.navNodes[startIdx].x, this.navNodes[goalIdx].z - this.navNodes[startIdx].z)],
    ]);

    while (open.size > 0) {
      let current = null;
      let lowestF = Infinity;
      for (const idx of open) {
        const f = fScore.get(idx) ?? Infinity;
        if (f < lowestF) {
          lowestF = f;
          current = idx;
        }
      }
      if (current === goalIdx) {
        const path = [];
        let cur = current;
        while (cur !== undefined) {
          const prev = cameFrom.get(cur);
          path.unshift({
            x: this.navNodes[cur].x,
            z: this.navNodes[cur].z,
            edgeType: prev ? prev.type : 'normal',
            door: prev ? prev.door : null,
          });
          cur = prev ? prev.from : undefined;
        }
        path.push({ x: goalX, z: goalZ, edgeType: 'normal', door: null });

        // Evita voltar para trás até path[0] se path[1] já estiver à vista
        if (
          path.length >= 2 &&
          path[1].edgeType === 'normal' &&
          hasLineOfSight(startX, 1.0, startZ, path[1].x, 1.0, path[1].z, this.colliders)
        ) {
          path.shift();
        }
        return path;
      }

      open.delete(current);
      const curNode = this.navNodes[current];
      for (const edge of curNode.edges) {
        if (edge.type === 'crouch' && !allowCrouch) continue;
        const nbNode = this.navNodes[edge.to];
        const dist = Math.hypot(nbNode.x - curNode.x, nbNode.z - curNode.z);
        // Dutos/agachar têm leve prioridade para fuga segura quando permitidos
        const weight = edge.type === 'crouch' ? dist * 0.92 : dist;
        const tentativeG = (gScore.get(current) ?? Infinity) + weight;
        if (tentativeG < (gScore.get(edge.to) ?? Infinity)) {
          cameFrom.set(edge.to, { from: current, type: edge.type, door: edge.door });
          gScore.set(edge.to, tentativeG);
          const h = Math.hypot(this.navNodes[goalIdx].x - nbNode.x, this.navNodes[goalIdx].z - nbNode.z);
          fScore.set(edge.to, tentativeG + h);
          open.add(edge.to);
        }
      }
    }
    return [{ x: goalX, z: goalZ, edgeType: 'normal', door: null }];
  }

  update(dt, time) {
    for (const fl of this.flickerLights) {
      if (!fl.flickers) continue;
      const n = Math.sin(time * 9 + fl.phase) * Math.sin(time * 23 + fl.phase);
      fl.light.intensity = n > 0.65 ? fl.baseIntensity * 0.2 : fl.baseIntensity;
    }

    for (const pc of this.computers) {
      if (pc.alertTimer > 0) {
        pc.alertTimer = Math.max(0, pc.alertTimer - dt);
        const pulse = Math.sin(time * 20) > 0;
        pc.monitorMat.emissive.setHex(pulse ? 0xef4444 : 0x7f1d1d);
        pc.beaconMat.color.setHex(pulse ? 0xff2222 : 0x7f1d1d);
        pc.light.color.setHex(0xef4444);
        pc.light.intensity = pulse ? 3.2 : 1.0;
      } else if (pc.completed) {
        pc.monitorMat.emissive.setHex(0x10b981);
        pc.beaconMat.color.setHex(0x10b981);
        pc.light.color.setHex(0x10b981);
        pc.light.intensity = 1.6;
      } else {
        pc.monitorMat.emissive.setHex(0x0284c7);
        pc.beaconMat.color.setHex(0x38bdf8);
        pc.light.color.setHex(0x38bdf8);
        pc.light.intensity = 1.3 + Math.sin(time * 3 + pc.id) * 0.25;
      }
    }

    // Animação suave das portas interativas [E]
    for (const idoor of this.interactiveDoors) {
      const target = idoor.isOpen ? 1 : 0;
      if (Math.abs(idoor.animProgress - target) > 0.01) {
        idoor.animProgress += Math.sign(target - idoor.animProgress) * Math.min(Math.abs(target - idoor.animProgress), dt * 4.5);
        idoor.pivot.rotation.y = idoor.animProgress * Math.PI * 0.5;
      }
    }

    // Animação das portas de saída principais
    for (const d of this.doors) {
      if (d.isOpen && d.openProgress < 1) {
        d.openProgress = Math.min(1, d.openProgress + dt * 0.65);
        d.mesh.position.y = 1.8 + d.openProgress * 3.7;
        if (d.openProgress > 0.85) {
          d.collider.solid = false;
        }
      }
    }
  }

  openDoor(door) {
    if (door.isOpen) return false;
    door.isOpen = true;
    door.signMat.color.setHex(0x22c55e);
    door.light.color.setHex(0x22c55e);
    door.light.intensity = 3.2;
    return true;
  }
}
