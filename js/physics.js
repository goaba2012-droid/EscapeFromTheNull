// Sistema de física AABB, movimentação diferenciada (Sobrevivente vs Null) e raycast de visão

export const GRAVITY = -21.0;

export const SURVIVOR_PROFILE = {
  radius: 0.38,
  standHeight: 1.75,
  crouchHeight: 1.05,
  standEye: 1.56,
  crouchEye: 0.88,
  walkSpeed: 5.7,
  crouchSpeed: 3.3,
  injuredSpeedMult: 0.92,
  downedSpeed: 1.6,
  jumpSpeed: 7.7,
};

export const MONSTER_PROFILE = {
  radius: 0.44,
  standHeight: 2.05,
  standEye: 1.86,
  walkSpeed: 5.4,
  sprintSpeed: 8.2,
  carrySpeedMult: 0.86,
  jumpSpeed: 7.6,
};

export function intersectsAABB(ax0, ay0, az0, ax1, ay1, az1, c) {
  return (
    ax0 < c.maxX &&
    ax1 > c.minX &&
    ay0 < c.maxY &&
    ay1 > c.minY &&
    az0 < c.maxZ &&
    az1 > c.minZ
  );
}

export function hasHeadroom(x, y, z, radius, targetHeight, colliders) {
  const eps = 0.02;
  const ax0 = x - radius + eps;
  const ax1 = x + radius - eps;
  const az0 = z - radius + eps;
  const az1 = z + radius - eps;
  const ay0 = y + 0.1;
  const ay1 = y + targetHeight;

  for (let i = 0; i < colliders.length; i++) {
    const c = colliders[i];
    if (!c.solid) continue;
    if (intersectsAABB(ax0, ay0, az0, ax1, ay1, az1, c)) {
      return false;
    }
  }
  return true;
}

export function moveEntity(entity, moveX, moveZ, dt, colliders, options = {}) {
  const { ignoreInteriorWalls = false } = options;
  const r = entity.radius;
  const h = entity.height;
  const stepPad = 0.06;

  const isBlocking = (c) => {
    if (!c.solid) return false;
    if (ignoreInteriorWalls && c.tag !== 'perimeter') return false;
    return true;
  };

  // Movimento em X
  entity.x += moveX * dt;
  for (let i = 0; i < colliders.length; i++) {
    const c = colliders[i];
    if (!isBlocking(c)) continue;
    if (
      intersectsAABB(
        entity.x - r,
        entity.y + stepPad,
        entity.z - r,
        entity.x + r,
        entity.y + h - 0.02,
        entity.z + r,
        c
      )
    ) {
      if (moveX > 0) {
        entity.x = c.minX - r - 0.001;
      } else if (moveX < 0) {
        entity.x = c.maxX + r + 0.001;
      }
    }
  }

  // Movimento em Z
  entity.z += moveZ * dt;
  for (let i = 0; i < colliders.length; i++) {
    const c = colliders[i];
    if (!isBlocking(c)) continue;
    if (
      intersectsAABB(
        entity.x - r,
        entity.y + stepPad,
        entity.z - r,
        entity.x + r,
        entity.y + h - 0.02,
        entity.z + r,
        c
      )
    ) {
      if (moveZ > 0) {
        entity.z = c.minZ - r - 0.001;
      } else if (moveZ < 0) {
        entity.z = c.maxZ + r + 0.001;
      }
    }
  }

  // Gravidade e movimento vertical Y
  entity.vy += GRAVITY * dt;
  entity.y += entity.vy * dt;
  entity.grounded = false;

  if (entity.y <= 0) {
    entity.y = 0;
    entity.vy = 0;
    entity.grounded = true;
  }

  for (let i = 0; i < colliders.length; i++) {
    const c = colliders[i];
    if (!isBlocking(c)) continue;
    if (
      intersectsAABB(
        entity.x - r + 0.02,
        entity.y,
        entity.z - r + 0.02,
        entity.x + r - 0.02,
        entity.y + h,
        entity.z + r - 0.02,
        c
      )
    ) {
      if (entity.vy <= 0 && entity.y < c.maxY && entity.y + h > c.maxY) {
        entity.y = c.maxY;
        entity.vy = 0;
        entity.grounded = true;
      } else if (entity.vy > 0 && entity.y + h > c.minY && entity.y < c.minY) {
        entity.y = c.minY - h - 0.001;
        entity.vy = 0;
      }
    }
  }
}

export function resolveWallOverlap(entity, colliders, navNodes) {
  const r = entity.radius;
  const h = entity.height;
  const overlapsAny = (x, z) => {
    for (let i = 0; i < colliders.length; i++) {
      const c = colliders[i];
      if (!c.solid) continue;
      if (intersectsAABB(x - r, entity.y + 0.06, z - r, x + r, entity.y + h - 0.02, z + r, c)) {
        return true;
      }
    }
    return false;
  };

  if (!overlapsAny(entity.x, entity.z)) return;

  // Tenta deslocar em espiral curta antes de recorrer ao nó livre mais próximo
  for (let dist = 0.6; dist <= 4.5; dist += 0.6) {
    for (let a = 0; a < 12; a++) {
      const ang = (a * Math.PI * 2) / 12;
      const nx = entity.x + Math.cos(ang) * dist;
      const nz = entity.z + Math.sin(ang) * dist;
      if (!overlapsAny(nx, nz)) {
        entity.x = nx;
        entity.z = nz;
        return;
      }
    }
  }

  let best = navNodes[0];
  let bestD = Infinity;
  for (const n of navNodes) {
    const d = Math.hypot(n.x - entity.x, n.z - entity.z);
    if (d < bestD && !overlapsAny(n.x, n.z)) {
      bestD = d;
      best = n;
    }
  }
  if (best) {
    entity.x = best.x;
    entity.z = best.z;
  }
}

export function rayIntersectsAABB(ox, oy, oz, dx, dy, dz, maxDist, c) {
  let tmin = 0;
  let tmax = maxDist;

  const axes = [
    [ox, dx, c.minX, c.maxX],
    [oy, dy, c.minY, c.maxY],
    [oz, dz, c.minZ, c.maxZ],
  ];

  for (let i = 0; i < 3; i++) {
    const [o, d, minB, maxB] = axes[i];
    if (Math.abs(d) < 1e-6) {
      if (o < minB || o > maxB) return false;
    } else {
      let t1 = (minB - o) / d;
      let t2 = (maxB - o) / d;
      if (t1 > t2) {
        const tmp = t1;
        t1 = t2;
        t2 = tmp;
      }
      tmin = Math.max(tmin, t1);
      tmax = Math.min(tmax, t2);
      if (tmin > tmax) return false;
    }
  }
  return tmin <= tmax && tmin >= 0 && tmin <= maxDist;
}

export function hasLineOfSight(x1, y1, z1, x2, y2, z2, colliders) {
  const vx = x2 - x1;
  const vy = y2 - y1;
  const vz = z2 - z1;
  const dist = Math.hypot(vx, vy, vz);
  if (dist < 0.01) return true;
  const dx = vx / dist;
  const dy = vy / dist;
  const dz = vz / dist;

  for (let i = 0; i < colliders.length; i++) {
    const c = colliders[i];
    if (!c.solid || c.blocksSight === false) continue;
    if (rayIntersectsAABB(x1, y1, z1, dx, dy, dz, dist, c)) {
      return false;
    }
  }
  return true;
}
