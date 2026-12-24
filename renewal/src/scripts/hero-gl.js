// トップのヒーロー: K を通り抜けた先の、作品のパネルが螺旋に並んだ 3D のトンネル(WebGL / OGL)。
// motion.js が必要になったときだけ import する(最初の表示を重くしないため)。
// 動かし方は motion.js が決め、ここは「進み具合(progress)などを受け取って1コマ描く」だけ。
import { Renderer, Camera, Transform, Plane, Program, Mesh, Texture } from 'ogl';

const vertex = /* glsl */ `
  attribute vec3 position;
  attribute vec2 uv;
  uniform mat4 modelViewMatrix;
  uniform mat4 projectionMatrix;
  uniform float uBend;
  uniform float uTime;
  varying vec2 vUv;
  varying float vDepth;
  void main() {
    vUv = uv;
    vec3 p = position;
    // スクロールが速いほど、パネルが奥へたわむ
    p.z -= uBend * (p.x * p.x + p.y * p.y * 0.6);
    // ごくわずかに波打たせて、板らしさを消す
    p.z += sin(p.x * 2.4 + uTime * 0.8) * 0.015;
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    vDepth = -mv.z;
    gl_Position = projectionMatrix * mv;
  }
`;

const fragment = /* glsl */ `
  precision highp float;
  uniform sampler2D tMap;
  uniform float uShift;
  uniform float uAlpha;
  uniform float uFar;
  varying vec2 vUv;
  varying float vDepth;
  void main() {
    // スクロールが速いほど、赤と青を左右にずらす
    vec2 d = vec2(uShift, 0.0);
    float r = texture2D(tMap, vUv + d).r;
    vec4 c = texture2D(tMap, vUv);
    float b = texture2D(tMap, vUv - d).b;
    // 遠いものは闇に溶け、カメラのすぐ前まで来たものも消す
    float far = smoothstep(uFar, uFar * 0.4, vDepth);
    float near = smoothstep(0.15, 0.7, vDepth);
    gl_FragColor = vec4(r, c.g, b, uAlpha * far * near);
  }
`;

// 並べ方(単位はワールド座標。パネルは幅 1.6・高さ 1.0 = 画像と同じ 16:10)
const PANEL_W = 1.6;
const PANEL_H = 1.0;
const TUNNEL = 9;      // 螺旋に並べる枚数(3作品をくり返す)
const GAP = 1.5;       // 奥行きの間隔
const RADIUS = 1.55;   // 螺旋の半径
const FOV = 40;

export function createHeroGL(container, images) {
  const renderer = new Renderer({ alpha: true, antialias: true, dpr: Math.min(window.devicePixelRatio || 1, 1.5) });
  const gl = renderer.gl;
  gl.clearColor(0, 0, 0, 0);
  container.appendChild(gl.canvas);

  const camera = new Camera(gl, { fov: FOV, near: 0.05, far: 60 });
  const scene = new Transform();
  const geometry = new Plane(gl, { width: PANEL_W, height: PANEL_H, widthSegments: 24, heightSegments: 16 });

  // 画像は、ページに読み込み済みの <img> をそのままテクスチャにする
  const textures = images.map(img => {
    const texture = new Texture(gl, { generateMipmaps: false, minFilter: gl.LINEAR, magFilter: gl.LINEAR, wrapS: gl.CLAMP_TO_EDGE, wrapT: gl.CLAMP_TO_EDGE });
    const apply = () => { texture.image = img; };
    if (img.complete && img.naturalWidth) apply();
    else img.addEventListener('load', apply, { once: true });
    return texture;
  });

  const uniforms = { uBend: { value: 0 }, uShift: { value: 0 }, uAlpha: { value: 0 }, uTime: { value: 0 }, uFar: { value: 14 } };
  const meshes = [];
  const addPanel = (i, texture) => {
    const program = new Program(gl, {
      vertex,
      fragment,
      uniforms: { ...uniforms, tMap: { value: texture } },
      transparent: true,
      depthWrite: false,
      cullFace: false,
    });
    const mesh = new Mesh(gl, { geometry, program });
    mesh.setParent(scene);
    meshes.push(mesh);
    return mesh;
  };

  // 螺旋のトンネル: 角度を少しずつ回しながら奥へ並べ、それぞれ通り道(中心の軸)のほうへ少し向ける
  for (let i = 0; i < TUNNEL; i++) {
    const mesh = addPanel(i, textures[i % textures.length]);
    const a = i * 2.3 + 0.6;
    const x = Math.cos(a) * RADIUS;
    const y = Math.sin(a) * RADIUS * 0.62;
    mesh.position.set(x, y, -i * GAP);
    mesh.rotation.y = -x * 0.45;
    mesh.rotation.x = y * 0.45;
    mesh.rotation.z = Math.sin(a) * 0.12;
  }
  // トンネルの先で、正面に止まる1枚(奥行きは画面の形で決まるので resize で置く)
  const last = addPanel(TUNNEL, textures[textures.length - 1]);
  const lastTunnelZ = -(TUNNEL - 1) * GAP;

  const START_Z = 7; // 入ったときのカメラの位置(パネルはみな遠くに小さく見える)
  let endCamZ = 0;

  function resize() {
    const w = container.clientWidth;
    const h = container.clientHeight;
    renderer.setSize(w, h);
    const aspect = w / h;
    camera.perspective({ aspect });
    // 最後の1枚が、画面の幅に対してちょうどよい大きさ(広い画面で 45%、スマホで 78%)になる距離で止まる
    const frac = aspect < 0.8 ? 0.78 : 0.45;
    const dist = PANEL_W / (frac * 2 * Math.tan((FOV * Math.PI) / 360) * aspect);
    const stop = Math.max(dist, PANEL_H / (0.7 * 2 * Math.tan((FOV * Math.PI) / 360)));
    // カメラが止まる位置は、トンネルのパネルをすべて通り過ぎた先にする
    // (縦長のスマホは離れて止まるので、最後の1枚を固定の奥行きに置くと、手前にトンネルのパネルが残った)
    endCamZ = lastTunnelZ - 0.8;
    last.position.set(0, 0, endCamZ - stop);
    uniforms.uFar.value = Math.max(14, stop + 4);
  }
  resize();

  // progress: 0〜1(トンネルの入口から、最後の1枚の前まで)
  // velocity: スクロールの速さ(なめらかにしたもの、px/秒)
  // tilt: マウスの位置(-1〜1)
  function render({ progress, velocity, tiltX, tiltY, alpha, time }) {
    const p = Math.min(Math.max(progress, 0), 1);
    camera.position.z = START_Z + (endCamZ - START_Z) * p;
    // 進むにつれて少しずつ回り、最後はまっすぐに戻る
    camera.rotation.z = Math.sin(p * Math.PI) * 0.35;
    camera.rotation.y = tiltX * 0.06;
    camera.rotation.x = tiltY * 0.05;
    const speed = Math.min(Math.abs(velocity) / 4000, 1);
    uniforms.uBend.value = speed * 0.35 * Math.sign(velocity || 1);
    uniforms.uShift.value = speed * 0.012;
    uniforms.uAlpha.value = alpha;
    uniforms.uTime.value = time; // (uniforms は全パネルで同じものを共有しているので、ここで変えれば全部に効く)
    renderer.render({ scene, camera });
  }

  return { render, resize, canvas: gl.canvas };
}
