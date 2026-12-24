// 3D のページ(/3d/)の空間(WebGL / OGL)。
// 真ん中に厚みのある K のロゴ、そのまわりの輪に作品のパネル、外側の輪にセクションの名前、遠くに星。
// ドラッグで回り込み、ホイールやピンチで寄ったり離れたりできる。パネルや名前を押すと onPick が呼ばれる。
import { Renderer, Camera, Transform, Program, Mesh, Geometry, Plane, Sphere, Texture, Orbit, Raycast, Vec3 } from 'ogl';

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

// K の1パーツぶんの立体(入ってくるときにパーツごとに組み上げるので、別々の形にする)
function kPartGeometry(gl, part) {
  const position = [], normal = [], grad = [], blue = [];
  const push = (p, n, g, b) => { position.push(...p); normal.push(...n); grad.push(g); blue.push(b); };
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
  uniform float uGlow;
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
    // 組み上がった瞬間に白く光る
    col += uGlow * (vec3(0.55, 0.75, 1.0) + rim * 1.5);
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
  uniform float uAlpha;
  varying float vAlpha;
  varying float vBlue;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
    gl_PointSize = aSize * uDpr * (24.0 / -mv.z);
    vAlpha = uAlpha * (0.35 + 0.65 * (0.5 + 0.5 * sin(uTime * (0.6 + fract(aPhase) * 1.4) + aPhase * 6.28)));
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

// 入ってくるときのワープの光の筋。カメラから見た座標で直接置く(カメラが動いても、いつも正面から流れてくる)
const warpVertex = /* glsl */ `
  attribute vec4 aLine;   // 角度, 半径, 奥行きの始まり, 速さの倍率
  attribute float aEnd;   // 0 = 先頭, 1 = 尾
  uniform mat4 projectionMatrix;
  uniform float uTravel;
  uniform float uStretch;
  varying float vFade;
  void main() {
    float z = mod(aLine.z + uTravel * aLine.w, 90.0) - 90.0;
    z -= aEnd * uStretch * aLine.w;
    vec3 p = vec3(cos(aLine.x) * aLine.y, sin(aLine.x) * aLine.y, z);
    vFade = smoothstep(-90.0, -45.0, z) * (1.0 - aEnd * 0.92);
    gl_Position = projectionMatrix * vec4(p, 1.0);
  }
`;
const warpFragment = /* glsl */ `
  precision highp float;
  uniform float uAlpha;
  varying float vFade;
  void main() { gl_FragColor = vec4(mix(vec3(0.45, 0.7, 1.0), vec3(1.0), vFade), vFade * uAlpha); }
`;

// ---------- 星雲(空の内側に描く)と、輪のある惑星 ----------
// 3D の値の雑音(なめらかにつないだ乱数)を重ねて、雲のようなむらを作る
const noiseGLSL = /* glsl */ `
  float hash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
  float vnoise(vec3 x) {
    vec3 i = floor(x), f = fract(x);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(hash(i), hash(i + vec3(1, 0, 0)), f.x), mix(hash(i + vec3(0, 1, 0)), hash(i + vec3(1, 1, 0)), f.x), f.y),
               mix(mix(hash(i + vec3(0, 0, 1)), hash(i + vec3(1, 0, 1)), f.x), mix(hash(i + vec3(0, 1, 1)), hash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
  }
  float fbm(vec3 p) {
    float v = 0.0, a = 0.5;
    for (int i = 0; i < 5; i++) { v += a * vnoise(p); p = p * 2.03 + 3.1; a *= 0.5; }
    return v;
  }
`;
const skyVertex = /* glsl */ `
  attribute vec3 position;
  uniform mat4 modelViewMatrix;
  uniform mat4 projectionMatrix;
  varying vec3 vDir;
  void main() {
    vDir = normalize(position);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;
const skyFragment = /* glsl */ `
  precision highp float;
  uniform float uTime;
  uniform float uAlpha;
  varying vec3 vDir;
  ${noiseGLSL}
  void main() {
    vec3 d = normalize(vDir);
    // ゆっくりうねる雲。濃いところだけを残し、青と紫と水色で塗る
    float n = fbm(d * 2.2 + vec3(uTime * 0.01, 0.0, uTime * 0.007));
    float m = fbm(d * 4.5 - vec3(0.0, uTime * 0.012, 0.0) + n * 1.5);
    float cloud = smoothstep(0.42, 0.85, n * 0.6 + m * 0.6);
    // 天の川のように、斜めの帯の近くに集める
    float band = exp(-pow(dot(d, normalize(vec3(0.35, 1.0, 0.25))) * 2.6, 2.0));
    cloud *= 0.35 + band;
    vec3 col = mix(vec3(0.05, 0.08, 0.35), vec3(0.32, 0.12, 0.55), smoothstep(0.3, 0.8, m));
    col = mix(col, vec3(0.1, 0.55, 1.0), smoothstep(0.7, 1.0, cloud) * 0.6);
    gl_FragColor = vec4(col * cloud * 1.6, cloud * 0.75 * uAlpha);
  }
`;
const planetVertex = /* glsl */ `
  attribute vec3 position;
  attribute vec3 normal;
  uniform mat4 modelViewMatrix;
  uniform mat4 projectionMatrix;
  uniform mat3 normalMatrix;
  varying vec3 vNormal;
  varying vec3 vView;
  varying vec3 vPos;
  void main() {
    vPos = position;
    vNormal = normalize(normalMatrix * normal);
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vView = mv.xyz;
    gl_Position = projectionMatrix * mv;
  }
`;
const planetFragment = /* glsl */ `
  precision highp float;
  uniform float uAlpha;
  uniform vec3 uLight;
  varying vec3 vNormal;
  varying vec3 vView;
  varying vec3 vPos;
  ${noiseGLSL}
  void main() {
    vec3 n = normalize(vNormal);
    vec3 v = normalize(-vView);
    vec3 p = normalize(vPos);
    // 横じまの模様(ガスの惑星)。雑音でしまをゆがめる
    float w = fbm(p * 3.0) * 2.0;
    float stripes = sin(p.y * 14.0 + w * 2.5) * 0.5 + 0.5;
    vec3 base = mix(vec3(0.08, 0.12, 0.42), vec3(0.32, 0.5, 0.95), stripes);
    base = mix(base, vec3(0.55, 0.35, 0.9), smoothstep(0.6, 0.95, fbm(p * 7.0 + 4.0)) * 0.5);
    float dif = max(dot(n, normalize(uLight)), 0.0);
    // 光の当たらない側にも、大気の青いふちが光る
    float rim = pow(1.0 - max(dot(n, v), 0.0), 2.5);
    vec3 col = base * (0.05 + 1.1 * dif) + vec3(0.25, 0.55, 1.0) * rim * (0.4 + dif);
    gl_FragColor = vec4(col, uAlpha);
  }
`;
const planetRingVertex = /* glsl */ `
  attribute vec3 position;
  attribute vec2 uv;
  uniform mat4 modelViewMatrix;
  uniform mat4 projectionMatrix;
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;
const planetRingFragment = /* glsl */ `
  precision highp float;
  uniform float uAlpha;
  varying vec2 vUv;
  void main() {
    // 真ん中からの距離で、細かい輪の濃淡を作る
    float r = length(vUv - 0.5) * 2.0;
    if (r < 0.55 || r > 1.0) discard;
    float t = (r - 0.55) / 0.45;
    float bands = 0.55 + 0.45 * sin(t * 60.0) * sin(t * 13.0 + 1.0);
    float edge = smoothstep(0.0, 0.08, t) * smoothstep(1.0, 0.85, t);
    gl_FragColor = vec4(mix(vec3(0.55, 0.7, 1.0), vec3(0.8, 0.75, 1.0), t), bands * edge * 0.55 * uAlpha);
  }
`;

const clamp01 = v => (v < 0 ? 0 : v > 1 ? 1 : v);
const span = (t, a, b) => clamp01((t - a) / (b - a));
const easeInOutCubic = t => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const easeOutCubic = t => 1 - Math.pow(1 - t, 3);
const easeInCubic = t => t * t * t;
const easeOutBack = t => { const c = 1.9; return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2); };

// 入ってくる動きの台本(秒)。ページの文字の動き(style.css の .space.is-intro)も、この時刻に合わせている
export const INTRO = {
  warpEnd: 1.75,   // ワープが終わって着く(画面が光る)
  bar: 1.85,       // K の縦棒が来る
  arm: 2.2,        // 腕が来る
  band: 2.55,      // 青い帯が来る(ここで K が組み上がる)
  ring: 3.05,      // 光の輪が広がり、輪の線が描かれ、パネルが飛び出す
  end: 5.2,        // カメラが引き終わり、さわれるようになる
};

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

export function createSpace(container, { works, links, reduced, onPick, onHover, onIntro }) {
  const LIGHT = [0.5, 0.8, 0.6];
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const renderer = new Renderer({ alpha: true, antialias: true, dpr });
  const gl = renderer.gl;
  gl.clearColor(0, 0, 0, 0);
  container.appendChild(gl.canvas);

  const camera = new Camera(gl, { fov: 42, near: 0.1, far: 80 });
  // 縦長の画面(スマホ)では、全体が入るように少し離れる
  const narrow = container.clientWidth / Math.max(1, container.clientHeight) < 0.8;
  const HOME = new Vec3(0, 1.6, narrow ? 26 : 11); // ふだんのカメラの位置
  camera.position.copy(HOME);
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
  // 組み上がるときの、それぞれのパーツの来かた(どこから来て、どれだけ傾いているか)と時刻
  const kFrom = [
    { at: INTRO.bar, pos: [0, -5.5, 0], rot: [0, 0, 0] },
    { at: INTRO.arm, pos: [4.5, 4.5, -1], rot: [0, 0, -0.5] },
    { at: INTRO.band, pos: [-5, 4, 2.5], rot: [0.4, -0.6, 0.7] },
  ];
  const kParts = K_PARTS.map((part, i) => {
    const mesh = new Mesh(gl, {
      geometry: kPartGeometry(gl, part),
      program: new Program(gl, { vertex: kVertex, fragment: kFragment, cullFace: null, uniforms: { uGlow: { value: 0 } } }),
    });
    mesh.setParent(kGroup);
    return { mesh, ...kFrom[i] };
  });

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
    mesh.base = mesh.position.clone();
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
    mesh.base = mesh.position.clone();
    pickables.push(mesh);
    boards.push({ mesh, parent: outer, hover: 0, scale: 1 });
  });

  // 輪の線
  // (入ってくるときに、ぐるっと描かれていくように LINE_STRIP にして、描く点の数を増やしていく)
  const SEG = 160;
  const circle = (r, alpha) => {
    const pts = [];
    for (let i = 0; i <= SEG; i++) { const a = (i / SEG) * Math.PI * 2; pts.push(Math.sin(a) * r, 0, Math.cos(a) * r); }
    const mesh = new Mesh(gl, {
      mode: gl.LINE_STRIP,
      geometry: new Geometry(gl, { position: { size: 3, data: new Float32Array(pts) } }),
      program: new Program(gl, { vertex: lineVertex, fragment: lineFragment, transparent: true, depthWrite: false, uniforms: { uAlpha: { value: alpha } } }),
    });
    mesh.setParent(root);
    return mesh;
  };
  const ringLine = circle(RING, 0.16);
  const outerLine = circle(OUTER, 0.07);
  outerLine.position.y = -0.2;
  // K が組み上がったときに広がる光の輪(半径 1 の輪を大きくしていく)
  const shock = circle(1, 0);
  const shock2 = circle(1, 0);

  // 星雲(空の内側)
  const skyProgram = new Program(gl, {
    // いちばん最初に、何も混ぜずに描く(透明の canvas に描くので、後ろのグラデーションと重なる)
    vertex: skyVertex, fragment: skyFragment, depthWrite: false, depthTest: false, cullFace: gl.FRONT,
    uniforms: { uTime: { value: 0 }, uAlpha: { value: 1 } },
  });
  const sky = new Mesh(gl, { geometry: new Sphere(gl, { radius: 60, widthSegments: 48, heightSegments: 24 }), program: skyProgram, renderOrder: -10, frustumCulled: false });
  sky.setParent(scene);

  // 遠くの、輪のある惑星(全体の回転とは別に、空に置いておく)
  const planet = new Transform();
  if (narrow) planet.position.set(-6, -13, -48); else planet.position.set(-17, -6, -30);
  planet.rotation.set(0.35, 0, 0.42);
  planet.setParent(scene);
  const planetProgram = new Program(gl, {
    vertex: planetVertex, fragment: planetFragment, transparent: true,
    uniforms: { uAlpha: { value: 1 }, uLight: { value: [0.9, 0.5, 0.4] } },
  });
  const planetBody = new Mesh(gl, { geometry: new Sphere(gl, { radius: 5, widthSegments: 64, heightSegments: 32 }), program: planetProgram });
  planetBody.setParent(planet);
  const planetRingProgram = new Program(gl, {
    vertex: planetRingVertex, fragment: planetRingFragment, transparent: true, depthWrite: false, cullFace: null,
    uniforms: { uAlpha: { value: 1 } },
  });
  const planetRing = new Mesh(gl, { geometry: new Plane(gl, { width: 22, height: 22 }), program: planetRingProgram });
  planetRing.rotation.x = -Math.PI / 2;
  planetRing.setParent(planet);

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
    uniforms: { uTime: { value: 0 }, uDpr: { value: dpr }, uAlpha: { value: 1 } },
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

  // ワープの光の筋(入ってくるときだけ)
  const WARP = 700;
  const warpLine = new Float32Array(WARP * 2 * 4), warpEnd = new Float32Array(WARP * 2);
  for (let i = 0; i < WARP; i++) {
    const line = [Math.random() * Math.PI * 2, 0.4 + Math.pow(Math.random(), 0.6) * 9, -Math.random() * 90, 0.6 + Math.random() * 0.8];
    warpLine.set(line, i * 8);
    warpLine.set(line, i * 8 + 4);
    warpEnd[i * 2 + 1] = 1;
  }
  const warpProgram = new Program(gl, {
    vertex: warpVertex, fragment: warpFragment, transparent: true, depthWrite: false, depthTest: false,
    uniforms: { uTravel: { value: 0 }, uStretch: { value: 0 }, uAlpha: { value: 0 } },
  });
  const warp = new Mesh(gl, {
    mode: gl.LINES,
    frustumCulled: false,
    geometry: new Geometry(gl, { aLine: { size: 4, data: warpLine }, aEnd: { size: 1, data: warpEnd } }),
    program: warpProgram,
  });
  warp.setParent(scene);

  // ---------- 大きさ ----------
  const FOV = 42;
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
  // マウスの位置(-1〜1)。K がこちらを向き、星雲がわずかに動く
  const pointer = { x: 0, y: 0, tx: 0, ty: 0 };
  let down = null;
  const onDown = e => {
    // 入ってくる動きの途中で押されたら、飛ばすだけにする(その押し方では何も選ばない)
    if (leaving) return;
    if (playing()) { finishIntro(true); down = null; return; }
    down = { x: e.clientX, y: e.clientY, t: performance.now() };
    lastInteract = performance.now();
  };
  const onMove = e => {
    if (e.pointerType === 'touch') return;
    const rect = gl.canvas.getBoundingClientRect();
    pointer.tx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    pointer.ty = ((e.clientY - rect.top) / rect.height) * 2 - 1;
    if (it < INTRO.end || leaving) return;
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
  const onLeave = () => { pointer.tx = pointer.ty = 0; hovered = null; container.classList.remove('is-pointer'); onHover && onHover(null); };
  const onWheel = () => { if (playing()) finishIntro(true); lastInteract = performance.now(); };
  gl.canvas.addEventListener('pointerdown', onDown);
  gl.canvas.addEventListener('pointermove', onMove);
  gl.canvas.addEventListener('pointerup', onUp);
  gl.canvas.addEventListener('pointerleave', onLeave);
  gl.canvas.addEventListener('wheel', onWheel, { passive: true });

  // ---------- 動かす ----------
  // it: 入ってくる動きの経過時間(秒)。-1 はまだ始まっていない。INTRO.end 以上で、ふだんの状態
  let it = reduced ? INTRO.end : -1;
  let idleSpin = 0;      // 放っておいたときに回る速さ(じわっと上げ下げする)
  let spin = 0;          // 放っておいたあいだに回った角度
  let kSpin = 0;         // K が回った角度
  let travel = 0;        // ワープで進んだ距離
  let leaving = null;    // 出ていくワープの状態 { t, from, dir, done }
  let paused = false;
  let raf = 0;
  let last = performance.now();
  const localCam = new Vec3();
  const body = document.body;
  // カメラの通り道: K のすぐ近くの斜めから、回り込みながらふだんの位置まで引く
  const homeR = HOME.len(), homePhi = Math.acos(HOME.y / homeR);
  const camFrom = { r: narrow ? 9 : 4.4, theta: -1.15, phi: 1.32 };
  const setCam = (r, theta, phi) => {
    camera.position.set(r * Math.sin(phi) * Math.sin(theta), r * Math.cos(phi), r * Math.sin(phi) * Math.cos(theta));
    camera.lookAt([0, 0, 0]);
  };
  const playing = () => it >= 0 && it < INTRO.end;
  orbit.enabled = !playing() && it >= 0;

  // 入ってくる動き。it の時刻での見た目を作る(途中から飛ばしても、同じ時刻なら同じ見た目になる)
  function introPose(dt) {
    const p = it;
    // ワープ: 加速して、着く直前に一気に減速する。速いほど視野が広がり、筋が長く伸びる
    const speed = 160 * easeOutCubic(span(p, 0, 0.5)) * (1 - easeInOutCubic(span(p, 1.2, INTRO.warpEnd)));
    travel += speed * dt;
    warpProgram.uniforms.uTravel.value = travel;
    warpProgram.uniforms.uStretch.value = 0.5 + speed * 0.09;
    warpProgram.uniforms.uAlpha.value = easeOutCubic(span(p, 0, 0.35)) * (1 - span(p, INTRO.warpEnd - 0.15, INTRO.warpEnd + 0.25));
    warp.visible = p < INTRO.warpEnd + 0.3;
    const fov = FOV + 38 * easeInOutCubic(span(p, 0.1, 1.1)) * (1 - easeOutCubic(span(p, 1.3, INTRO.warpEnd + 0.4)));
    camera.perspective({ fov });
    // 着いたら星と星雲と惑星が見えてくる
    const sky = easeOutCubic(span(p, INTRO.warpEnd - 0.1, INTRO.warpEnd + 1.2));
    starProgram.uniforms.uAlpha.value = sky;
    skyProgram.uniforms.uAlpha.value = easeOutCubic(span(p, INTRO.warpEnd, INTRO.warpEnd + 2.2));
    planetProgram.uniforms.uAlpha.value = planetRingProgram.uniforms.uAlpha.value = easeOutCubic(span(p, INTRO.warpEnd + 0.3, INTRO.warpEnd + 2.4));

    // K がパーツごとに飛んできて組み上がる。着いた瞬間に白く光る
    for (const part of kParts) {
      const q = span(p, part.at - 0.45, part.at);
      const e = easeOutCubic(q);
      part.mesh.visible = q > 0;
      part.mesh.position.set(part.pos[0] * (1 - e), part.pos[1] * (1 - e), part.pos[2] * (1 - e));
      part.mesh.rotation.set(part.rot[0] * (1 - e), part.rot[1] * (1 - e), part.rot[2] * (1 - e));
      part.mesh.program.uniforms.uGlow.value = p >= part.at ? Math.exp(-(p - part.at) * 4) * 1.3 : e * 0.5;
    }
    // 組み上がった K が最後にもう一度光る
    if (p >= INTRO.ring) for (const part of kParts) part.mesh.program.uniforms.uGlow.value += Math.exp(-(p - INTRO.ring) * 3) * 0.9;

    // 光の輪が2つ、少しずらして広がる
    const s1 = span(p, INTRO.ring, INTRO.ring + 1.4), s2 = span(p, INTRO.ring + 0.18, INTRO.ring + 1.9);
    shock.scale.set(0.5 + easeOutCubic(s1) * 9);
    shock.program.uniforms.uAlpha.value = s1 > 0 && s1 < 1 ? Math.pow(1 - s1, 2) * 0.9 : 0;
    shock2.scale.set(0.5 + easeOutCubic(s2) * 12);
    shock2.program.uniforms.uAlpha.value = s2 > 0 && s2 < 1 ? Math.pow(1 - s2, 2) * 0.5 : 0;
    // 輪の線が、ぐるっと描かれていく
    ringLine.geometry.setDrawRange(0, Math.round(easeInOutCubic(span(p, INTRO.ring, INTRO.ring + 1.0)) * SEG) + 1);
    outerLine.geometry.setDrawRange(0, Math.round(easeInOutCubic(span(p, INTRO.ring + 0.3, INTRO.ring + 1.5)) * SEG) + 1);
    ringLine.visible = p >= INTRO.ring;
    outerLine.visible = p >= INTRO.ring + 0.3;

    // カメラ: 組み上がるまでは K のそばで少しずつ回り、そのあと回り込みながら引く
    const c = easeInOutCubic(span(p, INTRO.bar - 0.4, INTRO.end));
    const near = easeOutCubic(span(p, INTRO.bar - 0.6, INTRO.ring)) * 0.15;
    setCam(
      camFrom.r + (homeR - camFrom.r) * c + (1 - c) * 1.2 * (1 - near * 6),
      camFrom.theta * (1 - c),
      camFrom.phi + (homePhi - camFrom.phi) * c,
    );
    // パーツが着いた瞬間に、カメラが小さく揺れる
    let shake = 0;
    for (const part of kParts) if (p >= part.at) shake += Math.exp(-(p - part.at) * 9) * 0.06;
    if (p >= INTRO.ring) shake += Math.exp(-(p - INTRO.ring) * 6) * 0.1;
    camera.position.x += Math.sin(p * 83) * shake;
    camera.position.y += Math.cos(p * 71) * shake;
  }

  // 入ってくる動きを終えて、ふだんの状態にする
  function finishIntro(skipped = false) {
    it = INTRO.end;
    skyProgram.uniforms.uAlpha.value = planetProgram.uniforms.uAlpha.value = planetRingProgram.uniforms.uAlpha.value = 1;
    warp.visible = false;
    camera.perspective({ fov: FOV });
    starProgram.uniforms.uAlpha.value = 1;
    for (const part of kParts) {
      part.mesh.visible = true;
      part.mesh.position.set(0, 0, 0);
      part.mesh.rotation.set(0, 0, 0);
      part.mesh.program.uniforms.uGlow.value = 0;
    }
    shock.program.uniforms.uAlpha.value = 0;
    shock2.program.uniforms.uAlpha.value = 0;
    ringLine.geometry.setDrawRange(0, SEG + 1);
    outerLine.geometry.setDrawRange(0, SEG + 1);
    ringLine.visible = outerLine.visible = true;
    camera.position.copy(HOME);
    camera.lookAt([0, 0, 0]);
    orbit.forcePosition();
    orbit.enabled = true;
    lastInteract = performance.now();
    onIntro && onIntro(1, true, skipped);
  }

  // まだ始まっていないときは、何も見せない
  const hideAll = () => {
    for (const part of kParts) part.mesh.visible = false;
    ringLine.visible = outerLine.visible = false;
    starProgram.uniforms.uAlpha.value = 0;
    skyProgram.uniforms.uAlpha.value = planetProgram.uniforms.uAlpha.value = planetRingProgram.uniforms.uAlpha.value = 0;
    warp.visible = false;
  };
  if (it < 0) hideAll();
  else finishIntro();

  // 出ていくワープ: カメラが K に向かって突っ込み、視野が広がり、光の筋が流れる
  const LEAVE = 1.35;
  function leavePose(dt) {
    const l = leaving;
    l.t += dt;
    const p = Math.min(1, l.t / LEAVE);
    const e = easeInCubic(p);
    const r = l.from * (1 - e) + 0.3 * e;
    camera.position.set(l.dir.x * r, l.dir.y * r, l.dir.z * r);
    camera.lookAt([0, 0, 0]);
    camera.perspective({ fov: FOV + 80 * easeInCubic(p) });
    const speed = 260 * easeInCubic(span(p, 0.1, 1));
    travel += speed * dt;
    warp.visible = true;
    warpProgram.uniforms.uTravel.value = travel;
    warpProgram.uniforms.uStretch.value = 0.5 + speed * 0.09;
    warpProgram.uniforms.uAlpha.value = easeOutCubic(span(p, 0.15, 0.6));
    for (const part of kParts) part.mesh.program.uniforms.uGlow.value = easeInCubic(span(p, 0.3, 1)) * 2.5;
    if (p >= 1 && !l.done) { l.done = true; l.resolve(); }
  }

  function frame(now) {
    raf = requestAnimationFrame(frame);
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    if (document.hidden || body.classList.contains('is-menu-open') || body.classList.contains('is-leaving')) return;
    const t = now / 1000;

    if (leaving) {
      leavePose(dt);
    } else if (playing()) {
      it += dt;
      if (it >= INTRO.end) finishIntro();
      else {
        introPose(dt);
        onIntro && onIntro(it / INTRO.end, false);
      }
    } else if (it >= INTRO.end) {
      orbit.update();
    }
    camDist.value = camera.position.len();

    if (!reduced) {
      const idle = !paused && it >= INTRO.end && now - lastInteract > 3000;
      idleSpin += ((idle ? 0.09 : 0) - idleSpin) * Math.min(1, dt * 2);
      spin += idleSpin * dt;
      // K は組み上がってから、ゆっくり回り出す
      kSpin += dt * 0.35 * easeInOutCubic(span(it, INTRO.ring + 0.5, INTRO.end + 1));
      kGroup.rotation.y = kSpin;
      kGroup.position.y = Math.sin(t * 0.8) * 0.08 * span(it, INTRO.ring, INTRO.end);
      ring.rotation.y += dt * 0.12;
      outer.rotation.y -= dt * 0.05;
      starProgram.uniforms.uTime.value = t;
      skyProgram.uniforms.uTime.value = t;
      planet.rotation.y += dt * 0.03;
    }
    // K はカーソルのほうへ、少し顔を向ける
    pointer.x += (pointer.tx - pointer.x) * Math.min(1, dt * 3);
    pointer.y += (pointer.ty - pointer.y) * Math.min(1, dt * 3);
    if (!reduced) {
      kGroup.rotation.y = kSpin + pointer.x * 0.5;
      kGroup.rotation.x = pointer.y * 0.3;
    }
    root.rotation.y = spin;
    scene.updateMatrixWorld();

    // パネルと名前: 入ってくるときは K から飛び出して、それぞれの場所へ。いつもカメラのほうを向く
    boards.forEach((b, i) => {
      const m = b.mesh;
      const isWork = m.item.type === 'work';
      const at = isWork ? INTRO.ring + 0.1 + m.item.index * 0.16 : INTRO.ring + 0.55 + m.item.index * 0.12;
      const q = span(it, at, at + (isWork ? 1.0 : 0.8));
      const e = isWork ? easeOutBack(q) : easeOutCubic(q);
      m.visible = q > 0;
      const bob = reduced ? 0 : Math.sin(t * 0.7 + m.item.index * 1.7) * 0.06;
      if (isWork) m.position.set(m.base.x * e, m.base.y * e + bob, m.base.z * e);
      else {
        m.position.set(m.base.x, m.base.y - (1 - e) * 0.9 + bob, m.base.z);
        m.program.uniforms.uAlpha.value = e;
      }
      const yaw = root.rotation.y + b.parent.rotation.y;
      // カメラの位置を、親(輪)の向きに合わせて回して比べる
      const cs = Math.cos(-yaw), sn = Math.sin(-yaw);
      const cx = camera.position.x, cy = camera.position.y, cz = camera.position.z;
      localCam.set(cx * cs + cz * sn, cy, -cx * sn + cz * cs);
      const dx = localCam.x - m.position.x, dy = localCam.y - m.position.y, dz = localCam.z - m.position.z;
      const horiz = Math.hypot(dx, dz) || 1;
      // 飛び出すときは、くるっと回りながら正面を向く
      m.rotation.y = Math.atan2(dx, dz) + (isWork ? (1 - e) * Math.PI * 1.5 : 0);
      m.rotation.x = -Math.atan2(dy, horiz);
      const target = hovered === m ? 1 : 0;
      b.hover += (target - b.hover) * Math.min(1, dt * 10);
      m.program.uniforms.uHover.value = b.hover;
      m.scale.set((isWork ? Math.max(0.001, e) : 1) * (1 + b.hover * 0.12));
      // カーソルを合わせたものは、ふわっと浮き上がる
      m.position.y += b.hover * 0.22;
    });

    renderer.render({ scene, camera });
  }
  raf = requestAnimationFrame(frame);

  return {
    // ローディングの幕が上がったら呼ぶ(入ってくる動きを始める)
    start() {
      if (it >= 0) return;
      it = 0;
      travel = 0;
      orbit.enabled = false;
    },
    // 入ってくる動きを飛ばす
    skip() { if (playing()) finishIntro(true); },
    // もう一度見る
    replay() {
      if (reduced) return;
      it = 0;
      travel = 0;
      spin = 0;
      kSpin = 0;
      orbit.enabled = false;
      hideAll();
    },
    get playing() { return playing(); },
    get introTime() { return it; },
    // 出ていくワープ。終わったら Promise が解ける
    warpOut() {
      if (leaving) return leaving.promise;
      if (playing()) finishIntro(true);
      orbit.enabled = false;
      hovered = null;
      container.classList.remove('is-pointer');
      const from = camera.position.len();
      const dir = camera.position.clone().normalize();
      leaving = { t: 0, from, dir, done: false };
      leaving.promise = new Promise(resolve => { leaving.resolve = resolve; });
      return leaving.promise;
    },
    leaveDuration: LEAVE,
    // 説明のカードを開いているあいだは、勝手に回らないようにする
    setPaused(v) { paused = v; if (!v) lastInteract = performance.now(); },
    destroy() {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', resize);
      orbit.remove();
    },
  };
}
