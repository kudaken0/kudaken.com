// test-kudaken の Worker。静的なページ(dist/)はそのまま配り、/api/captcha だけをここで処理する。
//
// メールアドレスを bot に読ませないための、自作の CAPTCHA:
// - メールアドレスはページにも、このリポジトリにも書かない。Worker の秘密の値(CONTACT_EMAIL)に置き、
//   CAPTCHA に正解したときだけ返す。
// - 問題: 斜めに傾いた K のロゴを、まっすぐに立つまで回す。画像はサーバーで毎回作る点の集まり(PNG)で、
//   雑音・薄いおとりの K・線を混ぜる。答えの角度は暗号化した札(token)の中にだけあり、ページからは読めない。
// - 札は1回しか使えない(当たっても外れても使い切り)。総当たりで角度を試せないようにするため。
// - 答える前に、ブラウザに小さな計算(proof of work)をさせる。大量に解こうとすると手間がかかる。
// - 回したときの動き(時刻と角度の記録)が人の操作らしいかも見る。
// - 同じ接続元から短い時間に何度も問題を取ったり答えたりすると断る。
import { DurableObject } from 'cloudflare:workers';

const SIZE = 200;            // 画像の大きさ(px)
const TOLERANCE = 10;        // 正解とみなす角度のずれ(度)
const TTL = 3 * 60 * 1000;   // 札の有効期限(3分)
const POW_BITS = 14;         // proof of work の難しさ(先頭のゼロのビット数)
const MIN_SOLVE_MS = 1200;   // 問題を出してから答えるまでの最短時間
const LIMIT = 30;            // 同じ接続元から 10 分間に受け付ける回数(問題と答えの合計)

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/api/captcha' && request.method === 'GET') return issue(request, env);
    if (url.pathname === '/api/captcha' && request.method === 'POST') return verify(request, env);
    if (url.pathname.startsWith('/api/')) return json({ error: 'not_found' }, 404);
    return env.ASSETS.fetch(request);
  },
};

// ---------- 問題を出す ----------
async function issue(request, env) {
  if (!(await guard(env).hit(clientKey(request), LIMIT))) return json({ error: 'too_many' }, 429);
  // まっすぐに近い角度は出さない(最初から正解に見えないように)
  const angle = 40 + Math.floor(rand() * 280);
  const id = crypto.randomUUID();
  const now = Date.now();
  const token = await seal(env, { a: angle, id, iat: now, exp: now + TTL });
  const png = await drawChallenge(angle);
  return json({ token, image: 'data:image/png;base64,' + base64(png), bits: POW_BITS });
}

// ---------- 答えを確かめる ----------
async function verify(request, env) {
  const g = guard(env);
  if (!(await g.hit(clientKey(request), LIMIT))) return json({ error: 'too_many' }, 429);
  let body;
  try { body = await request.json(); } catch { return json({ error: 'bad_request' }, 400); }
  const { token, rotation, nonce, trace } = body || {};
  if (typeof token !== 'string' || typeof rotation !== 'number' || typeof nonce !== 'string' || !Array.isArray(trace)) {
    return json({ error: 'bad_request' }, 400);
  }
  const data = await unseal(env, token);
  if (!data) return json({ ok: false, reason: 'invalid' }, 400);
  const now = Date.now();
  if (now > data.exp) return json({ ok: false, reason: 'expired' });
  // 札は1回だけ。ここで使い切る(外れても同じ札ではもう答えられない)
  if (!(await g.consume(data.id, data.exp))) return json({ ok: false, reason: 'used' });
  if (!(await checkWork(token, nonce, POW_BITS))) return json({ ok: false, reason: 'work' });
  if (now - data.iat < MIN_SOLVE_MS || !looksHuman(trace, rotation)) return json({ ok: false, reason: 'wrong' });
  const off = ((((data.a + rotation) % 360) + 540) % 360) - 180; // まっすぐからのずれ(-180〜180)
  if (Math.abs(off) > TOLERANCE) return json({ ok: false, reason: 'wrong' });
  return json({ ok: true, email: env.CONTACT_EMAIL });
}

// 回したときの記録([経過ミリ秒, 角度] の並び)が、人の操作らしいか
function looksHuman(trace, rotation) {
  if (trace.length < 6 || trace.length > 2000) return false;
  const pts = trace.filter(p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite));
  if (pts.length !== trace.length) return false;
  for (let i = 1; i < pts.length; i++) if (pts[i][0] < pts[i - 1][0]) return false;
  if (pts[pts.length - 1][0] - pts[0][0] < 400) return false;             // 回すのに 0.4 秒もかかっていない
  if (Math.abs(pts[pts.length - 1][1] - rotation) > 1) return false;       // 最後の角度と答えが合わない
  // 記録の間隔が完全にそろっているのは、機械的に作った動き
  const gaps = pts.slice(1).map((p, i) => p[0] - pts[i][0]);
  const mean = gaps.reduce((s, v) => s + v, 0) / gaps.length;
  const sd = Math.sqrt(gaps.reduce((s, v) => s + (v - mean) ** 2, 0) / gaps.length);
  if (sd < 2) return false;
  // 一定の速さでまっすぐ回しただけの動きも断る(人の手は速さが変わる)
  const steps = pts.slice(1).map((p, i) => Math.abs(p[1] - pts[i][1]));
  if (new Set(steps.map(s => Math.round(s * 10))).size < 3) return false;
  return true;
}

// proof of work: SHA-256(token + ":" + nonce) の先頭 bits ビットがゼロか
async function checkWork(token, nonce, bits) {
  if (nonce.length > 32) return false;
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token + ':' + nonce)));
  let left = bits;
  for (const byte of hash) {
    if (left >= 8) { if (byte !== 0) return false; left -= 8; continue; }
    return left === 0 || byte >> (8 - left) === 0;
  }
  return true;
}

// ---------- 札(答えの角度などを暗号化したもの) ----------
async function key(env) {
  const raw = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(env.CAPTCHA_KEY));
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}
async function seal(env, data) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await key(env), new TextEncoder().encode(JSON.stringify(data))));
  const out = new Uint8Array(iv.length + ct.length);
  out.set(iv); out.set(ct, iv.length);
  return base64(out).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
async function unseal(env, token) {
  try {
    const bin = Uint8Array.from(atob(token.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bin.slice(0, 12) }, await key(env), bin.slice(12));
    return JSON.parse(new TextDecoder().decode(pt));
  } catch {
    return null;
  }
}

// ---------- 使い切りと回数制限(Durable Object。どこから来ても1か所で数える) ----------
function guard(env) {
  return env.CAPTCHA_GUARD.get(env.CAPTCHA_GUARD.idFromName('global'));
}
function clientKey(request) {
  return request.headers.get('cf-connecting-ip') || 'unknown';
}

export class CaptchaGuard extends DurableObject {
  // 札を使い切る。初めてなら true
  async consume(id, exp) {
    const k = 'used:' + id;
    if (await this.ctx.storage.get(k)) return false;
    await this.ctx.storage.put(k, exp);
    await this.cleanupLater();
    return true;
  }
  // 接続元ごとに 10 分の窓で数える。上限を超えたら false
  async hit(ip, limit) {
    const k = 'ip:' + ip + ':' + Math.floor(Date.now() / 600000);
    const n = ((await this.ctx.storage.get(k)) || 0) + 1;
    await this.ctx.storage.put(k, n);
    await this.cleanupLater();
    return n <= limit;
  }
  async cleanupLater() {
    if (!(await this.ctx.storage.getAlarm())) await this.ctx.storage.setAlarm(Date.now() + 15 * 60 * 1000);
  }
  // 期限の切れた記録を消す
  async alarm() {
    const now = Date.now();
    const win = Math.floor(now / 600000);
    const stale = [];
    for (const [k, v] of await this.ctx.storage.list()) {
      if (k.startsWith('used:') && v < now) stale.push(k);
      if (k.startsWith('ip:') && Number(k.split(':').pop()) < win) stale.push(k);
    }
    for (let i = 0; i < stale.length; i += 128) await this.ctx.storage.delete(stale.slice(i, i + 128));
    if ((await this.ctx.storage.list({ limit: 1 })).size) await this.ctx.storage.setAlarm(now + 15 * 60 * 1000);
  }
}

// ---------- 問題の画像を作る(PNG を自前で描く) ----------
// K のロゴの形(サイトのロゴと同じ座標)。中心は (285, 253) あたり
const K_PARTS = [
  { pts: [[160, 100], [214, 100], [214, 407], [160, 407]], kind: 'white' },
  { pts: [[313, 100], [390, 100], [255, 235], [178, 235]], kind: 'white' },
  { pts: [[159, 145], [411, 397], [325, 397], [159, 231]], kind: 'blue' },
];
const K_CENTER = [285, 253];

async function drawChallenge(angle) {
  const S = 2; // 2倍で描いて縮め、ふちを滑らかにする
  const W = SIZE * S;
  const buf = new Float32Array(W * W * 3);
  // 背景: 暗い色に、ゆるい明暗のむら
  const bg = [10 + rand() * 12, 12 + rand() * 12, 22 + rand() * 18];
  for (let i = 0; i < W * W; i++) { buf[i * 3] = bg[0]; buf[i * 3 + 1] = bg[1]; buf[i * 3 + 2] = bg[2]; }

  const fill = (pts, color, alpha) => fillPolygon(buf, W, pts, color, alpha);
  const kColor = kind => kind === 'white'
    ? [200 + rand() * 55, 200 + rand() * 55, 200 + rand() * 55]
    : hsl(200 + rand() * 45, 0.85, 0.45 + rand() * 0.15);
  const placeK = (deg, scale, cx, cy, parts, alpha) => {
    const r = (deg * Math.PI) / 180;
    const cos = Math.cos(r), sin = Math.sin(r);
    for (const part of parts) {
      const pts = part.pts.map(([x, y]) => {
        const dx = (x - K_CENTER[0]) * scale, dy = (y - K_CENTER[1]) * scale;
        return [cx + dx * cos - dy * sin, cy + dx * sin + dy * cos];
      });
      fill(pts, kColor(part.kind), alpha);
    }
  };

  // おとり: 薄い K のかけらを、ばらばらの角度で散らす(形の向きだけで答えを当てられないように)
  for (let i = 0; i < 4; i++) {
    const part = K_PARTS[Math.floor(rand() * K_PARTS.length)];
    placeK(rand() * 360, (0.25 + rand() * 0.35) * S, rand() * W, rand() * W, [part], 0.12 + rand() * 0.12);
  }
  // 本物の K(少し大きさと位置をずらす)
  placeK(angle, (0.4 + rand() * 0.06) * S, W / 2 + (rand() - 0.5) * 8 * S, W / 2 + (rand() - 0.5) * 8 * S, K_PARTS, 1);
  // 横切る線
  for (let i = 0; i < 7; i++) {
    const x1 = rand() * W, y1 = rand() * W, x2 = rand() * W, y2 = rand() * W;
    const t = (0.6 + rand() * 1.6) * S;
    const len = Math.hypot(x2 - x1, y2 - y1) || 1;
    const nx = (-(y2 - y1) / len) * t, ny = ((x2 - x1) / len) * t;
    fill([[x1 + nx, y1 + ny], [x2 + nx, y2 + ny], [x2 - nx, y2 - ny], [x1 - nx, y1 - ny]], [180 + rand() * 75, 180 + rand() * 75, 255], 0.18 + rand() * 0.2);
  }

  // 縮めて、点ごとの雑音を足し、丸く切り抜く(回したときに四角い角が見えないように)
  const px = new Uint8Array(SIZE * SIZE * 4);
  const R = SIZE / 2 - 1;
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const o = (y * SIZE + x) * 4;
      const n = (rand() - 0.5) * 26;
      for (let c = 0; c < 3; c++) {
        let v = 0;
        for (let sy = 0; sy < S; sy++) for (let sx = 0; sx < S; sx++) v += buf[((y * S + sy) * W + x * S + sx) * 3 + c];
        px[o + c] = clamp(v / (S * S) + n);
      }
      const d = Math.hypot(x + 0.5 - SIZE / 2, y + 0.5 - SIZE / 2);
      px[o + 3] = clamp((R - d + 0.5) * 255);
    }
  }
  return encodePNG(px, SIZE, SIZE);
}

// 多角形を塗る(行ごとに辺との交点を求めて、そのあいだを塗る)
function fillPolygon(buf, W, pts, [r, g, b], alpha) {
  let minY = Infinity, maxY = -Infinity;
  for (const p of pts) { minY = Math.min(minY, p[1]); maxY = Math.max(maxY, p[1]); }
  const y0 = Math.max(0, Math.floor(minY)), y1 = Math.min(W - 1, Math.ceil(maxY));
  const xs = [];
  for (let y = y0; y <= y1; y++) {
    const sy = y + 0.5;
    xs.length = 0;
    for (let i = 0; i < pts.length; i++) {
      const [ax, ay] = pts[i], [bx, by] = pts[(i + 1) % pts.length];
      if ((ay <= sy && by > sy) || (by <= sy && ay > sy)) xs.push(ax + ((sy - ay) / (by - ay)) * (bx - ax));
    }
    xs.sort((m, n) => m - n);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const xa = Math.max(0, Math.ceil(xs[k] - 0.5)), xb = Math.min(W - 1, Math.floor(xs[k + 1] - 0.5));
      for (let x = xa; x <= xb; x++) {
        const o = (y * W + x) * 3;
        buf[o] += (r - buf[o]) * alpha;
        buf[o + 1] += (g - buf[o + 1]) * alpha;
        buf[o + 2] += (b - buf[o + 2]) * alpha;
      }
    }
  }
}

// PNG に書き出す(RGBA、圧縮は Workers の CompressionStream の deflate = zlib 形式)
async function encodePNG(px, w, h) {
  const raw = new Uint8Array((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0;
    raw.set(px.subarray(y * w * 4, (y + 1) * w * 4), y * (w * 4 + 1) + 1);
  }
  const zipped = new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer());
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, w); dv.setUint32(4, h);
  ihdr.set([8, 6, 0, 0, 0], 8);
  return concat([
    new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zipped),
    chunk('IEND', new Uint8Array(0)),
  ]);
}
const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
function chunk(type, data) {
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  let c = 0xffffffff;
  for (let i = 4; i < 8 + data.length; i++) c = CRC[(c ^ out[i]) & 0xff] ^ (c >>> 8);
  dv.setUint32(8 + data.length, (c ^ 0xffffffff) >>> 0);
  return out;
}

// ---------- 小さな道具 ----------
function rand() {
  return crypto.getRandomValues(new Uint32Array(1))[0] / 4294967296;
}
function clamp(v) {
  return v < 0 ? 0 : v > 255 ? 255 : v | 0;
}
function hsl(h, s, l) {
  const k = n => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = n => 255 * (l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1))));
  return [f(0), f(8), f(4)];
}
function concat(parts) {
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
function base64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' },
  });
}
