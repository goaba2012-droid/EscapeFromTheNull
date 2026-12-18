import * as THREE from '../vendor/three.module.js';

// Modelos 3D e animações para o Monstro (Null) e o Sobrevivente

export function createNullMesh(scene) {
  const root = new THREE.Group();
  const bodyGroup = new THREE.Group();
  root.add(bodyGroup);

  const bodyMat = new THREE.MeshStandardMaterial({
    color: 0x0b0b10,
    roughness: 0.45,
    metalness: 0.35,
    emissive: 0x1a0004,
  });

  const redGlowMat = new THREE.MeshBasicMaterial({
    color: 0xff1e2d,
  });

  // Tronco alongado
  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.95, 0.38), bodyMat);
  torso.position.y = 1.25;
  bodyGroup.add(torso);

  // Núcleo carmesim pulsante no peito
  const core = new THREE.Mesh(new THREE.OctahedronGeometry(0.16), redGlowMat);
  core.position.set(0, 1.32, 0.2);
  bodyGroup.add(core);

  // Cabeça sombria + olhos vermelhos brilhantes
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.46, 0.42), bodyMat);
  head.position.set(0, 1.92, 0);
  bodyGroup.add(head);

  const eyeGeo = new THREE.BoxGeometry(0.09, 0.045, 0.05);
  const leftEye = new THREE.Mesh(eyeGeo, redGlowMat);
  leftEye.position.set(-0.1, 1.95, 0.21);
  const rightEye = new THREE.Mesh(eyeGeo, redGlowMat);
  rightEye.position.set(0.1, 1.95, 0.21);
  bodyGroup.add(leftEye, rightEye);

  // Braços longos com garras
  const leftArmPivot = new THREE.Group();
  leftArmPivot.position.set(-0.46, 1.64, 0);
  const leftArm = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.92, 0.18), bodyMat);
  leftArm.position.y = -0.38;
  leftArmPivot.add(leftArm);
  bodyGroup.add(leftArmPivot);

  const rightArmPivot = new THREE.Group();
  rightArmPivot.position.set(0.46, 1.64, 0);
  const rightArm = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.92, 0.18), bodyMat);
  rightArm.position.y = -0.38;
  const clawTip = new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.24, 5), redGlowMat);
  clawTip.rotation.x = Math.PI;
  clawTip.position.set(0, -0.92, 0.05);
  rightArmPivot.add(rightArm, clawTip);
  bodyGroup.add(rightArmPivot);

  // Pernas
  const leftLegPivot = new THREE.Group();
  leftLegPivot.position.set(-0.19, 0.78, 0);
  const leftLeg = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.78, 0.24), bodyMat);
  leftLeg.position.y = -0.39;
  leftLegPivot.add(leftLeg);
  bodyGroup.add(leftLegPivot);

  const rightLegPivot = new THREE.Group();
  rightLegPivot.position.set(0.19, 0.78, 0);
  const rightLeg = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.78, 0.24), bodyMat);
  rightLeg.position.y = -0.39;
  rightLegPivot.add(rightLeg);
  bodyGroup.add(rightLegPivot);

  // Luz vermelha e brilho em volta de Null (visível através da cidade/neblina)
  const redLight = new THREE.PointLight(0xff1a2b, 5.2, 24, 1.4);
  redLight.position.set(0, 1.5, 0);
  root.add(redLight);

  const auraSphere = new THREE.Mesh(
    new THREE.SphereGeometry(1.45, 16, 16),
    new THREE.MeshBasicMaterial({
      color: 0xff1122,
      transparent: true,
      opacity: 0.14,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
  );
  auraSphere.position.set(0, 1.25, 0);
  bodyGroup.add(auraSphere);

  const groundRing = new THREE.Mesh(
    new THREE.RingGeometry(0.75, 1.55, 28),
    new THREE.MeshBasicMaterial({
      color: 0xff1e2d,
      transparent: true,
      opacity: 0.38,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
  );
  groundRing.rotation.x = -Math.PI * 0.5;
  groundRing.position.y = 0.04;
  root.add(groundRing);

  // Fragmentos vermelhos orbitando Null
  const shards = [];
  for (let i = 0; i < 6; i++) {
    const shard = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.1), redGlowMat);
    bodyGroup.add(shard);
    shards.push(shard);
  }

  // Forma Corrupted (monte de blocos negros e vermelhos que atravessam paredes)
  const corruptedGroup = new THREE.Group();
  const corruptedBlocks = [];
  const darkBlockMat = new THREE.MeshStandardMaterial({
    color: 0x09090d,
    roughness: 0.35,
    metalness: 0.6,
    emissive: 0x2a0006,
  });
  for (let i = 0; i < 24; i++) {
    const size = 0.16 + (i % 4) * 0.08;
    const mat = i % 3 === 0 ? redGlowMat : darkBlockMat;
    const blk = new THREE.Mesh(new THREE.BoxGeometry(size, size, size), mat);
    corruptedGroup.add(blk);
    corruptedBlocks.push({
      mesh: blk,
      baseAngle: (i * Math.PI * 2) / 24,
      baseY: 0.25 + ((i * 0.37) % 1.85),
      rad: 0.18 + (i % 5) * 0.11,
      speed: 2.5 + (i % 4) * 1.1,
    });
  }
  corruptedGroup.visible = false;
  root.add(corruptedGroup);

  // estrelas de stun
  const stunStars = new THREE.Group();
  stunStars.visible = false;
  stunStars.position.set(0, 3.1, 0);
  root.add(stunStars);
  const starMats = [];
  for (let i=0;i<3;i++){
    const s = new THREE.Mesh(new THREE.OctahedronGeometry(0.12,0), new THREE.MeshBasicMaterial({ color: 0xfff36a }));
    s.userData.a = (i/3)*Math.PI*2;
    stunStars.add(s);
    starMats.push(s.material);
  }

  scene.add(root);

  return {
    root,
    bodyGroup,
    corruptedGroup,
    corruptedBlocks,
    core,
    leftArmPivot,
    rightArmPivot,
    leftLegPivot,
    rightLegPivot,
    redLight,
    auraSphere,
    groundRing,
    shards,
    stunStars,
  };
}

export function updateNullVisuals(meshObj, state, time, showBody = true) {
  const {
    root,
    bodyGroup,
    corruptedGroup,
    corruptedBlocks,
    core,
    leftArmPivot,
    rightArmPivot,
    leftLegPivot,
    rightLegPivot,
    redLight,
    auraSphere,
    groundRing,
    shards,
  } = meshObj;
  root.position.set(state.x, state.y, state.z);
  root.rotation.y = state.yaw;

  const isCorrupted = (state.corruptedTimer || 0) > 0;
  bodyGroup.visible = showBody && !isCorrupted;
  corruptedGroup.visible = showBody && isCorrupted;

  if (isCorrupted) {
    for (let i = 0; i < corruptedBlocks.length; i++) {
      const b = corruptedBlocks[i];
      const ang = b.baseAngle + time * b.speed;
      const r = b.rad + Math.sin(time * 9 + i) * 0.12;
      b.mesh.position.set(
        Math.cos(ang) * r,
        b.baseY + Math.sin(time * 7 + i * 1.7) * 0.18,
        Math.sin(ang) * r
      );
      b.mesh.rotation.set(time * 3 + i, time * 2.2, time * 1.5);
    }
  }

  // Pulso do brilho vermelho ao redor de Null
  const pulse = 0.88 + Math.sin(time * 5.2) * 0.16;
  const isDashing = (state.dashTimer || 0) > 0;
  const isStunned = (state.dashStunTimer || 0) > 0;
  redLight.intensity = (state.sprinting || isDashing ? 7.5 : 5.0) * pulse * (isStunned ? 0.4 : 1);
  auraSphere.scale.setScalar(pulse * (isCorrupted ? 1.25 : 1) * (isDashing ? 1.35 : 1));
  groundRing.scale.setScalar((0.95 + Math.sin(time * 4) * 0.1) * (isDashing ? 1.4 : 1));
  core.rotation.y = time * (isDashing ? 8 : 2.5);
  core.position.y = 1.32 + Math.sin(time * (isDashing ? 8 : 3.2)) * (isDashing ? 0.12 : 0.05);

  // estrelas de stun
  const stunStars = meshObj.stunStars;
  if (stunStars) {
    stunStars.visible = isStunned;
    if (isStunned) {
      stunStars.position.y = 3.15 + Math.sin(time*4)*0.05;
      stunStars.children.forEach((s, idx)=>{
        const a = time*5 + idx*(Math.PI*2/3);
        s.position.set(Math.cos(a)*0.45, Math.sin(time*8+idx)*0.08, Math.sin(a)*0.45);
        s.rotation.y = time*6;
        s.rotation.x = time*4;
      });
    }
  }

  for (let i = 0; i < shards.length; i++) {
    const ang = time * 2.2 + (i * Math.PI * 2) / shards.length;
    const rad = 0.88 + Math.sin(time * 3 + i) * 0.15;
    shards[i].position.set(
      Math.cos(ang) * rad,
      1.15 + Math.sin(time * 2.8 + i * 1.3) * 0.45,
      Math.sin(ang) * rad
    );
    shards[i].rotation.x = time + i;
    shards[i].rotation.y = time * 1.3;
  }

  const speed = Math.hypot(state.vx, state.vz);
  const moving = speed > 0.3;
  const stride = moving ? Math.sin(time * (state.sprinting ? 13 : 8)) * 0.72 : 0;
  const bob = moving ? Math.sin(time * (state.sprinting ? 13 : 8) * 2) * 0.03 : Math.sin(time * 2) * 0.01;
  bodyGroup.position.y = bob;
  bodyGroup.position.z = 0;

  if (isDashing) {
    // pose dash (vinda do animator) - interpolada entre frames
    const dashFrames = [
      { t:0, pose:{
        body:{rx:0,ry:0,rz:0}, torso:{rx:0.75,ry:0,rz:0},
        arm_left:{rx:-1.38,ry:-0.49,rz:0,px:-0.67,py:1.61,pz:0.69},
        arm_right:{rx:1.45,ry:-0.34,rz:0.16,px:0.62,py:1.85,pz:0},
        leg_left:{rx:1.4,ry:0,rz:-0.08}, leg_right:{rx:0.75,ry:-0.16,rz:-0.13}
      }},
      { t:100, pose:{
        body:{rx:0,ry:0,rz:0}, torso:{rx:0.75,ry:0,rz:0},
        arm_left:{rx:-1.66,ry:-1.09,rz:-0.1,px:-0.64,py:1.51,pz:0.52},
        arm_right:{rx:1.45,ry:-0.83,rz:0.08,px:0.62,py:1.85,pz:-0.27},
        leg_left:{rx:1.4,ry:0,rz:0.03}, leg_right:{rx:0.44,ry:-0.16,rz:-0.13}
      }}
    ];
    const tt = (time * 1000) % 100;
    const a = dashFrames[0].pose, b = dashFrames[1].pose;
    const k = tt / 100;
    const lerp = (x,y)=>x+(y-x)*k;
    const P = (name, prop)=> lerp((a[name]?.[prop] ?? 0),(b[name]?.[prop] ?? 0));

    bodyGroup.rotation.x = P('torso','rx') * 0.65;
    bodyGroup.rotation.z = Math.sin(time * 10) * 0.04;
    bodyGroup.position.y = bob + 0.05;

    leftArmPivot.rotation.x = P('arm_left','rx');
    leftArmPivot.rotation.y = P('arm_left','ry') * 0.4;
    leftArmPivot.rotation.z = P('arm_left','rz');
    rightArmPivot.rotation.x = P('arm_right','rx');
    rightArmPivot.rotation.y = P('arm_right','ry') * 0.4;
    rightArmPivot.rotation.z = P('arm_right','rz');

    leftLegPivot.rotation.x = P('leg_left','rx') * 0.5;
    rightLegPivot.rotation.x = P('leg_right','rx') * 0.5;

    // leve deslocamento pra frente para dar sensação de voo
    bodyGroup.position.z = -0.1;
    root.position.y = (state.y || 0);
    return;
  }
  if (isStunned) {
    bodyGroup.rotation.x = 0.18;
    bodyGroup.rotation.z = Math.sin(time * 14) * 0.25;
    bodyGroup.position.y = bob;
    leftArmPivot.rotation.x = -0.2 + Math.sin(time*10)*0.15;
    rightArmPivot.rotation.x = -0.2 - Math.sin(time*10)*0.15;
    leftArmPivot.rotation.z = 0;
    rightArmPivot.rotation.z = 0;
    leftLegPivot.rotation.x = 0.05;
    rightLegPivot.rotation.x = -0.05;
    return;
  }

  leftLegPivot.rotation.x = stride;
  rightLegPivot.rotation.x = -stride;

  if (state.attackAnim > 0) {
    // Golpe de M1 (animacao mais forte)
    const a = state.attackAnim;
    rightArmPivot.rotation.x = -1.9 + (1 - a) * 2.8;
    rightArmPivot.rotation.z = -0.2;
    leftArmPivot.rotation.x = -0.45 + Math.sin(a * Math.PI) * 0.25;
    bodyGroup.rotation.z = Math.sin(a * Math.PI) * 0.08;
  } else if (state.carrying) {
    leftArmPivot.rotation.x = -1.25;
    rightArmPivot.rotation.x = -1.25;
    leftArmPivot.rotation.z = 0.15;
    rightArmPivot.rotation.z = -0.15;
    bodyGroup.rotation.z = 0;
  } else {
    leftArmPivot.rotation.x = -stride * 0.7 - 0.15;
    rightArmPivot.rotation.x = stride * 0.7 - 0.15;
    leftArmPivot.rotation.z = 0;
    rightArmPivot.rotation.z = 0;
    bodyGroup.rotation.z = moving ? Math.sin(time * (state.sprinting ? 13 : 8)) * 0.03 : 0;
  }
}

export function createSurvivorMesh(scene) {
  const root = new THREE.Group();

  const jacketMat = new THREE.MeshStandardMaterial({ color: 0x2563eb, roughness: 0.75 });
  const pantsMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.85 });
  const skinMat = new THREE.MeshStandardMaterial({ color: 0xe2b698, roughness: 0.7 });
  const packMat = new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.8 });

  const bodyGroup = new THREE.Group();
  root.add(bodyGroup);

  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.72, 0.28), jacketMat);
  torso.position.y = 1.08;
  bodyGroup.add(torso);

  const backpack = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.45, 0.18), packMat);
  backpack.position.set(0, 1.1, -0.21);
  bodyGroup.add(backpack);

  const head = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.36, 0.34), skinMat);
  head.position.set(0, 1.62, 0);
  bodyGroup.add(head);

  const leftArm = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.62, 0.15), jacketMat);
  leftArm.position.set(-0.34, 1.06, 0);
  const rightArm = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.62, 0.15), jacketMat);
  rightArm.position.set(0.34, 1.06, 0);
  bodyGroup.add(leftArm, rightArm);

  const leftLeg = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.72, 0.18), pantsMat);
  leftLeg.position.set(-0.14, 0.36, 0);
  const rightLeg = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.72, 0.18), pantsMat);
  rightLeg.position.set(0.14, 0.36, 0);
  bodyGroup.add(leftLeg, rightLeg);

  // Lanterna sutil no sobrevivente
  const flashlight = new THREE.SpotLight(0xe0f2fe, 1.6, 18, Math.PI / 5, 0.45, 1.4);
  flashlight.position.set(0, 1.35, 0.2);
  const target = new THREE.Object3D();
  target.position.set(0, 1.2, 6);
  bodyGroup.add(flashlight, target);
  flashlight.target = target;

  scene.add(root);

  return { root, bodyGroup, leftArm, rightArm, leftLeg, rightLeg, torso, flashlight };
}

export function updateSurvivorVisuals(meshObj, state, time) {
  const { root, bodyGroup, leftArm, rightArm, leftLeg, rightLeg, torso, flashlight } = meshObj;
  root.position.set(state.x, state.y, state.z);
  root.rotation.y = state.yaw;

  if (state.inLocker) {
    bodyGroup.visible = false;
    flashlight.visible = false;
    return;
  }
  bodyGroup.visible = true;

  // Cor muda levemente se ferido
  torso.material.color.setHex(state.hitsTaken > 0 ? 0xb91c1c : 0x2563eb);
  flashlight.visible = !state.downed && !state.captured && !state.trappedCapsule;

  if (state.downed && !state.captured) {
    bodyGroup.rotation.x = -Math.PI * 0.46;
    bodyGroup.position.set(0, 0.35, 0.4);
    bodyGroup.scale.set(1, 1, 1);
  } else if (state.captured) {
    bodyGroup.rotation.x = -Math.PI * 0.42;
    bodyGroup.position.set(0, 0.15, 0.2);
    bodyGroup.scale.set(1, 1, 1);
  } else if (state.crouching) {
    bodyGroup.rotation.x = 0.2;
    bodyGroup.position.set(0, 0, 0);
    bodyGroup.scale.set(1, 0.62, 1);
  } else {
    bodyGroup.rotation.x = 0;
    bodyGroup.position.set(0, 0, 0);
    bodyGroup.scale.set(1, 1, 1);
  }

  const speed = Math.hypot(state.vx, state.vz);
  const moving = speed > 0.3 && !state.downed && !state.captured;
  const stride = moving ? Math.sin(time * (state.crouching ? 7 : 10)) * (state.crouching ? 0.35 : 0.6) : 0;
  const bob = moving ? Math.sin(time * (state.crouching ? 7 : 10) * 2) * 0.015 : Math.sin(time * 1.8) * 0.004;
  leftLeg.rotation.x = stride;
  rightLeg.rotation.x = -stride;
  leftArm.rotation.x = -stride * 0.65;
  rightArm.rotation.x = stride * 0.65;
  if (!state.downed && !state.captured) {
    bodyGroup.position.y = (state.crouching ? 0 : 0) + bob;
    bodyGroup.rotation.z = moving ? Math.sin(time * (state.crouching ? 7 : 10)) * 0.03 : 0;
  }
}
