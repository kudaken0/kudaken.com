// 3D のページ(/3d/)の空間(WebGL / OGL)。
// 真ん中に厚みのある K のロゴ、そのまわりの輪に作品のパネル、外側の輪にセクションの名前、遠くに星。
// ドラッグで回り込み、ホイールやピンチで寄ったり離れたりできる。パネルや名前を押すと onPick が呼ばれる。
import { Renderer, Camera, Transform, Program, Mesh, Geometry, Plane, Texture, Orbit, Raycast, Vec3 } from 'ogl';

// ---------- K のロゴ(サイトのロゴと同じ座標を、厚みのある形にする) ----------
const K_SCALE = 0.009; // ロゴの座標 → 空間の大きさ(高さが約 2.8)
const K_DEPTH = 0.42;
const K_PARTS = [
  { pts: [[160, 100], [214, 100], [214, 407], [160, 407]], blue: 0, z: 0 },
  // 斜めの腕は、下の端を青い帯の中まで伸ばす(平らに切ると、帯とのあいだに欠けができる)
  { pts: [[313, 100], [390, 100], [249, 241], [172, 241]], blue: 0, z: 0 },
  // 青い帯は白い部分より少し厚くし、前にも後ろにも同じだけ突き抜けさせる
  // (同じ厚みだと重なる面がちらつく。前だけ出すと、後ろから見たときに形が違った)
  { pts: [[159, 145], [411, 397], [325, 397], [159, 231]], blue: 1, z: 0, depth: K_DEPTH + 0.14 },
];

function kGeometry(gl) {
  const position = [], normal = [], grad = [], blue = [];
  const push = (p, n, g, b) => { position.push(...p); normal.push(...n); grad.push(g); blue.push(b); };
  for (const part of K_PARTS) {
    // 2D の点(ロゴの座標)を空間へ。y は上向きにする
    let pts = part.pts.map(([x, y]) => ({ x: (x - 285) * K_SCALE, y: -(y - 253) * K_SCALE, g: ((x - 159) + (y - 145)) / 504 }));
    // 反時計回りにそろえる(側面の向きを外にするため)
    let area = 0;
    pts.forEach((a, i) => { const b = pts[(i + 1) % pts.length]; area += a.x * b.y - b.x * a.y; });
    if (area < 0) pts = pts.reverse();
    const depth = part.depth || K_DEPTH;
    const zf = part.z + depth / 2, zb = part.z - depth / 2;
    for (let i = 1; i + 1 < pts.length; i++) {
      for (const p of [pts[0], pts[i], pts[i + 1]]) push([p.x, p.y, zf], [0, 0, 1], p.g, part.blue);
      for (const p of [pts[0], pts[i + 1], pts[i]]) push([p.x, p.y, zb], [0, 0, -1], p.g, part.blue);
    }
    pts.forEach((a, i) => {
      const b = pts[(i + 1) % pts.length];
      const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      const n = [(b.y - a.y) / len, -(b.x - a.x) / len, 0];
      for (const [p, z] of [[a, zf], [a, zb], [b, zb], [a, zf], [b, zb], [b, zf]]) push([p.x, p.y, z], n, p.g, part.blue);
    });
  }
  return new Geometry(gl, {
    position: { size: 3, data: new Float32Array(position) },
    normal: { size: 3, data: new Float32Array(normal) },
    aGrad: { size: 1, data: new Float32Array(grad) },
    aBlue: { size: 1, data: new Float32Array(blue) },
  });
}

const kVertex = /* glsl */ `
  attribute vec3 position;
  attribute vec3 normal;
  attribute float aGrad;
  attribute float aBlue;
  uniform mat4 modelViewMatrix;
  uniform mat4 projectionMatrix;
  uniform mat3 normalMatrix;
  varying vec3 vNormal;
  varying vec3 vView;
  varying float vGrad;
  varying float vBlue;
  void main() {
    vNormal = normalize(normalMatrix * normal);
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vView = mv.xyz;
    vGrad = aGrad;
    vBlue = aBlue;
    gl_Position = projectionMatrix * mv;
  }
`;
const kFragment = /* glsl */ `
  precision highp float;
  varying vec3 vNormal;
  varying vec3 vView;
  varying float vGrad;
  varying float vBlue;
  // サイトの青のグラデーション(#0010ff → #1e8bff → #00aaff → #5a4dff)
  vec3 grad(float t) {
    vec3 c0 = vec3(0.0, 0.063, 1.0), c1 = vec3(0.118, 0.545, 1.0), c2 = vec3(0.0, 0.667, 1.0), c3 = vec3(0.353, 0.302, 1.0);
    if (t < 0.45) return mix(c0, c1, t / 0.45);
    if (t < 0.7) return mix(c1, c2, (t - 0.45) / 0.25);
    return mix(c2, c3, (t - 0.7) / 0.3);
  }
  void main() {
    vec3 n = normalize(vNormal);
    vec3 v = normalize(-vView);
    vec3 l = normalize(vec3(0.5, 0.8, 0.6));
    float dif = max(dot(n, l), 0.0);
    float spec = pow(max(dot(n, normalize(l + v)), 0.0), 40.0);
    float rim = pow(1.0 - max(dot(n, v), 0.0), 3.0);
    vec3 base = vBlue > 0.5 ? grad(clamp(vGrad, 0.0, 1.0)) : vec3(0.9, 0.9, 0.93);
    vec3 col = base * (0.32 + 0.78 * dif) + spec * 0.55 + rim * vec3(0.2, 0.45, 1.0) * 0.8;
    gl_FragColor = vec4(col, 1.0);
  }
`;

// ---------- 板(作品のパネルと、セクションの名前) ----------
const boardVertex = /* glsl */ `
  attribute vec3 position;
  attribute vec2 uv;
  uniform mat4 modelViewMatrix;
  uniform mat4 projectionMatrix;
  varying vec2 vUv;
  varying float vDepth;
  void main() {
    vUv = uv;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vDepth = -mv.z;
    gl_Position = projectionMatrix * mv;
  }
`;
// 作品のパネル: 角を丸め、カーソルを合わせると青い縁が光る
const panelFragment = /* glsl */ `
  precision highp float;
  uniform sampler2D tMap;
  uniform float uHover;
  uniform float uAlpha;
  uniform vec2 uSize;
  uniform float uCam;
  varying vec2 vUv;
  varying float vDepth;
  void main() {
    vec2 p = (vUv - 0.5) * uSize;
    vec2 q = abs(p) - (uSize * 0.5 - 0.06);
    float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - 0.06;
    float shape = 1.0 - smoothstep(-0.004, 0.004, d);
    float edge = smoothstep(-0.03, 0.0, d) * shape;
    vec3 col = texture2D(tMap, vUv).rgb;
    col = mix(col * 0.82, col, uHover);
    col += edge * mix(vec3(0.35), vec3(0.0, 0.67, 1.0) * 1.6, uHover);
    // 奥にあるものほど暗く(カメラと K の距離を基準にする。寄っても離れても同じ見え方)
    float fog = smoothstep(uCam + 7.0, uCam - 2.0, vDepth);
    gl_FragColor = vec4(col * mix(0.3, 1.0, fog), shape * uAlpha);
  }
`;
// セクションの名前: 文字の画像(白)を、カーソルを合わせると青くする
const labelFragment = /* glsl */ `
  precision highp float;
  uniform sampler2D tMap;
  uniform float uHover;
  uniform float uAlpha;
  uniform float uCam;
  varying vec2 vUv;
  varying float vDepth;
  void main() {
    vec4 t = texture2D(tMap, vUv);
    vec3 col = mix(vec3(1.0), vec3(0.0, 0.67, 1.0), uHover);
    float fog = mix(0.35, 1.0, smoothstep(uCam + 9.0, uCam - 1.0, vDepth));
    gl_FragColor = vec4(col, t.a * uAlpha * mix(0.88, 1.0, uHover) * fog);
  }
`;

// ---------- 輪の線と星 ----------
const lineVertex = /* glsl */ `
  attribute vec3 position;
  uniform mat4 modelViewMatrix;
  uniform mat4 projectionMatrix;
  void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
`;
const lineFragment = /* glsl */ `
  precision highp float;
  uniform float uAlpha;
  void main() { gl_FragColor = vec4(1.0, 1.0, 1.0, uAlpha); }
`;
const starVertex = /* glsl */ `
  attribute vec3 position;
  attribute float aSize;
  attribute float aPhase;
  uniform mat4 modelViewMatrix;
  uniform mat4 projectionMatrix;
  uniform float uTime;
  uniform float uDpr;
  varying float vAlpha;
  varying float vBlue;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
    gl_PointSize = aSize * uDpr * (24.0 / -mv.z);
    vAlpha = 0.35 + 0.65 * (0.5 + 0.5 * sin(uTime * (0.6 + fract(aPhase) * 1.4) + aPhase * 6.28));
    vBlue = step(0.82, fract(aPhase * 7.13));
  }
`;
const starFragment = /* glsl */ `
  precision highp float;
  varying float vAlpha;
  varying float vBlue;
  void main() {
    float d = length(gl_PointCoord - 0.5);
    float a = smoothstep(0.5, 0.0, d);
    vec3 col = mix(vec3(1.0), vec3(0.3, 0.6, 1.0), vBlue);
    gl_FragColor = vec4(col, a * vAlpha);
  }
`;

const PANEL_W = 1.6, PANEL_H = 1.0;
const RING = 3.4;     // 作品のパネルの輪の半径
const OUTER = 5.4;    // セクションの名前の輪の半径
const LABEL_H = 0.46;

// セクションの名前を画像にする(番号を小さく、名前を大きく)
function labelCanvas(num, name) {
  const c = document.createElement('canvas');
  const ctx = c.getContext('2d');
  const font = '700 120px "Stack Sans Notch", sans-serif';
  ctx.font = font;
  const w = Math.ceil(ctx.measureText(name).width) + 150;
  c.width = w; c.height = 160;
  ctx.font = '700 34px "Stack Sans Notch", sans-serif';
  ctx.fillStyle = '#fff';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(num, 6, 70);
  ctx.font = font;
  ctx.fillText(name, 120, 128);
  return c;
}

const easeOutExpo = t => (t >= 1 ? 1 : 1 - Math.pow(2, -10 * t));

export function createSpace(container, { works, links, reduced, onPick, onHover }) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const renderer = new Renderer({ alpha: true, antialias: true, dpr });
  const gl = renderer.gl;
  gl.clearColor(0, 0, 0, 0);
  container.appendChild(gl.canvas);

  const camera = new Camera(gl, { fov: 42, near: 0.1, far: 80 });
  // 縦長の画面(スマホ)では、全体が入るように少し離れる
  const narrow = container.clientWidth / Math.max(1, container.clientHeight) < 0.8;
  camera.position.set(0, 1.6, narrow ? 26 : 11);
  const orbit = new Orbit(camera, {
    element: gl.canvas,
    target: new Vec3(0, 0, 0),
    enablePan: false,
    ease: reduced ? 1 : 0.12,
    inertia: reduced ? 0 : 0.9,
    rotateSpeed: 0.08,
    zoomSpeed: 0.6,
    minDistance: 5.5,
    maxDistance: narrow ? 34 : 18,
    minPolarAngle: 0.35,
    maxPolarAngle: Math.PI - 0.35,
  });

  const scene = new Transform();
  const camDist = { value: 11 }; // カメラと真ん中の距離(奥を暗くする基準。全部の板で共有)
  const root = new Transform();
  root.setParent(scene);

  // K のロゴ
  const kGroup = new Transform();
  kGroup.setParent(root);
  const kMesh = new Mesh(gl, { geometry: kGeometry(gl), program: new Program(gl, { vertex: kVertex, fragment: kFragment, cullFace: null }) });
  kMesh.setParent(kGroup);

  // 作品のパネルの輪
  const ring = new Transform();
  ring.setParent(root);
  const pickables = [];
  const boards = [];
  const panelGeo = new Plane(gl, { width: PANEL_W, height: PANEL_H });
  works.forEach((work, i) => {
    const texture = new Texture(gl, { generateMipmaps: false, minFilter: gl.LINEAR, wrapS: gl.CLAMP_TO_EDGE, wrapT: gl.CLAMP_TO_EDGE });
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => { texture.image = img; };
    img.src = work.src;
    const program = new Program(gl, {
      vertex: boardVertex,
      fragment: panelFragment,
      transparent: true,
      cullFace: null,
      uniforms: { tMap: { value: texture }, uHover: { value: 0 }, uAlpha: { value: 1 }, uSize: { value: [PANEL_W, PANEL_H] }, uCam: camDist },
    });
    const mesh = new Mesh(gl, { geometry: panelGeo, program });
    const a = (i / works.length) * Math.PI * 2;
    mesh.position.set(Math.sin(a) * RING, [0.55, -0.35, 0.2][i % 3], Math.cos(a) * RING);
    mesh.setParent(ring);
    mesh.item = { type: 'work', index: i, name: work.name };
    mesh.baseY = mesh.position.y;
    pickables.push(mesh);
    boards.push({ mesh, parent: ring, hover: 0, scale: 1 });
  });

  // セクションの名前の輪
  const outer = new Transform();
  outer.setParent(root);
  const heights = [1.7, -1.3, 0.7, -1.9, 2.3, -0.4];
  links.forEach((link, i) => {
    const texture = new Texture(gl, { generateMipmaps: false, minFilter: gl.LINEAR });
    const canvas = labelCanvas(link.num, link.name);
    texture.image = canvas;
    const w = LABEL_H * (canvas.width / canvas.height);
    const program = new Program(gl, {
      vertex: boardVertex,
      fragment: labelFragment,
      transparent: true,
      depthWrite: false,
      cullFace: null,
      uniforms: { tMap: { value: texture }, uHover: { value: 0 }, uAlpha: { value: 1 }, uCam: camDist },
    });
    const mesh = new Mesh(gl, { geometry: new Plane(gl, { width: w, height: LABEL_H }), program });
    const a = (i / links.length) * Math.PI * 2 + 0.6;
    mesh.position.set(Math.sin(a) * OUTER, heights[i % heights.length], Math.cos(a) * OUTER);
    mesh.setParent(outer);
    mesh.item = { type: 'link', index: i, name: link.name };
    mesh.baseY = mesh.position.y;
    pickables.push(mesh);
    boards.push({ mesh, parent: outer, hover: 0, scale: 1 });
  });

  // 輪の線
  const circle = (r, alpha) => {
    const pts = [];
    for (let i = 0; i < 160; i++) { const a = (i / 160) * Math.PI * 2; pts.push(Math.sin(a) * r, 0, Math.cos(a) * r); }
    const mesh = new Mesh(gl, {
      mode: gl.LINE_LOOP,
      geometry: new Geometry(gl, { position: { size: 3, data: new Float32Array(pts) } }),
      program: new Program(gl, { vertex: lineVertex, fragment: lineFragment, transparent: true, depthWrite: false, uniforms: { uAlpha: { value: alpha } } }),
    });
    mesh.setParent(root);
    return mesh;
  };
  circle(RING, 0.16);
  circle(OUTER, 0.07).position.y = -0.2;

  // 遠くの星
  const STARS = 1600;
  const starPos = new Float32Array(STARS * 3), starSize = new Float32Array(STARS), starPhase = new Float32Array(STARS);
  for (let i = 0; i < STARS; i++) {
    const r = 9 + Math.random() * 22;
    const th = Math.random() * Math.PI * 2, ph = Math.acos(Math.random() * 2 - 1);
    starPos.set([r * Math.sin(ph) * Math.cos(th), r * Math.cos(ph), r * Math.sin(ph) * Math.sin(th)], i * 3);
    starSize[i] = 1.5 + Math.random() * 3.5;
    starPhase[i] = Math.random();
  }
  const starProgram = new Program(gl, {
    vertex: starVertex, fragment: starFragment, transparent: true, depthWrite: false,
    uniforms: { uTime: { value: 0 }, uDpr: { value: dpr } },
  });
  const stars = new Mesh(gl, {
    mode: gl.POINTS,
    geometry: new Geometry(gl, {
      position: { size: 3, data: starPos },
      aSize: { size: 1, data: starSize },
      aPhase: { size: 1, data: starPhase },
    }),
    program: starProgram,
  });
  stars.setParent(scene);

  // ---------- 大きさ ----------
  const resize = () => {
    renderer.setSize(container.clientWidth, container.clientHeight);
    camera.perspective({ aspect: gl.canvas.width / gl.canvas.height });
  };
  window.addEventListener('resize', resize);
  resize();

  // ---------- 押す・カーソルを合わせる ----------
  const raycast = new Raycast();
  let hovered = null;
  let lastInteract = -Infinity;
  const pickAt = (clientX, clientY) => {
    const r = gl.canvas.getBoundingClientRect();
    raycast.castMouse(camera, [((clientX - r.left) / r.width) * 2 - 1, -(((clientY - r.top) / r.height) * 2 - 1)]);
    const hits = raycast.intersectMeshes(pickables, { cullFace: false, includeUV: false, includeNormal: false });
    return hits[0] || null;
  };
  let down = null;
  const onDown = e => {
    down = { x: e.clientX, y: e.clientY, t: performance.now() };
    lastInteract = performance.now();
  };
  const onMove = e => {
    if (e.pointerType === 'touch') return;
    const hit = pickAt(e.clientX, e.clientY);
    if (hit !== hovered) {
      hovered = hit;
      container.classList.toggle('is-pointer', !!hit);
    }
    onHover && onHover(hit ? hit.item : null, e.clientX, e.clientY);
  };
  const onUp = e => {
    lastInteract = performance.now();
    if (!down) return;
    const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
    const quick = performance.now() - down.t < 600;
    down = null;
    if (moved > 6 || !quick) return;
    const hit = pickAt(e.clientX, e.clientY);
    if (hit) onPick(hit.item);
  };
  const onLeave = () => { hovered = null; container.classList.remove('is-pointer'); onHover && onHover(null); };
  const onWheel = () => { lastInteract = performance.now(); };
  gl.canvas.addEventListener('pointerdown', onDown);
  gl.canvas.addEventListener('pointermove', onMove);
  gl.canvas.addEventListener('pointerup', onUp);
  gl.canvas.addEventListener('pointerleave', onLeave);
  gl.canvas.addEventListener('wheel', onWheel, { passive: true });

  // ---------- 動かす ----------
  let started = reduced;
  let introStart = 0;
  let idleSpin = 0;      // 放っておいたときに回る速さ(じわっと上げ下げする)
  let spin = 0;          // 放っておいたあいだに回った角度
  let paused = false;
  let raf = 0;
  let last = performance.now();
  const localCam = new Vec3();
  const body = document.body;

  function frame(now) {
    raf = requestAnimationFrame(frame);
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    if (document.hidden || body.classList.contains('is-menu-open') || body.classList.contains('is-leaving')) return;
    const t = now / 1000;

    // 最初に、小さく回りながら広がって出てくる
    const intro = started ? (reduced ? 1 : easeOutExpo(Math.min(1, (now - introStart) / 2400))) : 0;
    root.scale.set(0.25 + 0.75 * intro);

    if (!reduced) {
      const idle = !paused && now - lastInteract > 3000;
      idleSpin += ((idle ? 0.09 : 0) - idleSpin) * Math.min(1, dt * 2);
      spin += idleSpin * dt;
      kGroup.rotation.y += dt * 0.35;
      kGroup.position.y = Math.sin(t * 0.8) * 0.08;
      ring.rotation.y += dt * 0.12;
      outer.rotation.y -= dt * 0.05;
      starProgram.uniforms.uTime.value = t;
    }
    root.rotation.y = spin + (1 - intro) * -1.8;

    orbit.update();
    camDist.value = camera.position.len();
    scene.updateMatrixWorld();

    // パネルと名前は、いつもカメラのほうを向く
    for (const b of boards) {
      const m = b.mesh;
      if (!reduced) m.position.y = m.baseY + Math.sin(t * 0.7 + m.item.index * 1.7) * 0.06;
      const yaw = root.rotation.y + b.parent.rotation.y;
      // カメラの位置を、親(輪)の向きに合わせて回して比べる
      const cx = camera.position.x / root.scale.x, cz = camera.position.z / root.scale.x, cy = camera.position.y / root.scale.x;
      const c = Math.cos(-yaw), s = Math.sin(-yaw);
      localCam.set(cx * c + cz * s, cy, -cx * s + cz * c);
      const dx = localCam.x - m.position.x, dy = localCam.y - m.position.y, dz = localCam.z - m.position.z;
      const horiz = Math.hypot(dx, dz) || 1;
      m.rotation.y = Math.atan2(dx, dz);
      m.rotation.x = -Math.atan2(dy, horiz);
      const target = hovered === m ? 1 : 0;
      b.hover += (target - b.hover) * Math.min(1, dt * 10);
      m.program.uniforms.uHover.value = b.hover;
      m.scale.set(1 + b.hover * 0.12);
    }
    renderer.render({ scene, camera });
  }
  raf = requestAnimationFrame(frame);

  return {
    // ローディングの幕が上がったら呼ぶ
    start() {
      if (started) return;
      started = true;
      introStart = performance.now();
      lastInteract = performance.now();
    },
    // 説明のカードを開いているあいだは、勝手に回らないようにする
    setPaused(v) { paused = v; if (!v) lastInteract = performance.now(); },
    destroy() {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', resize);
      orbit.remove();
    },
  };
}
