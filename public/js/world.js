import * as THREE from 'three';

// Must match HIDING_SPOTS in server/index.js (server validates against these).
export const HIDING_SPOTS = [
  { id: 'bush-1', x: -14, z: -10, kind: 'bush' }, { id: 'bush-2', x: 16, z: -14, kind: 'bush' },
  { id: 'bush-3', x: -20, z: 14, kind: 'bush' }, { id: 'bush-4', x: 22, z: 16, kind: 'bush' },
  { id: 'bush-5', x: 0, z: -24, kind: 'bush' }, { id: 'bush-6', x: -6, z: 26, kind: 'bush' },
  { id: 'cupboard-1', x: -26, z: -22, kind: 'cupboard' }, { id: 'cupboard-2', x: 28, z: -24, kind: 'cupboard' },
  { id: 'cupboard-3', x: 30, z: 26, kind: 'cupboard' },
  { id: 'tunnel-a', x: -34, z: 0, kind: 'tunnel' }, { id: 'tunnel-b', x: 34, z: 2, kind: 'tunnel' },
  { id: 'garden-1', x: -10, z: 20, kind: 'garden' }, { id: 'garden-2', x: 12, z: 24, kind: 'garden' },
];

const mat = (color) => new THREE.MeshLambertMaterial({ color });
function box(w, h, d, color, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat(color));
  m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true;
  return m;
}
function sign(text, color = '#ffffff') {
  const c = document.createElement('canvas'); c.width = 512; c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = '#5b3a1e'; g.fillRect(0, 0, 512, 128);
  g.fillStyle = color; g.font = 'bold 58px system-ui'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(text, 256, 66);
  const tex = new THREE.CanvasTexture(c);
  return new THREE.Mesh(new THREE.PlaneGeometry(5, 1.25), new THREE.MeshBasicMaterial({ map: tex }));
}

export function buildVillage(scene) {
  const colliders = []; // {minX,maxX,minZ,maxZ}
  const addCollider = (x, z, w, d) => colliders.push({ minX: x - w / 2, maxX: x + w / 2, minZ: z - d / 2, maxZ: z + d / 2 });

  scene.background = new THREE.Color(0x87ceeb);
  scene.fog = new THREE.Fog(0x87ceeb, 70, 160);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x66aa55, 0.95));
  const sun = new THREE.DirectionalLight(0xffffff, 1.5);
  sun.position.set(40, 60, 25); sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.camera.left = -60; sun.shadow.camera.right = 60;
  sun.shadow.camera.top = 60; sun.shadow.camera.bottom = -60;
  scene.add(sun);

  // Island ground + plaza + paths
  const ground = new THREE.Mesh(new THREE.CylinderGeometry(58, 50, 3, 40), mat(0x6abe30));
  ground.position.y = -1.5; ground.receiveShadow = true; scene.add(ground);
  const plaza = new THREE.Mesh(new THREE.CircleGeometry(9, 28), mat(0xf2d492));
  plaza.rotation.x = -Math.PI / 2; plaza.position.y = 0.02; plaza.receiveShadow = true; scene.add(plaza);
  for (const [w, d, x, z] of [[4, 90, 0, 0], [90, 4, 0, 0]]) {
    const pathMesh = box(w, 0.05, d, 0xe8c98a, x, 0.02, z); pathMesh.castShadow = false; scene.add(pathMesh);
  }
  // Sea
  const sea = new THREE.Mesh(new THREE.CircleGeometry(220, 32), mat(0x2e9fd8));
  sea.rotation.x = -Math.PI / 2; sea.position.y = -2.6; scene.add(sea);

  function house(x, z, wall, roof, label) {
    const g = new THREE.Group();
    g.add(box(8, 5, 7, wall, 0, 2.5, 0));
    const roofMesh = new THREE.Mesh(new THREE.ConeGeometry(6.4, 3.2, 4), mat(roof));
    roofMesh.position.y = 6.6; roofMesh.rotation.y = Math.PI / 4; roofMesh.castShadow = true; g.add(roofMesh);
    g.add(box(1.6, 2.8, 0.2, 0x7a4a21, 0, 1.4, 3.55)); // door
    g.add(box(1.4, 1.4, 0.15, 0xbfe9ff, -2.2, 3.2, 3.55));
    g.add(box(1.4, 1.4, 0.15, 0xbfe9ff, 2.2, 3.2, 3.55));
    if (label) { const s = sign(label); s.position.set(0, 4.6, 3.65); g.add(s); }
    g.position.set(x, 0, z);
    g.rotation.y = Math.atan2(-x, -z);
    scene.add(g); addCollider(x, z, 8.4, 7.4);
    return g;
  }
  house(-24, -26, 0xffe3ec, 0xe74c3c, 'BAKERY');
  house(24, -28, 0xd6f5d2, 0x27ae60, 'TOY SHOP');
  house(-28, 24, 0xfff3b0, 0xf39c12);
  house(26, 28, 0xd0e8ff, 0x2980b9, 'CAFE');
  house(-14, -34, 0xfde2ff, 0x9b59b6);
  house(14, 36, 0xffe8cc, 0xe67e22);

  // School
  const school = new THREE.Group();
  school.add(box(16, 7, 9, 0xffd93d, 0, 3.5, 0));
  school.add(box(17, 1, 10, 0xc0392b, 0, 7.4, 0));
  school.add(box(2.4, 4, 0.2, 0x7a4a21, 0, 2, 4.55));
  for (let i = -2; i <= 2; i++) if (i) school.add(box(1.8, 1.8, 0.15, 0xbfe9ff, i * 3, 4.6, 4.55));
  const schoolSign = sign('MADNESS SCHOOL'); schoolSign.position.set(0, 6.2, 4.65); school.add(schoolSign);
  school.position.set(0, 0, -40); scene.add(school); addCollider(0, -40, 16.4, 9.4);

  // Trees (some decorative, scattered)
  function tree(x, z, s = 1) {
    const g = new THREE.Group();
    g.add(box(0.6, 2.4, 0.6, 0x7a4a21, 0, 1.2, 0));
    const top = new THREE.Mesh(new THREE.SphereGeometry(1.9, 10, 8), mat(0x2f9e44));
    top.position.y = 3.6; top.castShadow = true; g.add(top);
    const top2 = new THREE.Mesh(new THREE.SphereGeometry(1.3, 10, 8), mat(0x40c057));
    top2.position.set(0.9, 4.5, 0.4); top2.castShadow = true; g.add(top2);
    g.position.set(x, 0, z); g.scale.setScalar(s); scene.add(g);
    addCollider(x, z, 1, 1);
  }
  [[-18, -18], [18, -20], [-32, -12], [34, -14], [-16, 30], [20, 32], [-38, 18], [38, 20],
   [-8, -16, 1.2], [10, -8], [-24, 6], [26, -4], [6, 18], [-30, 34], [36, 36, 1.2], [-40, -26]]
    .forEach(([x, z, s]) => tree(x, z, s || 1));

  // Playground: slide, swings, roundabout
  const pg = new THREE.Group();
  const slide = box(1.2, 0.25, 5, 0xe74c3c, 0, 1.4, 0); slide.rotation.x = 0.55; pg.add(slide);
  pg.add(box(1.4, 2.6, 1.4, 0xf39c12, 0, 1.3, -2.4));
  pg.add(box(0.25, 3, 0.25, 0x555555, 4, 1.5, -1.5)); pg.add(box(0.25, 3, 0.25, 0x555555, 4, 1.5, 1.5));
  pg.add(box(0.2, 0.2, 3.4, 0x555555, 4, 3, 0));
  pg.add(box(0.9, 0.15, 0.6, 0x2980b9, 4, 0.9, -0.8)); pg.add(box(0.9, 0.15, 0.6, 0x9b59b6, 4, 0.9, 0.8));
  const round = new THREE.Mesh(new THREE.CylinderGeometry(2, 2, 0.3, 16), mat(0x16a085));
  round.position.set(-4.5, 0.5, 1); round.castShadow = true; pg.add(round);
  pg.position.set(-20, 0, -2); scene.add(pg);
  addCollider(-20, -4.4, 1.8, 1.8); addCollider(-24.5, -1, 4.2, 4.2);

  // Gardens with flowers
  function garden(x, z) {
    const g = new THREE.Group();
    g.add(box(6, 0.3, 4, 0x8a5a2b, 0, 0.15, 0));
    const colors = [0xff6b9d, 0xffd93d, 0xff8c42, 0xc77dff, 0xff4757];
    for (let i = 0; i < 22; i++) {
      const f = new THREE.Mesh(new THREE.SphereGeometry(0.28, 7, 6), mat(colors[i % colors.length]));
      f.position.set(-2.6 + (i % 6) * 1.05, 0.75, -1.5 + Math.floor(i / 6) * 1.0);
      g.add(f);
      g.add(box(0.08, 0.6, 0.08, 0x2f9e44, f.position.x, 0.4, f.position.z));
    }
    g.position.set(x, 0, z); scene.add(g);
  }
  garden(-10, 20); garden(12, 24); garden(18, -34);

  // Hiding spots: bushes, cupboards, tunnel entrances
  const spotMeshes = new Map();
  for (const spot of HIDING_SPOTS) {
    const g = new THREE.Group();
    if (spot.kind === 'bush') {
      for (let i = 0; i < 4; i++) {
        const b = new THREE.Mesh(new THREE.SphereGeometry(1.25 - i * 0.15, 9, 7), mat(i % 2 ? 0x37b24d : 0x2b8a3e));
        b.position.set((i % 2 - 0.5) * 1.3, 0.9 + (i > 1 ? 0.55 : 0), (Math.floor(i / 2) - 0.5) * 1.1);
        b.castShadow = true; g.add(b);
      }
    } else if (spot.kind === 'cupboard') {
      g.add(box(2, 3.2, 1.2, 0x9c6642, 0, 1.6, 0));
      g.add(box(0.9, 2.8, 0.12, 0x7a4a21, -0.48, 1.55, 0.65));
      g.add(box(0.9, 2.8, 0.12, 0x7a4a21, 0.48, 1.55, 0.65));
      const s = sign('HIDE?', '#ffd93d'); s.scale.setScalar(0.55); s.position.set(0, 3.6, 0.4); g.add(s);
      addCollider(spot.x, spot.z, 2.2, 1.4);
    } else if (spot.kind === 'tunnel') {
      const hill = new THREE.Mesh(new THREE.SphereGeometry(3.4, 12, 8), mat(0x57a639));
      hill.scale.y = 0.62; hill.position.y = 0.2; hill.castShadow = true; g.add(hill);
      const hole = new THREE.Mesh(new THREE.CircleGeometry(1.35, 20), new THREE.MeshBasicMaterial({ color: 0x101010 }));
      hole.position.set(0, 1.15, spot.x < 0 ? 2.9 : -2.9);
      if (spot.x > 0) hole.rotation.y = Math.PI;
      g.add(hole);
      const s = sign('SECRET TUNNEL', '#ffd93d'); s.scale.setScalar(0.7);
      s.position.set(0, 3.1, spot.x < 0 ? 2.4 : -2.4); if (spot.x > 0) s.rotation.y = Math.PI;
      g.add(s);
    }
    g.position.set(spot.x, 0, spot.z);
    scene.add(g); spotMeshes.set(spot.id, g);
  }

  // Interactive props: crates & barrels to jump on / search flavour
  for (const [x, z] of [[6, -18], [-6, -12], [24, 8], [-26, 12], [8, 30]]) {
    scene.add(box(1.6, 1.6, 1.6, 0xc98a4b, x, 0.8, z));
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.65, 0.65, 1.5, 12), mat(0x8a5a2b));
    barrel.position.set(x + 1.6, 0.75, z + 0.6); barrel.castShadow = true; scene.add(barrel);
    addCollider(x, z, 1.8, 1.8);
  }
  // Fence ring hinting the boundary + clouds
  for (let i = 0; i < 40; i++) {
    const a = (i / 40) * Math.PI * 2;
    scene.add(box(0.3, 1.4, 0.3, 0xffffff, Math.cos(a) * 49, 0.7, Math.sin(a) * 49));
  }
  const clouds = new THREE.Group();
  for (let i = 0; i < 9; i++) {
    const c = new THREE.Group();
    for (let j = 0; j < 3; j++) {
      const puff = new THREE.Mesh(new THREE.SphereGeometry(2.4 - j * 0.5, 9, 7),
        new THREE.MeshLambertMaterial({ color: 0xffffff, transparent: true, opacity: 0.92 }));
      puff.position.x = j * 2.6 - 2.6; c.add(puff);
    }
    c.position.set(-70 + i * 17, 26 + (i % 3) * 4, -55 + (i % 4) * 28);
    clouds.add(c);
  }
  scene.add(clouds);
  return { colliders, spotMeshes, clouds };
}

/** Push a circle (player) out of AABB colliders; returns corrected x/z. */
export function resolveCollisions(pos, radius, colliders) {
  for (const c of colliders) {
    const cx = Math.max(c.minX, Math.min(pos.x, c.maxX));
    const cz = Math.max(c.minZ, Math.min(pos.z, c.maxZ));
    const dx = pos.x - cx, dz = pos.z - cz;
    const d2 = dx * dx + dz * dz;
    if (d2 < radius * radius) {
      if (d2 < 1e-6) { pos.x = c.maxX + radius; continue; }
      const d = Math.sqrt(d2);
      pos.x = cx + (dx / d) * radius;
      pos.z = cz + (dz / d) * radius;
    }
  }
  pos.x = Math.max(-48, Math.min(48, pos.x));
  pos.z = Math.max(-48, Math.min(48, pos.z));
  return pos;
}

function faceTexture(expression) {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d');
  g.clearRect(0, 0, 128, 128);
  g.fillStyle = '#222';
  if (expression === 'cool') {
    g.fillRect(18, 42, 92, 22); g.fillRect(52, 48, 24, 8);
  } else {
    const eyeY = expression === 'surprised' ? 46 : 52;
    const r = expression === 'surprised' ? 9 : 7;
    g.beginPath(); g.arc(42, eyeY, r, 0, 7); g.arc(86, eyeY, r, 0, 7); g.fill();
    if (expression === 'angry') {
      g.lineWidth = 6; g.strokeStyle = '#222';
      g.beginPath(); g.moveTo(28, 34); g.lineTo(54, 46); g.moveTo(100, 34); g.lineTo(74, 46); g.stroke();
    }
  }
  g.strokeStyle = '#222'; g.lineWidth = 6; g.lineCap = 'round';
  g.beginPath();
  if (expression === 'silly') { g.arc(64, 84, 16, 0.15 * Math.PI, 0.85 * Math.PI); g.moveTo(78, 98); g.lineTo(90, 112); }
  else if (expression === 'surprised') { g.arc(64, 92, 10, 0, 7); }
  else if (expression === 'angry') { g.arc(64, 106, 14, 1.15 * Math.PI, 1.85 * Math.PI); }
  else { g.arc(64, 80, 17, 0.15 * Math.PI, 0.85 * Math.PI); }
  g.stroke();
  g.fillStyle = 'rgba(255,120,150,.55)';
  g.beginPath(); g.arc(26, 78, 9, 0, 7); g.arc(102, 78, 9, 0, 7); g.fill();
  return new THREE.CanvasTexture(c);
}

function nameSprite(name, color = '#ffffff') {
  const c = document.createElement('canvas'); c.width = 256; c.height = 64;
  const g = c.getContext('2d');
  g.font = 'bold 34px system-ui'; g.textAlign = 'center';
  g.lineWidth = 7; g.strokeStyle = 'rgba(0,0,0,.65)';
  g.strokeText(name, 128, 42); g.fillStyle = color; g.fillText(name, 128, 42);
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthTest: false }));
  sp.scale.set(2.6, 0.65, 1); sp.position.y = 2.95;
  return sp;
}

/** Build a cartoon idiot from appearance data. */
export function buildCharacter(appearance, name) {
  const a = appearance;
  const root = new THREE.Group();
  const body = new THREE.Group(); root.add(body);
  const torso = box(0.85, 1.0, 0.55, new THREE.Color(a.shirt).getHex(), 0, 1.25, 0);
  body.add(torso);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.48, 18, 14), mat(new THREE.Color(a.skin).getHex()));
  head.position.y = 2.15; head.castShadow = true; body.add(head);
  const face = new THREE.Mesh(new THREE.PlaneGeometry(0.78, 0.78),
    new THREE.MeshBasicMaterial({ map: faceTexture(a.expression), transparent: true }));
  face.position.set(0, 2.15, 0.46); body.add(face);

  const hairColor = new THREE.Color(a.hairColor).getHex();
  if (a.hairStyle === 'spiky') {
    for (let i = 0; i < 5; i++) {
      const spike = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.55, 6), mat(hairColor));
      spike.position.set(-0.32 + i * 0.16, 2.68, 0); spike.rotation.z = (i - 2) * -0.22; body.add(spike);
    }
  } else if (a.hairStyle === 'bun') {
    const cap = new THREE.Mesh(new THREE.SphereGeometry(0.5, 14, 10, 0, Math.PI * 2, 0, Math.PI / 2), mat(hairColor));
    cap.position.y = 2.22; body.add(cap);
    const bun = new THREE.Mesh(new THREE.SphereGeometry(0.26, 10, 8), mat(hairColor));
    bun.position.set(0, 2.78, -0.18); body.add(bun);
  } else if (a.hairStyle === 'mohawk') {
    body.add(box(0.16, 0.6, 0.85, hairColor, 0, 2.72, 0));
  } else if (a.hairStyle === 'long') {
    const cap = new THREE.Mesh(new THREE.SphereGeometry(0.52, 14, 10, 0, Math.PI * 2, 0, Math.PI / 1.7), mat(hairColor));
    cap.position.y = 2.2; body.add(cap);
    body.add(box(0.85, 1.0, 0.22, hairColor, 0, 1.75, -0.42));
  } else if (a.hairStyle === 'cap') {
    const cap = new THREE.Mesh(new THREE.SphereGeometry(0.52, 14, 10, 0, Math.PI * 2, 0, Math.PI / 2), mat(0xe74c3c));
    cap.position.y = 2.24; body.add(cap);
    body.add(box(0.7, 0.08, 0.5, 0xe74c3c, 0, 2.38, 0.62));
  }
  if (a.accessory === 'glasses') {
    body.add(box(0.34, 0.3, 0.05, 0x222222, -0.2, 2.22, 0.47));
    body.add(box(0.34, 0.3, 0.05, 0x222222, 0.2, 2.22, 0.47));
  } else if (a.accessory === 'hat') {
    const hat = new THREE.Mesh(new THREE.ConeGeometry(0.36, 0.8, 12), mat(0xffd93d));
    hat.position.y = 2.95; body.add(hat);
  } else if (a.accessory === 'bow') {
    body.add(box(0.34, 0.22, 0.12, 0xff6b9d, -0.2, 2.62, 0.25));
    body.add(box(0.34, 0.22, 0.12, 0xff6b9d, 0.2, 2.62, 0.25));
  } else if (a.accessory === 'mask') {
    body.add(box(0.85, 0.3, 0.1, 0x2980b9, 0, 2.24, 0.44));
  }

  function limb(x, y, color, len, shoeColor) {
    const pivot = new THREE.Group(); pivot.position.set(x, y, 0);
    pivot.add(box(0.26, len, 0.26, color, 0, -len / 2, 0));
    if (shoeColor !== undefined) pivot.add(box(0.3, 0.18, 0.48, shoeColor, 0, -len - 0.04, 0.1));
    body.add(pivot); return pivot;
  }
  const armL = limb(-0.58, 1.68, new THREE.Color(a.skin).getHex(), 0.72);
  const armR = limb(0.58, 1.68, new THREE.Color(a.skin).getHex(), 0.72);
  const legL = limb(-0.24, 0.78, new THREE.Color(a.pants).getHex(), 0.62, new THREE.Color(a.shoes).getHex());
  const legR = limb(0.24, 0.78, new THREE.Color(a.pants).getHex(), 0.62, new THREE.Color(a.shoes).getHex());

  let label = null;
  if (name) { label = nameSprite(name); root.add(label); }
  root.userData = { body, armL, armR, legL, legR, head, label, walkPhase: Math.random() * 6 };
  return root;
}

export function setNameLabel(char, name, color) {
  if (char.userData.label) char.remove(char.userData.label);
  char.userData.label = nameSprite(name, color);
  char.add(char.userData.label);
}

/** Procedural animation: walk/run swing, idle bob, crouch, emotes. */
export function animateCharacter(char, dt, opts = {}) {
  const u = char.userData;
  const speed = opts.speed || 0;
  const t = performance.now() / 1000;
  u.walkPhase += dt * (4 + speed * 1.6);
  const swing = Math.min(1, speed / 4) * 0.85;
  u.armL.rotation.x = Math.sin(u.walkPhase) * swing;
  u.armR.rotation.x = -Math.sin(u.walkPhase) * swing;
  u.legL.rotation.x = -Math.sin(u.walkPhase) * swing;
  u.legR.rotation.x = Math.sin(u.walkPhase) * swing;
  u.body.position.y = speed > 0.3 ? Math.abs(Math.sin(u.walkPhase)) * 0.09 : Math.sin(t * 2 + u.walkPhase) * 0.035;
  u.body.rotation.z = 0; u.body.rotation.y = 0;
  const targetScaleY = opts.crouch ? 0.68 : 1;
  u.body.scale.y += (targetScaleY - u.body.scale.y) * Math.min(1, dt * 12);

  if (opts.emote && opts.emoteUntil > performance.now()) {
    const k = t * 9;
    if (opts.emote === 'dance') {
      u.body.rotation.y = Math.sin(k * 0.7) * 0.9;
      u.body.position.y += Math.abs(Math.sin(k)) * 0.22;
      u.armL.rotation.z = 2.4 + Math.sin(k) * 0.5; u.armR.rotation.z = -2.4 - Math.cos(k) * 0.5;
    } else if (opts.emote === 'wave') {
      u.armR.rotation.z = -2.7; u.armR.rotation.x = Math.sin(k * 1.4) * 0.55;
    } else if (opts.emote === 'laugh') {
      u.body.rotation.x = Math.sin(k * 1.6) * 0.16; u.body.position.y += Math.abs(Math.sin(k * 1.6)) * 0.08;
    } else if (opts.emote === 'cry') {
      u.body.rotation.x = 0.3; u.armL.rotation.x = -2.6; u.armR.rotation.x = -2.6;
      u.body.position.y += Math.sin(k * 0.8) * 0.03;
    } else if (opts.emote === 'angry') {
      u.body.rotation.z = Math.sin(k * 2.2) * 0.07;
      u.armL.rotation.x = -1.4 + Math.sin(k * 2.2) * 0.4; u.armR.rotation.x = -1.4 - Math.sin(k * 2.2) * 0.4;
    }
  } else {
    u.armL.rotation.z = 0.12; u.armR.rotation.z = -0.12; u.body.rotation.x = 0;
  }
  if (opts.capturedSpinUntil && opts.capturedSpinUntil > performance.now()) {
    u.body.rotation.y += dt * 14;
    u.body.position.y += dt * 1.2;
  }
}

export function emoteBubble(char, emote) {
  const icons = { laugh: '😂', cry: '😭', dance: '💃', wave: '👋', angry: '😡' };
  const c = document.createElement('canvas'); c.width = c.height = 96;
  const g = c.getContext('2d'); g.font = '72px system-ui'; g.textAlign = 'center';
  g.fillText(icons[emote] || '❓', 48, 74);
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthTest: false }));
  sp.scale.set(1.1, 1.1, 1); sp.position.y = 3.7;
  char.add(sp);
  setTimeout(() => char.remove(sp), 2200);
}
