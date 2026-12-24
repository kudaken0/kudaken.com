// test-kudaken の Worker。静的なページ(dist/)はそのまま配り、/api/captcha だけをここで処理する。
//
// メールアドレスを bot に読ませないための、自作の CAPTCHA:
// - メールアドレスはページにも、このリポジトリにも書かない。Worker の秘密の値(CONTACT_EMAIL)に置き、
//   CAPTCHA に正解したときだけ返す。
// - 問題: 動いているときだけ見える 4 文字を読む(下の drawChallenge)。止めた1コマは一面の雑音なので、
//   画面を撮って読む AI では読めない。答えの文字は暗号化した札(token)の中にだけあり、ページからは読めない。
// - 札は1回しか使えない(当たっても外れても使い切り)。
// - 答える前に、ブラウザに小さな計算(proof of work)をさせる。大量に解こうとすると手間がかかる。
// - 同じ接続元から短い時間に何度も問題を取ったり答えたりすると断る。
// (はじめは「傾いた K を回す」問題だったが、画面を見て操作する AI に簡単に解かれたので作り替えた)
import { DurableObject } from 'cloudflare:workers';

const TTL = 3 * 60 * 1000;   // 札の有効期限(3分)
const POW_BITS = 14;         // proof of work の難しさ(先頭のゼロのビット数)
const MIN_SOLVE_MS = 2500;   // 問題を出してから答えるまでの最短時間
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
  const code = makeCode();
  const id = crypto.randomUUID();
  const now = Date.now();
  const token = await seal(env, { c: code, id, iat: now, exp: now + TTL });
  const png = await drawChallenge(code);
  return json({
    token,
    image: 'data:image/png;base64,' + base64(png),
    width: GW, height: GH, frames: FRAMES, fps: 30,
    length: CODE_LEN,
    bits: POW_BITS,
  });
}

// ---------- 答えを確かめる ----------
async function verify(request, env) {
  const g = guard(env);
  if (!(await g.hit(clientKey(request), LIMIT))) return json({ error: 'too_many' }, 429);
  let body;
  try { body = await request.json(); } catch { return json({ error: 'bad_request' }, 400); }
  const { token, answer, nonce } = body || {};
  if (typeof token !== 'string' || typeof answer !== 'string' || typeof nonce !== 'string' || answer.length > 32) {
    return json({ error: 'bad_request' }, 400);
  }
  const data = await unseal(env, token);
  if (!data) return json({ ok: false, reason: 'invalid' }, 400);
  const now = Date.now();
  if (now > data.exp) return json({ ok: false, reason: 'expired' });
  // 札は1回だけ。ここで使い切る(外れても同じ札ではもう答えられない)
  if (!(await g.consume(data.id, data.exp))) return json({ ok: false, reason: 'used' });
  if (!(await checkWork(token, nonce, POW_BITS))) return json({ ok: false, reason: 'work' });
  if (now - data.iat < MIN_SOLVE_MS) return json({ ok: false, reason: 'wrong' });
  // 全角や小文字で入れても同じに扱う
  const given = answer.normalize('NFKC').toUpperCase().replace(/\s+/g, '');
  if (given !== data.c) return json({ ok: false, reason: 'wrong' });
  return json({ ok: true, email: env.CONTACT_EMAIL });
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

// ---------- 問題の画像を作る ----------
// 「動いているときだけ見える文字」。画面は白と黒の点の雑音で、文字の中の点は上へ、外の点は下へ流れる。
// どの1コマも一面の雑音で(白と黒は半々、文字のふちもない)、止めた画面やスクリーンショットには文字が写らない。
// 人の目は動きの違いで形を見分けるので、動かしているあいだは読める。
// 送るのは全コマを縦に並べた1枚の PNG(2色・1ビット)。文字の形そのものは送らない。
const GW = 184, GH = 56;     // 1コマの大きさ(点の数)
const FRAMES = 60;           // コマ数(30コマ/秒で2秒。最後のコマから最初へつながる)
const REFRESH = 0.08;        // 毎コマ、流れと関係なく入れ替える点の割合

// 線の太い文字(0〜1 の枠の中の折れ線)。見間違えやすい形(O と 0、I と 1 など)は入れない
const GLYPHS = {
  A: [[[0, 1], [0.5, 0], [1, 1]], [[0.22, 0.62], [0.78, 0.62]]],
  C: [[[0.95, 0.14], [0.62, 0], [0.3, 0.03], [0.07, 0.22], [0, 0.5], [0.07, 0.78], [0.3, 0.97], [0.62, 1], [0.95, 0.86]]],
  E: [[[1, 0], [0, 0], [0, 1], [1, 1]], [[0, 0.5], [0.75, 0.5]]],
  F: [[[1, 0], [0, 0], [0, 1]], [[0, 0.5], [0.75, 0.5]]],
  H: [[[0, 0], [0, 1]], [[1, 0], [1, 1]], [[0, 0.5], [1, 0.5]]],
  K: [[[0, 0], [0, 1]], [[1, 0], [0, 0.6]], [[0.32, 0.4], [1, 1]]],
  L: [[[0, 0], [0, 1], [1, 1]]],
  M: [[[0, 1], [0, 0], [0.5, 0.62], [1, 0], [1, 1]]],
  N: [[[0, 1], [0, 0], [1, 1], [1, 0]]],
  P: [[[0, 1], [0, 0], [0.7, 0], [0.95, 0.12], [1, 0.27], [0.95, 0.42], [0.7, 0.54], [0, 0.54]]],
  R: [[[0, 1], [0, 0], [0.7, 0], [0.95, 0.12], [1, 0.27], [0.95, 0.42], [0.7, 0.54], [0, 0.54]], [[0.5, 0.54], [1, 1]]],
  T: [[[0, 0], [1, 0]], [[0.5, 0], [0.5, 1]]],
  V: [[[0, 0], [0.5, 1], [1, 0]]],
  X: [[[0, 0], [1, 1]], [[1, 0], [0, 1]]],
  Y: [[[0, 0], [0.5, 0.5], [1, 0]], [[0.5, 0.5], [0.5, 1]]],
  3: [[[0.05, 0.1], [0.3, 0], [0.7, 0], [0.95, 0.14], [0.95, 0.34], [0.7, 0.48], [0.38, 0.48]], [[0.7, 0.48], [1, 0.62], [1, 0.86], [0.7, 1], [0.3, 1], [0.02, 0.9]]],
  4: [[[0.72, 1], [0.72, 0], [0, 0.68], [1, 0.68]]],
  7: [[[0, 0], [1, 0], [0.4, 1]]],
};
const ALPHABET = Object.keys(GLYPHS);
const CODE_LEN = 4;

function makeCode() {
  let c = '';
  for (let i = 0; i < CODE_LEN; i++) c += ALPHABET[Math.floor(rand() * ALPHABET.length)];
  return c;
}

// 文字の形(どの点が文字の中か)。位置・傾き・大きさ・太さを毎回ばらつかせ、全体を波打たせる
function makeMask(code) {
  const segs = [];
  [...code].forEach((ch, i) => {
    const w = 24 + rand() * 6, h = 36 + rand() * 6;
    const cx = 27 + i * 43 + (rand() - 0.5) * 8, cy = GH / 2 + (rand() - 0.5) * 6;
    const rot = ((rand() - 0.5) * 30 * Math.PI) / 180, skew = (rand() - 0.5) * 0.4;
    const r = 2.6 + rand() * 0.8;
    const cos = Math.cos(rot), sin = Math.sin(rot);
    const tf = ([u, v]) => {
      const x = (u - 0.5) * w + (v - 0.5) * h * skew, y = (v - 0.5) * h;
      return [cx + x * cos - y * sin, cy + x * sin + y * cos];
    };
    for (const line of GLYPHS[ch]) {
      for (let k = 0; k + 1 < line.length; k++) segs.push([...tf(line[k]), ...tf(line[k + 1]), r]);
    }
  });
  const ax = 1.5 + rand() * 1.5, fx = 0.1 + rand() * 0.08, px = rand() * 6.3;
  const ay = 1 + rand() * 1.5, fy = 0.05 + rand() * 0.05, py = rand() * 6.3;
  const mask = new Uint8Array(GW * GH);
  for (let y = 0; y < GH; y++) {
    for (let x = 0; x < GW; x++) {
      const qx = x + 0.5 + ax * Math.sin(y * fx + px), qy = y + 0.5 + ay * Math.sin(x * fy + py);
      for (const [x1, y1, x2, y2, r] of segs) {
        const dx = x2 - x1, dy = y2 - y1;
        const t = Math.max(0, Math.min(1, ((qx - x1) * dx + (qy - y1) * dy) / (dx * dx + dy * dy || 1)));
        if ((qx - x1 - t * dx) ** 2 + (qy - y1 - t * dy) ** 2 <= r * r) { mask[y * GW + x] = 1; break; }
      }
    }
  }
  return mask;
}

async function drawChallenge(code) {
  const mask = makeMask(code);
  // 流れる2枚の雑音。縦の周期をコマ数と同じにして、最後のコマから最初へ途切れずにつなぐ
  // どの点も、1周のあいだに白と黒がちょうど半分ずつになるようにする
  // (全コマを重ねて平均しても、文字の中と外で明るさが変わらない)
  const stream = () => {
    const a = new Uint8Array(GW * FRAMES);
    const r = new Uint32Array(randomBytes(GW * FRAMES * 4).buffer);
    for (let x = 0; x < GW; x++) {
      const col = Array.from({ length: FRAMES }, (_, k) => (k < FRAMES / 2 ? 1 : 0));
      for (let k = FRAMES - 1; k > 0; k--) {
        const j = r[x * FRAMES + k] % (k + 1);
        [col[k], col[j]] = [col[j], col[k]];
      }
      for (let k = 0; k < FRAMES; k++) a[k * GW + x] = col[k];
    }
    return a;
  };
  const fg = stream(), bg = stream();
  const fresh = randomBytes(GW * GH * FRAMES);
  const rowBytes = Math.ceil(GW / 8);
  const raw = new Uint8Array((rowBytes + 1) * GH * FRAMES);
  for (let f = 0; f < FRAMES; f++) {
    for (let y = 0; y < GH; y++) {
      const o = (f * GH + y) * (rowBytes + 1);
      const fy = ((y + f) % FRAMES) * GW;                 // 文字の中: 上へ流れる
      const by = (((y - f) % FRAMES) + FRAMES) % FRAMES * GW; // 文字の外: 下へ流れる
      for (let x = 0; x < GW; x++) {
        const i = y * GW + x;
        const n = fresh[f * GW * GH + i];
        let v = mask[i] ? fg[fy + x] : bg[by + x];
        if (n < REFRESH * 256) v = n & 1;
        if (v) raw[o + 1 + (x >> 3)] |= 0x80 >> (x & 7);
      }
    }
  }
  // 2色(暗い色と明るい色)は毎回少し変える
  const hue = 200 + rand() * 50;
  const palette = new Uint8Array([...hsl(hue, 0.5, 0.06 + rand() * 0.04), ...hsl(hue, 0.3, 0.86 + rand() * 0.1)].map(v => clamp(v)));
  return encodePNG(raw, GW, GH * FRAMES, palette);
}

// PNG に書き出す(2色のパレット・1ビット。raw は行ごとに「フィルター 0 + 詰めた点」)
async function encodePNG(raw, w, h, palette) {
  const zipped = new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer());
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, w); dv.setUint32(4, h);
  ihdr.set([1, 3, 0, 0, 0], 8);
  return concat([
    new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('PLTE', palette),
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
// getRandomValues は1回に 65536 バイトまでなので、分けて埋める
function randomBytes(n) {
  const a = new Uint8Array(n);
  for (let i = 0; i < n; i += 65536) crypto.getRandomValues(a.subarray(i, Math.min(n, i + 65536)));
  return a;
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
