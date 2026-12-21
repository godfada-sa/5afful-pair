// The 3D objects on the site. <div class="scene3d" data-scene="pair|store|dash|auth|orbit"></div> becomes a WebGL scene.
//   - drawn only while it is on screen and the tab is visible
//   - one still picture when the visitor asked for less motion
//   - follows the light / dark switch
//   - without WebGL the element collapses and the page looks as it did without a scene
import {
  AdditiveBlending, CanvasTexture, Color, InstancedMesh, BufferGeometry, BufferAttribute, LineSegments, LineBasicMaterial, IcosahedronGeometry, CatmullRomCurve3, DirectionalLight, ExtrudeGeometry, Group, Matrix4, Mesh, MeshBasicMaterial,
  MeshPhysicalMaterial, NormalBlending, PerspectiveCamera, PMREMGenerator, PointLight, Quaternion, Scene, Shape, SphereGeometry, Sprite,
  SpriteMaterial, TorusGeometry, TubeGeometry, Vector2, Vector3, WebGLRenderer, NeutralToneMapping,
} from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

const VIOLET = 0x7c6af2;
const LILAC = 0xb7abff;
const CYAN = 0x22d3ee;
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
const box = (w, h, d, r, mat, seg = 5) => new Mesh(new RoundedBoxGeometry(w, h, d, seg, r), mat);

// ---- materials: "body" and "panel" change with the theme, the violet ones stay
function materials() {
  const m = {
    body: new MeshPhysicalMaterial({ roughness: 0.32, metalness: 0.35, clearcoat: 1, clearcoatRoughness: 0.18 }),
    panel: new MeshPhysicalMaterial({ roughness: 0.5, metalness: 0.15, clearcoat: 0.6, clearcoatRoughness: 0.3 }),
    soft: new MeshPhysicalMaterial({ roughness: 0.55, metalness: 0.05 }),
    violet: new MeshPhysicalMaterial({ color: 0x5f4be8, roughness: 0.2, metalness: 0.25, clearcoat: 1, clearcoatRoughness: 0.08, emissive: VIOLET, emissiveIntensity: 0.18 }),
    lit: new MeshPhysicalMaterial({ color: 0x5b45f0, roughness: 0.3, clearcoat: 1, emissive: 0x5a3ff5, emissiveIntensity: 0.8 }),
    lilac: new MeshPhysicalMaterial({ color: LILAC, roughness: 0.3, clearcoat: 1, emissive: LILAC, emissiveIntensity: 0.35 }),
    cyan: new MeshPhysicalMaterial({ color: CYAN, roughness: 0.3, clearcoat: 1, emissive: CYAN, emissiveIntensity: 0.55 }),
    white: new MeshBasicMaterial({ color: 0xffffff }),
  };
  m.theme = (light) => {
    m.body.color.set(light ? 0xf2f1f9 : 0x17171d);
    m.panel.color.set(light ? 0xe2e0f0 : 0x24242d);
    m.soft.color.set(light ? 0xc9c5e0 : 0x3b3b49);
    m.lit.emissiveIntensity = light ? 0.35 : 0.8;
  };
  return m;
}

let glowMap = null;
function glow(color, size, opacity) {
  if (!glowMap) {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const g = c.getContext('2d');
    const r = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    r.addColorStop(0, 'rgba(255,255,255,1)');
    r.addColorStop(0.35, 'rgba(255,255,255,.35)');
    r.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = r;
    g.fillRect(0, 0, 128, 128);
    glowMap = new CanvasTexture(c);
  }
  const s = new Sprite(new SpriteMaterial({ map: glowMap, color, transparent: true, opacity, depthWrite: false, blending: AdditiveBlending }));
  s.scale.setScalar(size);
  s.userData.glow = opacity;
  return s;
}

// ---- the Safful mark as a solid. Same outlines as public/logo-mark.svg (straight lines only), box 25 11.2 50 74
const MARK = [
  'M34.8 13.1L35.6 13.4L38.4 15L40.2 15.8L41.6 16.6L43.6 17.9L45 19.2L47.1 21.5L48.5 23.6L49.6 25.8L50.6 28.6L51.3 31.6L51.8 35.1L51.8 38.6L51.5 41.9L50.6 46.4L49.7 49.6L49.1 50.9L48.7 51.7L46.9 53.9L48.3 55.1L50.4 53L51.4 51.7L52.6 49.7L53.5 47.7L54.2 45.5L54.8 42.7L55.1 39.4L55.2 36.4L55 33.3L54.5 30.2L53.7 27.3L52.6 24.1L51.5 21.8L50 19.7L48.5 17.9L46.8 16.4L44.6 15L42.2 13.9L39.8 12.9L38.3 12.7L35.5 12.8L34.8 12.7Z',
  'M27.6 36.3L28.1 34.9L28.4 34.5L28.6 34.3L30.2 33.8L31.9 33.4L34.2 33L36 32.7L37.3 32.6L38.9 32.7L40.5 32.8L41.7 33L42.7 33.2L43.6 33.6L45.1 34.6L46.2 35.6L47 36.8L47.8 38.8L48 40.3L48.1 42L48 43.8L47.8 45.3L47.4 46.8L46.7 48.3L46.1 49.4L45.5 50L44.4 50.6L45.2 52.2L46.7 51.7L47.8 51.1L49 50L49.8 48.8L50.4 47.6L50.9 45.7L51.2 43.6L51.3 41.2L51.2 39.1L50.9 37.6L50.3 35.9L49.6 34.5L48.9 33.4L47.8 32.3L46.5 31.3L45 30.5L43.7 30L42.3 29.6L40.9 29.4L39 29.3L37.2 29.4L35.2 29.6L33.3 29.9L29 31L27.8 31.5L27.1 32.1L26.7 32.5L26.4 33.1L26.2 33.7L26 35.9Z',
  'M44.1 50.3L38.8 53.3L36.9 54.6L35.6 55.8L34.4 57.1L33.4 58.4L32.5 59.8L31.6 61.4L31 63L30.4 65L29.9 66.9L29.9 68.1L30.2 69.3L30.5 70.2L31.4 71.8L31.8 71.8L31.8 70.8L31.9 69.8L32.6 67.8L33 66L33.5 64.6L34.2 62.9L35.5 60.9L37.1 59L39 57.2L45.5 52.5Z',
  'M47 55.9L52 58.3L54.5 59.6L57.2 61.3L60.4 63.4L62.5 64.9L64.7 66.6L66.4 68.3L67.5 69.5L68.5 70.8L69.3 72.1L70 73.3L72.3 78.4L72.8 80.5L73.1 82.9L73.3 82.9L73.8 77.8L73.7 75.6L73.4 73.9L73 72.5L72 70.5L70.8 68.7L69.4 66.9L67.7 64.9L65.3 62.8L63.1 61L60.5 59.2L57.6 57.5L54.7 55.9L52.2 54.7L48.2 53.1Z',
];
function logo(height, depth, mat) {
  const shapes = MARK.map((d) => new Shape(d.slice(1, -1).split('L').map((p) => { const [x, y] = p.split(' ').map(Number); return new Vector2(x - 50, 48.2 - y); })));
  const scale = height / 74;
  const geo = new ExtrudeGeometry(shapes, { depth: depth / scale, bevelEnabled: true, bevelSize: 0.35, bevelThickness: 0.9, bevelSegments: 4 });
  geo.translate(0, 0, -depth / scale / 2);
  geo.scale(scale, scale, scale);
  return new Mesh(geo, mat);
}

// ---------------------------------------------------------------- phone <-> bot, with messages travelling over the cable
function pairScene(root, m) {
  const phone = new Group();
  phone.add(box(1.5, 2.9, 0.2, 0.1, m.body, 6));
  const screen = box(1.34, 2.72, 0.04, 0.02, m.panel, 3);
  screen.position.z = 0.1;
  phone.add(screen);
  const speaker = box(0.34, 0.07, 0.03, 0.014, m.body, 3);
  speaker.position.set(0, 1.2, 0.135);
  phone.add(speaker);
  const bubbles = [[-0.18, 0.72, 0.78, m.soft], [0.2, 0.34, 0.7, m.lit], [-0.24, -0.04, 0.62, m.soft], [0.12, -0.42, 0.86, m.lit], [-0.1, -0.8, 0.9, m.soft]].map(([x, y, w, mat], i) => {
    const b = box(w, 0.26, 0.1, 0.05, mat, 4);
    b.position.set(x, y, 0.2);
    b.userData.at = i;
    phone.add(b);
    return b;
  });
  phone.position.set(-2.5, 0, 0);
  root.add(phone);

  const bot = new Group();
  const tile = box(2.5, 2.5, 0.42, 0.2, m.body, 7);
  bot.add(tile);
  const mark = logo(1.95, 0.28, m.violet);
  mark.position.z = 0.42;
  bot.add(mark);
  const halo = glow(VIOLET, 5.4, 0.55);
  halo.position.z = -0.7;
  bot.add(halo);
  const ring = new Mesh(new TorusGeometry(1.95, 0.022, 10, 120), m.lilac);
  bot.add(ring);
  const moon = new Mesh(new SphereGeometry(0.12, 24, 16), m.cyan);
  moon.add(glow(CYAN, 0.8, 0.7));
  bot.add(moon);
  bot.position.set(2.35, 0, 0);
  root.add(bot);

  const curve = new CatmullRomCurve3([[-1.75, -0.35, 0], [-0.95, -0.75, 0.35], [0, -0.15, 0.55], [0.6, 0.15, 0.3], [1.12, 0, 0]].map((p) => new Vector3(...p)));
  root.add(new Mesh(new TubeGeometry(curve, 80, 0.035, 10), m.soft));
  const pulses = [0, 1, 2, 3].map((i) => {
    const color = i % 2 ? CYAN : LILAC;
    const p = new Mesh(new SphereGeometry(0.075, 16, 12), i % 2 ? m.cyan : m.lilac);
    p.add(glow(color, 0.75, 0.9));
    p.userData = { off: i / 4, back: i % 2 === 1 };
    root.add(p);
    return p;
  });
  return {
    size: [9, 3.7],
    tick(t) {
      phone.rotation.set(Math.sin(t * 0.7) * 0.04, 0.42 + Math.sin(t * 0.5) * 0.08, 0.04);
      phone.position.y = Math.sin(t * 0.9) * 0.07;
      bot.rotation.set(Math.sin(t * 0.6 + 1) * 0.06, -0.4 + Math.sin(t * 0.45) * 0.1, 0);
      bot.position.y = Math.sin(t * 0.8 + 2) * 0.07;
      mark.position.z = 0.42 + Math.sin(t * 1.3) * 0.04;
      ring.rotation.set(1.25, 0.25 + Math.sin(t * 0.3) * 0.12, 0);
      moon.position.set(1.95 * Math.cos(t * 0.8), 1.95 * Math.sin(t * 0.8), 0).applyEuler(ring.rotation);
      halo.material.opacity = halo.userData.now * (0.85 + Math.sin(t * 1.6) * 0.15);
      for (const p of pulses) {
        const k = (t * 0.28 + p.userData.off) % 1;
        curve.getPointAt(p.userData.back ? 1 - k : k, p.position);
        p.scale.setScalar(Math.sin(k * Math.PI) * 0.6 + 0.5);
      }
      for (const b of bubbles) {
        const k = Math.max(0, Math.sin(t * 1.1 - b.userData.at * 0.8));
        b.position.z = 0.2 + k * 0.1;
      }
    },
  };
}

// ---------------------------------------------------------------- a cube of plugin blocks that keeps turning its layers
function storeScene(root, m) {
  const cube = new Group();
  root.add(cube);
  const halo = glow(VIOLET, 8, 0.5);
  halo.position.z = -2.2;
  root.add(halo);
  const PITCH = 0.92;
  const faces = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]].map((f) => new Vector3(...f));
  const blockGeo = new RoundedBoxGeometry(0.86, 0.86, 0.86, 5, 0.13);
  const tileGeo = new RoundedBoxGeometry(0.62, 0.62, 0.06, 4, 0.028);
  const blocks = [];
  let n = 0;
  for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) for (let z = -1; z <= 1; z++) {
    if (!x && !y && !z) continue;
    const b = new Group();
    b.add(new Mesh(blockGeo, m.body));
    for (const f of faces) {
      if (f.x * x + f.y * y + f.z * z !== 1) continue;
      n = (n * 73 + 41) % 997; // the same mix of tiles on every visit
      const mat = n % 7 < 2 ? m.lit : n % 7 === 2 ? m.violet : n % 23 === 3 ? m.cyan : m.panel;
      const tile = new Mesh(tileGeo, mat);
      tile.position.copy(f).multiplyScalar(0.425);
      tile.quaternion.setFromUnitVectors(new Vector3(0, 0, 1), f);
      b.add(tile);
    }
    b.position.set(x, y, z).multiplyScalar(PITCH);
    cube.add(b);
    blocks.push(b);
  }
  const chips = [[-2.9, 1.0, 0.4, m.lit], [3.0, 0.55, 0.2, m.lilac], [2.6, -1.25, 0.8, m.panel], [-2.7, -1.05, 0.7, m.cyan]].map(([x, y, z, mat], i) => {
    const c = box(0.5, 0.5, 0.5, 0.11, mat, 5);
    c.position.set(x, y, z);
    c.userData = { y, i };
    root.add(c);
    return c;
  });
  const TURN = 0.9;
  const REST = 0.55;
  let move = null;
  let next = 1.2;
  let step = 0;
  const q = new Quaternion();
  const mat4 = new Matrix4();
  const place = (angle) => {
    q.setFromAxisAngle(move.axis, angle);
    for (const it of move.items) {
      it.b.position.copy(it.p).applyQuaternion(q);
      it.b.quaternion.copy(q).multiply(it.r);
    }
  };
  return {
    size: [7.6, 4.6],
    tick(t) {
      cube.rotation.set(0.46 + Math.sin(t * 0.4) * 0.06, -0.72 + t * 0.12, 0);
      cube.position.y = Math.sin(t * 0.8) * 0.06;
      halo.material.opacity = halo.userData.now * (0.85 + Math.sin(t * 1.2) * 0.15);
      for (const c of chips) {
        c.position.y = c.userData.y + Math.sin(t * 0.9 + c.userData.i * 1.7) * 0.16;
        c.rotation.set(t * 0.3 + c.userData.i, t * 0.4 + c.userData.i, 0);
      }
      if (!move && t >= next) {
        const key = ['x', 'y', 'z'][(step * 2 + (step >> 2)) % 3];
        const layer = [1, -1, 0][(step * 5 + 1) % 3];
        const axis = new Vector3();
        axis[key] = 1;
        move = { at: t, axis, dir: step % 2 ? 1 : -1, items: blocks.filter((b) => Math.round(b.position[key] / PITCH) === layer).map((b) => ({ b, p: b.position.clone(), r: b.quaternion.clone() })) };
        step += 1;
      }
      if (move) {
        const k = Math.min(1, (t - move.at) / TURN);
        place(move.dir * (Math.PI / 2) * ease(k));
        if (k === 1) {
          // back onto the grid, so rounding errors never add up
          for (const { b } of move.items) {
            b.position.set(...b.position.toArray().map((v) => Math.round(v / PITCH) * PITCH));
            mat4.makeRotationFromQuaternion(b.quaternion);
            mat4.elements.forEach((v, i) => { mat4.elements[i] = Math.round(v); });
            b.quaternion.setFromRotationMatrix(mat4);
          }
          move = null;
          next = t + REST;
        }
      }
    },
  };
}

// ---------------------------------------------------------------- a control deck: bars, a switch and a dial
function dashScene(root, m) {
  const deck = new Group();
  root.add(deck);
  const halo = glow(VIOLET, 7.5, 0.42);
  halo.position.set(0, 0.2, -1.6);
  root.add(halo);
  deck.add(box(5.6, 0.32, 3.1, 0.15, m.body, 7));
  const plate = box(5.2, 0.08, 2.7, 0.04, m.panel, 4);
  plate.position.y = 0.17;
  deck.add(plate);
  const bars = [0.7, 1.15, 0.85, 1.5, 1.2].map((h, i) => {
    const b = box(0.36, 1, 0.36, 0.1, i === 3 ? m.lit : i % 2 ? m.violet : m.lilac, 5);
    b.position.x = -2.15 + i * 0.54;
    b.position.z = -0.35;
    b.userData = { h, i };
    deck.add(b);
    return b;
  });
  const track = box(1.15, 0.16, 0.56, 0.08, m.lit, 6);
  track.position.set(-1.6, 0.28, 0.85);
  const knob = new Mesh(new SphereGeometry(0.25, 32, 24), m.white);
  knob.position.set(-1.3, 0.42, 0.85);
  deck.add(track, knob);
  const dial = new Group();
  dial.add(new Mesh(new TorusGeometry(0.72, 0.11, 20, 80), m.soft));
  const arc = new Mesh(new TorusGeometry(0.72, 0.125, 20, 80, Math.PI * 1.35), m.lit);
  dial.add(arc);
  const mark = logo(0.92, 0.14, m.violet);
  dial.add(mark);
  dial.position.set(1.55, 1.12, -0.25);
  deck.add(dial);
  const keys = [0, 1, 2, 3].map((i) => {
    const k = box(0.5, 0.2, 0.5, 0.08, i === 1 ? m.cyan : m.soft, 5);
    k.position.set(0.05 + i * 0.64, 0.3, 0.85);
    deck.add(k);
    return k;
  });
  return {
    size: [6.6, 3.7],
    lift: 0.45,
    tick(t) {
      deck.rotation.set(0.42 + Math.sin(t * 0.5) * 0.03, -0.42 + Math.sin(t * 0.35) * 0.16, 0);
      deck.position.y = -0.5 + Math.sin(t * 0.8) * 0.06;
      halo.material.opacity = halo.userData.now * (0.85 + Math.sin(t * 1.4) * 0.15);
      for (const b of bars) {
        const h = b.userData.h * (0.82 + 0.28 * Math.sin(t * 1.1 + b.userData.i * 1.3));
        b.scale.y = h;
        b.position.y = 0.2 + h / 2;
      }
      const on = ease(Math.min(1, Math.max(0, (Math.sin(t * 0.9) + 0.35) / 0.7)));
      knob.position.x = -1.9 + on * 0.6;
      arc.rotation.z = t * 0.5;
      mark.rotation.y = Math.sin(t * 0.7) * 0.35;
      keys.forEach((k, i) => { k.position.y = 0.3 - 0.09 * Math.max(0, Math.sin(t * 1.6 - i * 1.5)) ** 6; });
    },
  };
}

// ---------------------------------------------------------------- sign in: a code appears on the phone, then the lock opens
function authScene(root, m) {
  const halo = glow(VIOLET, 6.6, 0.45);
  halo.position.set(0.3, 0, -1.8);
  root.add(halo);

  const phone = new Group();
  phone.add(box(1.75, 3.35, 0.2, 0.16, m.body, 7));
  const screen = box(1.52, 3.1, 0.06, 0.1, m.panel, 5);
  screen.position.z = 0.1;
  phone.add(screen);
  const ear = box(0.4, 0.07, 0.04, 0.03, m.soft, 3);
  ear.position.set(0, 1.36, 0.15);
  const button = box(1.16, 0.32, 0.08, 0.1, m.lit, 5);
  button.position.set(0, -1.08, 0.16);
  phone.add(ear, button);
  const bubble = box(1.16, 0.5, 0.07, 0.12, m.soft, 5);
  bubble.position.set(0, 0.86, 0.15);
  phone.add(bubble);
  const cells = [0, 1, 2, 3, 4, 5].map((i) => {
    const cell = new Group();
    const off = new Mesh(new SphereGeometry(0.075, 24, 16), m.soft);
    const on = new Mesh(new SphereGeometry(0.085, 24, 16), m.cyan);
    cell.add(off, on);
    cell.position.set((i - 2.5) * 0.215, 0.12, 0.17);
    phone.add(cell);
    return { off, on };
  });
  phone.position.set(-1.05, 0.05, -0.2);
  root.add(phone);

  const lock = new Group();
  lock.add(box(1.6, 1.3, 0.56, 0.2, m.violet, 7));
  const face = logo(0.86, 0.1, m.white);
  face.position.z = 0.32;
  lock.add(face);
  // the shackle turns around its left leg
  const shackle = new Group();
  shackle.position.set(-0.45, 0.6, 0);
  const curve = new CatmullRomCurve3([[0, -0.15], [0, 0.35], [0.1, 0.66], [0.45, 0.83], [0.8, 0.66], [0.9, 0.35], [0.9, -0.05]].map(([x, y]) => new Vector3(x, y, 0)));
  shackle.add(new Mesh(new TubeGeometry(curve, 60, 0.115, 18), m.lilac));
  lock.add(shackle);
  lock.position.set(1.0, -0.55, 0.65);
  root.add(lock);

  return {
    size: [5.4, 4.3],
    lift: 0.15,
    tick(t) {
      const p = (t * 0.17) % 1; // one round: digits come in, the lock opens, it closes again
      phone.rotation.set(0.02, 0.36 + Math.sin(t * 0.5) * 0.08, 0.03);
      phone.position.y = 0.05 + Math.sin(t * 0.9) * 0.05;
      const gone = ease(Math.min(1, Math.max(0, (p - 0.9) / 0.08)));
      cells.forEach((c, i) => {
        const k = ease(Math.min(1, Math.max(0, (p - 0.06 - i * 0.055) / 0.05))) * (1 - gone);
        c.on.scale.setScalar(Math.max(0.001, k));
        c.off.visible = k < 0.6;
      });
      const open = ease(Math.min(1, Math.max(0, (p - 0.46) / 0.1))) * (1 - gone);
      shackle.position.y = 0.6 + open * 0.24;
      shackle.rotation.y = -open * 0.75;
      button.position.z = 0.16 - 0.05 * Math.max(0, 1 - Math.abs(p - 0.43) / 0.03);
      lock.rotation.set(0.05, -0.32 + Math.sin(t * 0.6) * 0.12, -0.03);
      lock.position.y = -0.55 + Math.sin(t * 0.9 + 1.4) * 0.07;
      halo.material.opacity = halo.userData.now * (0.75 + 0.35 * open);
    },
  };
}

// ---------------------------------------------------------------- the admin page: every light is a bot that is online, on its way around the mark
// The page sends window 'safful-bots' events: { bots: [{ key, label, fresh }], pick: key }. Without bots only the empty tracks are drawn.
const SHELLS = [{ r: 2.15, tilt: [1.2, 0.35], speed: 0.16 }, { r: 2.95, tilt: [1.38, -0.42], speed: -0.11 }, { r: 3.75, tilt: [1.28, 0.12], speed: 0.075 }, { r: 4.5, tilt: [1.44, -0.16], speed: -0.055 }];
const MOST = 400; // more bots than this are still counted on the page
const hash = (t) => { let h = 2166136261; for (const c of String(t)) h = Math.imul(h ^ c.codePointAt(0), 16777619); h = Math.imul(h ^ (h >>> 15), 2246822507); return ((h ^ (h >>> 13)) >>> 0) / 4294967296; };
function nameTag(text) {
  const c = document.createElement('canvas');
  const g = c.getContext('2d');
  const font = '600 34px ui-sans-serif, system-ui, "Segoe UI", Roboto, Arial, sans-serif';
  g.font = font;
  const w = Math.min(420, Math.ceil(g.measureText(text).width));
  c.width = w + 44;
  c.height = 60;
  g.font = font;
  g.fillStyle = 'rgba(13,13,18,.86)';
  g.strokeStyle = 'rgba(183,171,255,.55)';
  g.lineWidth = 2;
  g.beginPath();
  g.roundRect(1, 1, c.width - 2, c.height - 2, 29);
  g.fill();
  g.stroke();
  g.fillStyle = '#f4f4f6';
  g.textBaseline = 'middle';
  g.fillText(text, 22, 31, w);
  const map = new CanvasTexture(c);
  const s = new Sprite(new SpriteMaterial({ map, transparent: true, opacity: 0, depthWrite: false, depthTest: false }));
  s.userData.tag = true;
  s.scale.set((c.width / 60) * 0.34, 0.34, 1);
  s.renderOrder = 5;
  return s;
}
function orbitScene(root, m) {
  const world = new Group();
  root.add(world);
  const halo = glow(VIOLET, 7, 0.6);
  world.add(halo);
  const core = new Group();
  const mark = logo(1.75, 0.34, m.violet);
  core.add(mark);
  world.add(core);
  const shell = new Mesh(new IcosahedronGeometry(1.42, 2), new MeshBasicMaterial({ color: LILAC, wireframe: true, transparent: true, opacity: 0.13 }));
  world.add(shell);

  const tracks = SHELLS.map((s) => {
    const g = new Group();
    g.rotation.set(s.tilt[0], s.tilt[1], 0);
    g.add(new Mesh(new TorusGeometry(s.r, 0.009, 6, 160), new MeshBasicMaterial({ color: VIOLET, transparent: true, opacity: 0.34 })));
    world.add(g);
    g.updateMatrix();
    return g;
  });
  const dots = new InstancedMesh(new SphereGeometry(0.085, 18, 12), new MeshBasicMaterial({ color: 0xffffff }), MOST);
  dots.count = 0;
  dots.frustumCulled = false;
  world.add(dots);
  // a fine line from the core to the bots that just came online
  const beamGeo = new BufferGeometry();
  const beamPos = new Float32Array(12 * 6);
  beamGeo.setAttribute('position', new BufferAttribute(beamPos, 3));
  const beams = new LineSegments(beamGeo, new LineBasicMaterial({ color: CYAN, transparent: true, opacity: 0.4 }));
  beams.frustumCulled = false;
  world.add(beams);
  const lights = Array.from({ length: 24 }, () => { const s = glow(LILAC, 0.62, 0.8); s.visible = false; world.add(s); return s; });

  let bots = [];
  let pick = '';
  let clock = 0;
  const tags = new Map(); // key -> sprite
  const at = new Vector3();
  const mat4 = new Matrix4();
  const place = (b, t) => {
    const s = SHELLS[b.shell];
    const a = b.angle + t * s.speed;
    const r = s.r + b.off;
    return at.set(Math.cos(a) * r, Math.sin(a) * r, b.lift).applyMatrix4(tracks[b.shell].matrix);
  };
  const take = (list) => {
    const old = new Map(bots.map((b) => [b.key, b]));
    bots = list.slice(0, MOST).map((b, i) => {
      const h = hash(b.key);
      const was = old.get(b.key);
      // the first ones near the core, the more bots the more tracks
      const shellNo = was ? was.shell : Math.floor(hash(`${b.key}s`) * Math.min(SHELLS.length, 1 + Math.ceil(list.length / 7)));
      return { key: b.key, label: b.label, fresh: b.fresh, i, shell: shellNo, angle: h * Math.PI * 2, off: (hash(`${b.key}o`) - 0.5) * 0.24, lift: (hash(`${b.key}l`) - 0.5) * 0.24, born: was ? was.born : clock };
    });
    dots.count = bots.length;
    const white = new Color(0xe9e5ff);
    const lilac = new Color(LILAC);
    const cyan = new Color(CYAN);
    bots.forEach((b, i) => dots.setColorAt(i, b.fresh ? cyan : i % 3 ? lilac : white));
    if (dots.instanceColor) dots.instanceColor.needsUpdate = true;
    const named = new Set(bots.filter((b) => b.label).slice(0, 10).map((b) => b.key));
    for (const b of bots) if (named.has(b.key) && (!tags.has(b.key) || tags.get(b.key).userData.text !== b.label)) {
      if (tags.has(b.key)) drop(b.key);
      const s = nameTag(b.label);
      s.userData.text = b.label;
      world.add(s);
      tags.set(b.key, s);
    }
    for (const key of [...tags.keys()]) if (!named.has(key) && key !== pick) drop(key);
  };
  const drop = (key) => {
    const s = tags.get(key);
    world.remove(s);
    s.material.map.dispose();
    s.material.dispose();
    tags.delete(key);
  };
  const choose = (key) => {
    pick = key || '';
    const b = bots.find((x) => x.key === pick);
    if (b && b.label && !tags.has(b.key)) {
      const s = nameTag(b.label);
      s.userData.text = b.label;
      world.add(s);
      tags.set(b.key, s);
    }
  };

  // turned with a finger or the mouse; it goes back to turning by itself
  let spin = 0;
  let tilt = 0;
  let push = 0;
  return {
    size: [9.4, 5.9],
    aside: true,
    interactive(el, redraw) {
      let from = null;
      el.style.touchAction = 'pan-y';
      el.addEventListener('pointerdown', (e) => { from = { x: e.clientX, y: e.clientY }; el.setPointerCapture(e.pointerId); el.classList.add('held'); });
      el.addEventListener('pointermove', (e) => {
        if (!from) return;
        push = (e.clientX - from.x) * 0.006;
        spin += push;
        tilt = Math.max(-0.7, Math.min(0.7, tilt + (e.clientY - from.y) * 0.004));
        from = { x: e.clientX, y: e.clientY };
        redraw();
      });
      const end = () => { from = null; el.classList.remove('held'); };
      el.addEventListener('pointerup', end);
      el.addEventListener('pointercancel', end);
      window.addEventListener('safful-bots', (e) => {
        const d = e.detail || {};
        if (Array.isArray(d.bots)) take(d.bots);
        if ('pick' in d) choose(d.pick);
        redraw(true);
      });
    },
    tick(t) {
      clock = t;
      push *= 0.94;
      spin += push * 0.15;
      world.rotation.set(tilt, spin + Math.sin(t * 0.14) * 0.3, 0);
      core.rotation.y = -spin + Math.sin(t * 0.5) * 0.45; // the mark keeps looking at you
      core.position.y = Math.sin(t * 0.9) * 0.05;
      shell.rotation.set(t * 0.07, t * 0.1, 0);
      halo.material.opacity = halo.userData.now * (0.82 + Math.sin(t * 1.3) * 0.18);
      let n = 0;
      let k = 0;
      for (const b of bots) {
        const p = place(b, t);
        const age = Math.min(1, Math.max(0, (t - b.born) / 1.2));
        const grow = ease(age);
        const size = grow * (b.key === pick ? 2.1 : b.fresh ? 1.25 + Math.sin(t * 3 + b.angle) * 0.2 : 0.8 + hash(b.key) * 0.45);
        p.multiplyScalar(0.25 + 0.75 * grow); // it flies out from the core
        mat4.makeScale(size, size, size).setPosition(p);
        dots.setMatrixAt(b.i, mat4);
        if (k < lights.length && (b.i < 20 || b.key === pick || b.fresh)) {
          const s = lights[k++];
          s.visible = true;
          s.position.copy(p);
          s.scale.setScalar(b.key === pick ? 1.4 : 0.62 * size);
          s.material.color.set(b.fresh ? CYAN : LILAC);
          s.material.opacity = s.userData.now;
        }
        if (b.fresh && n < 12) {
          beamPos.set([0, 0, 0, p.x, p.y, p.z], n * 6);
          n += 1;
        }
        const tag = tags.get(b.key);
        if (tag) {
          tag.position.copy(p);
          tag.position.y += 0.36;
          // names at the back step aside, and with one picked the others do too
          const front = at.copy(p).applyEuler(world.rotation).z;
          const want = pick ? (b.key === pick ? 1 : 0.08) : Math.min(1, Math.max(0, (front + 0.9) / 1.6));
          tag.material.opacity = want * grow;
          tag.visible = tag.material.opacity > 0.03;
        }
      }
      for (; k < lights.length; k++) lights[k].visible = false;
      beamGeo.setDrawRange(0, n * 2);
      beamGeo.attributes.position.needsUpdate = true;
      dots.instanceMatrix.needsUpdate = true;
    },
  };
}

const SCENES = { pair: pairScene, store: storeScene, dash: dashScene, auth: authScene, orbit: orbitScene };

function mount(el) {
  const make = SCENES[el.dataset.scene];
  if (!make) return;
  let renderer;
  try {
    renderer = new WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'low-power' });
  } catch (err) {
    el.classList.add('off');
    return;
  }
  renderer.toneMapping = NeutralToneMapping;
  const canvas = renderer.domElement;
  canvas.setAttribute('aria-hidden', 'true');
  el.appendChild(canvas);

  const scene = new Scene();
  const pmrem = new PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  pmrem.dispose();
  const camera = new PerspectiveCamera(26, 1, 0.1, 60);
  const key = new DirectionalLight(0xffffff, 1.3);
  key.position.set(3, 6, 6);
  const rim = new PointLight(VIOLET, 60, 20);
  rim.position.set(-4, 2, -3);
  const fill = new PointLight(CYAN, 14, 16);
  fill.position.set(4, -3, 3);
  const root = new Group();
  scene.add(key, rim, fill, root);
  const m = materials();
  const view = make(root, m);

  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  let shown = false;
  let raf = 0;
  let time = 0.9; // a good looking moment for the still picture
  let last = 0;
  const aim = new Vector2();
  const now = new Vector2();

  const draw = () => {
    root.rotation.set(now.y * 0.16, now.x * 0.24, 0);
    view.tick(time);
    renderer.render(scene, camera);
  };
  const frame = (ms) => {
    raf = requestAnimationFrame(frame);
    time += Math.min(0.05, (ms - last) / 1000 || 0); // after a pause it goes on where it was
    last = ms;
    now.lerp(aim, 0.06);
    draw();
  };
  const update = () => {
    const run = shown && !document.hidden && !calm.matches;
    if (run && !raf) {
      last = performance.now();
      raf = requestAnimationFrame(frame);
    } else if (!run) {
      cancelAnimationFrame(raf);
      raf = 0;
      if (shown) draw();
    }
  };
  const resize = () => {
    const w = el.clientWidth;
    const h = el.clientHeight;
    if (!w || !h) return;
    renderer.setPixelRatio(Math.min(2, devicePixelRatio || 1));
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    const tan = Math.tan((camera.fov * Math.PI) / 360);
    camera.position.set(0, view.lift || 0, Math.max(view.size[1] / 2 / tan, view.size[0] / 2 / tan / camera.aspect) + 1.2);
    camera.lookAt(0, 0, 0);
    // room for the text on the left of a wide page, or above it on a phone
    if (view.aside) {
      if (w > 860) camera.setViewOffset(w, h, -Math.min(190, w * 0.11), 0, w, h);
      else camera.setViewOffset(w, h, 0, -h * 0.13, w, h);
    }
    camera.updateProjectionMatrix();
    if (!raf) draw();
  };
  const theme = () => {
    const light = document.documentElement.getAttribute('data-theme') === 'light';
    m.theme(light);
    renderer.toneMappingExposure = light ? 1.05 : 1;
    scene.environmentIntensity = light ? 0.9 : 0.55;
    scene.traverse((o) => {
      if (!o.isSprite || o.userData.tag) return;
      // light added to a white page cannot be seen, so there it is painted on instead
      o.material.blending = light ? NormalBlending : AdditiveBlending;
      o.userData.now = o.material.opacity = o.userData.glow * (light ? 0.6 : 1);
      o.material.needsUpdate = true;
    });
    if (!raf) draw();
  };

  // redraw(true): something came in, so a still picture shows it finished
  if (view.interactive) view.interactive(el, (jump) => { if (raf) return; if (jump) { draw(); time += 1.3; } draw(); });
  theme();
  resize();
  new ResizeObserver(resize).observe(el);
  new IntersectionObserver((e) => { shown = e[e.length - 1].isIntersecting; update(); }).observe(el);
  document.addEventListener('visibilitychange', update);
  calm.addEventListener('change', update);
  window.addEventListener('safful-theme', theme);
  window.addEventListener('pointermove', (e) => aim.set((e.clientX / innerWidth) * 2 - 1, (e.clientY / innerHeight) * 2 - 1), { passive: true });
  canvas.addEventListener('webglcontextlost', () => { shown = false; update(); el.classList.add('off'); });
  el.classList.add('on');
}

for (const el of document.querySelectorAll('.scene3d')) mount(el);
