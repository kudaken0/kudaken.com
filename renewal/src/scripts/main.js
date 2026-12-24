// GSAP と Lenis は npm から読み込む(Astro がまとめて1つの JS にする)
import Lenis from 'lenis';
import { gsap } from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { initMotion } from './motion.js';

(() => {
  'use strict';

  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

  // ローディング: K を組み立て(約1.6秒)、読み込み完了後にパーツを散らして幕を上げる
  function initLoader() {
    const loader = document.querySelector('.loader');
    const finish = () => {
      document.body.classList.remove('is-loading');
      if (lenis) lenis.start();
      document.dispatchEvent(new Event('kd:ready'));
      if (loader) loader.remove();
    };
    if (!loader || reducedMotion.matches) return finish();

    const count = loader.querySelector('[data-loader-count]');
    // ページ移動で来たときは、移動前の幕から続けて見せるので少し短くする
    let fromNav = false;
    try { fromNav = sessionStorage.getItem('kd-nav') === '1'; sessionStorage.removeItem('kd-nav'); } catch (e) {}
    const MIN = fromNav ? 1300 : 1700;   // 組み立てアニメーションを見せる最低時間
    const MAX = 5000;   // 読み込みが遅くてもこれ以上は待たない
    const start = performance.now();
    let loaded = false;
    let shown = 0;
    let last = start;
    let exiting = false;

    function exit() {
      if (exiting) return;
      exiting = true;
      if (count) count.textContent = '100';
      loader.classList.add('is-exit');
      setTimeout(() => {
        document.body.classList.remove('is-loading');
        if (lenis) lenis.start();
        loader.classList.add('is-done');
        document.dispatchEvent(new Event('kd:ready')); // GSAP の登場の動き(motion.js)を始める
      }, 450);
      setTimeout(() => loader.remove(), 1300);
    }

    // 退場のタイミングは時間で決める(描画のコマ数には頼らない)
    function onLoaded() {
      loaded = true;
      setTimeout(exit, Math.max(0, MIN - (performance.now() - start)));
    }
    if (document.readyState === 'complete') onLoaded();
    else window.addEventListener('load', onLoaded, { once: true });
    setTimeout(exit, MAX);

    // カウンターの表示だけを毎フレーム更新する
    function tick(now) {
      if (exiting) return;
      const elapsed = now - start;
      const dt = now - last;
      last = now;
      // 読み込み完了までは 90 で止め、完了後は最低時間でちょうど 100 になるように進める
      const linear = Math.min(100, elapsed / MIN * 100);
      const target = loaded ? linear : Math.min(90, linear);
      shown += (target - shown) * (1 - Math.exp(-dt / 120));
      if (count) count.textContent = String(Math.round(shown)).padStart(3, '0');
      requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  }

  // 全画面メニュー
  function initMenu() {
    const button = document.querySelector('.menu-btn');
    const menu = document.getElementById('menu');
    if (!button || !menu) return;
    const label = button.querySelector('.menu-btn__label');
    const background = [...document.querySelectorAll('main, .site-footer, .logo')];
    let open = false;

    function setOpen(next) {
      if (next === open) return;
      open = next;
      button.setAttribute('aria-expanded', String(open));
      label.textContent = open ? 'CLOSE' : 'MENU';
      menu.classList.toggle('is-open', open);
      menu.setAttribute('aria-hidden', String(!open));
      menu.inert = !open;
      background.forEach(el => { el.inert = open; });
      document.body.classList.toggle('is-menu-open', open);
      if (lenis) { if (open) lenis.stop(); else lenis.start(); }
      if (open) {
        const first = menu.querySelector('a[href]');
        if (first) setTimeout(() => first.focus(), 300);
      } else {
        button.focus();
      }
    }

    button.addEventListener('click', () => setOpen(!open));
    menu.addEventListener('click', event => {
      const a = event.target.closest('a[href]');
      if (!a) return;
      // 同じページの中の移動(#profile など)だけ、メニューを閉じる。
      // 別のページや外のサイトへ移るときは開いたままにして、上から幕をかぶせる
      // (先に閉じると、幕が上がりきるまでのあいだ、今のページが一瞬見えてしまう)
      const url = new URL(a.href, location.href);
      if (url.origin === location.origin && url.pathname === location.pathname && url.search === location.search) setOpen(false);
    });
    document.addEventListener('keydown', event => {
      if (!open) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        setOpen(false);
      } else if (event.key === 'Tab') {
        const focusable = [button, ...menu.querySelectorAll('a[href]')];
        const index = focusable.indexOf(document.activeElement);
        const next = (index + (event.shiftKey ? -1 : 1) + focusable.length) % focusable.length;
        event.preventDefault();
        focusable[next].focus();
      }
    });
    window.addEventListener('pageshow', () => setOpen(false));
  }

  // K のパーツを並べたパターン
  function initDividers() {
    const dividers = document.querySelectorAll('[data-divider]');
    if (!dividers.length) return;
    if (!('IntersectionObserver' in window)) {
      dividers.forEach(d => d.classList.add('is-in'));
      return;
    }
    const observer = new IntersectionObserver(entries => {
      entries.forEach(entry => {
        if (!entry.isIntersecting) return;
        entry.target.classList.add('is-in');
        observer.unobserve(entry.target);
      });
    }, { threshold: .5 });
    dividers.forEach(d => observer.observe(d));
  }

  // スクロール連動: ヒーロー動画のズーム、ナビ番号、ヘッダーの色
  // ヘッダーの色と、右下の「SCROLL DOWN 01 / 05」。
  // 位置はスクロールのたびに測らず、ScrollTrigger が画面サイズが変わったときだけ測る
  function initScroll() {
    const indicator = document.querySelector('.scroll-indicator');
    const header = document.querySelector('.site-header');
    const light = document.querySelector('.profile');
    const current = document.querySelector('[data-current]');
    const sections = ['top', 'works', 'profile', 'link', 'contact']
      .map(id => document.getElementById(id)).filter(Boolean);

    // 明るいセクション(PROFILE)にヘッダーが重なっているあいだは、ヘッダーの文字を黒に
    if (header && light) {
      ScrollTrigger.create({
        trigger: light, start: 'top 50px', end: 'bottom 50px',
        toggleClass: { targets: header, className: 'is-light' },
      });
    }
    // 画面の真ん中を越えたセクションの番号と、いちばん下の近くで隠すこと。
    // 各セクションの位置は測り直し(refresh)のときだけ測っておき、スクロール中は比べるだけにする
    // (ヒーローは sticky なので getBoundingClientRect ではなく offsetTop で測る)
    if (current || indicator) {
      let tops = [];
      let shown = -1;
      let mailTop = Infinity;
      const mail = document.querySelector('.contact__mail');
      ScrollTrigger.create({
        start: 0,
        end: 'max',
        onRefresh: self => {
          tops = sections.map(sec => sec.offsetTop);
          // メールアドレスの欄(CAPTCHA の画像)が画面の下の端まで来たら隠す(左下の表示が画像に重なるため)
          mailTop = mail ? mail.getBoundingClientRect().top + window.scrollY : Infinity;
          update(self);
        },
        onUpdate: update,
      });
      function update(self) {
        const y = self.scroll();
        if (current) {
          const line = y + window.innerHeight * 0.5;
          let index = 0;
          tops.forEach((top, i) => { if (top < line) index = i; });
          if (index !== shown) {
            shown = index;
            current.textContent = String(index + 1).padStart(2, '0');
          }
        }
        if (indicator) indicator.classList.toggle('is-hidden', y >= ScrollTrigger.maxScroll(window) - 40 || y + window.innerHeight - 20 > mailTop);
      }
    }
  }

  function initWorks() {
    const stage = document.querySelector('.works__stage');
    const list = document.querySelector('.works__list');
    if (!stage || !list) return;
    const works = [...list.querySelectorAll('.work')];
    const images = [...stage.querySelectorAll('.works__frame img')];
    const cat = stage.querySelector('[data-works-cat]');
    const title = stage.querySelector('[data-works-title]');

    // 1. 名前の画像を作る
    // 中抜き文字を SVG フィルターで毎フレーム描くと、スマホでは重くてチラつく。
    // そこで、フォントが読み込まれたあとに canvas で「中抜き」と「塗り」の画像を1回だけ作り、
    // 流すのはその画像にする(画像を動かすだけなので軽い)。
    const cache = new Map();
    function renderName(text, fontSize) {
      const key = text + '@' + fontSize;
      if (cache.has(key)) return cache.get(key);
      // canvas の中は実ピクセルで描く(ctx.scale は使わない)。文字の大きさは整数 px にする
      const dpr = Math.min(window.devicePixelRatio || 1, 3);
      const px = Math.round(fontSize * dpr);
      const ctx0 = document.createElement('canvas').getContext('2d');
      ctx0.font = `bold ${px}px "Stack Sans Notch", "LINE Seed JP", sans-serif`;
      // 端末によって font の指定が効かず小さく描かれることがあるので、大文字の高さを測って補正する
      // (大文字の高さは文字サイズのおよそ 0.72 倍)
      const cap = ctx0.measureText('H').actualBoundingBoxAscent || px * .72;
      const k = cap < px * .6 ? (px * .72) / cap : 1;
      const spacing = -0.02 * px;
      const stroke = Math.max(1, fontSize * 0.016) * dpr; // 輪郭の太さ(実ピクセル)
      // 字間を詰めて1文字ずつ置く位置を出す(補正前の単位)
      const chars = [...text];
      const xs = [];
      let x = 0;
      chars.forEach(ch => { xs.push(x); x += ctx0.measureText(ch).width + spacing / k; });
      const textW = (x - spacing / k) * k;
      const m = ctx0.measureText(text);
      const ascent = (m.actualBoundingBoxAscent || cap) * k;
      const descent = (m.actualBoundingBoxDescent || 0) * k;
      const pad = Math.ceil(stroke + 2 * dpr);
      const W = Math.ceil(textW + pad * 2);
      const H = Math.ceil(px * 1.1);
      const baseline = (H + ascent - descent) / 2;

      function canvas() {
        const c = document.createElement('canvas');
        c.width = W;
        c.height = H;
        return [c, c.getContext('2d')];
      }
      // 塗り
      const [fill, fctx] = canvas();
      fctx.font = ctx0.font;
      fctx.fillStyle = '#fff';
      fctx.translate(pad, baseline);
      fctx.scale(k, k);
      chars.forEach((ch, i) => fctx.fillText(ch, xs[i], 0));
      // 中抜き: 塗りを周りにずらして重ね(太らせ)、元の形を抜く
      const [outline, octx] = canvas();
      const steps = 24;
      for (let i = 0; i < steps; i++) {
        const t = (i / steps) * Math.PI * 2;
        octx.drawImage(fill, Math.cos(t) * stroke, Math.sin(t) * stroke);
      }
      octx.globalCompositeOperation = 'destination-out';
      octx.drawImage(fill, 0, 0);

      const out = { outline: outline.toDataURL(), fill: fill.toDataURL(), w: W / dpr, h: H / dpr };
      cache.set(key, out);
      return out;
    }


    // 2. トラックを組み立てる(名前をスペースで並べ、同じものを2つつないで -50% で継ぎ目なくループ)
    function build() {
      const fontSize = parseFloat(getComputedStyle(works[0].querySelector('.work__row')).fontSize);
      // 画面の幅に合わせた速さ(スマホではゆっくり)
      const speed = Math.min(80, Math.max(26, window.innerWidth * 0.055));
      works.forEach(work => {
        const track = work.querySelector('.work__track');
        const name = track.dataset.name;
        const img = renderName(name, fontSize);
        const gap = fontSize * 0.45; // 名前と名前の間はスペースだけ
        const group = document.createElement('span');
        group.className = 'work__group';
        track.textContent = '';
        track.appendChild(group);
        const count = Math.max(2, Math.ceil((window.innerWidth * 1.2) / (img.w + gap)));
        for (let i = 0; i < count; i++) {
          const n = document.createElement('span');
          n.className = 'work__name';
          n.style.width = `${img.w}px`;
          n.style.height = `${img.h}px`;
          n.style.marginRight = `${gap}px`;
          n.innerHTML = `<img class="work__o" src="${img.outline}" alt="" width="${Math.round(img.w)}" height="${Math.round(img.h)}" draggable="false"><img class="work__f" src="${img.fill}" alt="" width="${Math.round(img.w)}" height="${Math.round(img.h)}" draggable="false">`;
          group.appendChild(n);
        }
        track.appendChild(group.cloneNode(true));
        const groupW = count * (img.w + gap);
        track.style.setProperty('--dur', `${(groupW / speed).toFixed(1)}s`);
      });
    }
    const fontReady = document.fonts && document.fonts.load
      ? document.fonts.load('700 40px "Stack Sans Notch"').catch(() => {})
      : Promise.resolve();
    fontReady.then(build);
    // フォントが全部そろったら、念のため作り直す(端末によっては load の時点でまだ使えないことがある)
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(() => { cache.clear(); build(); });
    }
    let resizeTimer;
    let lastW = window.innerWidth;
    window.addEventListener('resize', () => {
      // スマホはスクロールでアドレスバーが出入りして高さだけ変わるので、幅が変わったときだけ作り直す
      if (window.innerWidth === lastW) return;
      lastW = window.innerWidth;
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(build, 250);
    });

    // 3. 後ろの画像の切り替え
    let current = -1;
    let active = null;
    function setCurrent(i) {
      if (i === current) return;
      current = i;
      images.forEach((img, k) => img.classList.toggle('is-current', k === i));
      cat.textContent = works[i].dataset.cat;
      title.textContent = works[i].dataset.title;
    }
    function activate(work) {
      if (active) active.classList.remove('is-active');
      active = work;
      if (work) {
        work.classList.add('is-active');
        setCurrent(works.indexOf(work));
      }
      stage.classList.toggle('is-hovering', !!work);
      list.classList.toggle('is-hovering', !!work);
    }
    setCurrent(0);

    // 何も選んでいないときは順番に切り替える
    let timer = 0;
    function startAuto() {
      stopAuto();
      if (reducedMotion.matches) return;
      timer = setInterval(() => {
        if (!active) setCurrent((current + 1) % works.length);
      }, 3200);
    }
    function stopAuto() { clearInterval(timer); }
    startAuto();

    // 4. カーソルを合わせた行はゆっくり流す(止めない)
    const SLOW = .18;
    let rafSpeed = 0;
    let lastT = 0;
    function speedLoop(now) {
      // 約0.5秒かけて速度を変える(フレーム数ではなく経過時間で計算)
      const dt = lastT ? Math.min(100, now - lastT) : 16;
      lastT = now;
      const k = 1 - Math.exp(-dt / 160);
      // スクロールの速さに合わせて一時的に速く流す(Lenis の velocity は 1フレームあたりの px)
      const v = lenis ? Math.abs(lenis.velocity) : 0;
      const boost = 1 + Math.min(4, v / 8);
      let moving = v > 0.05;
      works.forEach(work => {
        const target = (work === active ? SLOW : 1) * boost;
        work.querySelector('.work__track').getAnimations().forEach(anim => {
          const rate = anim.playbackRate + (target - anim.playbackRate) * k;
          const next = Math.abs(target - rate) < .005 ? target : rate;
          if (next !== anim.playbackRate) anim.updatePlaybackRate(next);
          if (next !== target) moving = true;
        });
      });
      rafSpeed = moving ? requestAnimationFrame(speedLoop) : 0;
    }
    function kickSpeed() {
      if (!rafSpeed) {
        lastT = 0;
        rafSpeed = requestAnimationFrame(speedLoop);
      }
    }
    if (lenis && !reducedMotion.matches) lenis.on('scroll', kickSpeed);

    // click の pointerType はブラウザによって入らない・mouse になることがあるので、
    // 直前の pointerdown の種類と、ホバーできる端末かどうかで判断する
    const canHover = window.matchMedia('(hover: hover) and (pointer: fine)');
    let lastPointer = canHover.matches ? 'mouse' : 'touch';
    document.addEventListener('pointerdown', e => { lastPointer = e.pointerType || lastPointer; }, true);
    document.addEventListener('touchstart', () => { lastPointer = 'touch'; }, { capture: true, passive: true });
    const isMouse = () => lastPointer === 'mouse' && canHover.matches;

    // マウス: 流れている文字の上にカーソルがあるときだけ反応する(文字と文字の間は反応しない)。
    // 文字はカーソルが止まっていても動くので、カーソルが一覧の上にあるあいだは毎フレーム
    // カーソルの下にあるものを調べる
    let pointer = null;
    let hoverName = null;
    let rafHit = 0;
    function setHoverName(name) {
      if (name === hoverName) return;
      if (hoverName) hoverName.classList.remove('is-hover');
      hoverName = name;
      if (name) name.classList.add('is-hover');
      const work = name ? name.closest('.work') : null;
      if (work !== active) {
        activate(work);
        kickSpeed();
      }
    }
    function hitLoop() {
      rafHit = 0;
      if (!pointer) return;
      const el = document.elementFromPoint(pointer.x, pointer.y);
      setHoverName(el && list.contains(el) ? el.closest('.work__name') : null);
      rafHit = requestAnimationFrame(hitLoop);
    }
    list.addEventListener('pointermove', e => {
      if (e.pointerType !== 'mouse') return;
      pointer = { x: e.clientX, y: e.clientY };
      if (!rafHit) rafHit = requestAnimationFrame(hitLoop);
    });
    list.addEventListener('pointerleave', e => {
      if (e.pointerType !== 'mouse') return;
      pointer = null;
      cancelAnimationFrame(rafHit);
      rafHit = 0;
      setHoverName(null);
    });

    works.forEach(work => {
      const row = work.querySelector('.work__row');
      // タッチ: 名前をタップすると、その名前1つが白く塗られ、後ろの画像が切り替わる(マウスのホバーと同じ見た目)。
      // 同じ名前をもう一度タップするか、名前と名前の間をタップすると元に戻る
      row.addEventListener('click', e => {
        if (isMouse()) return;
        const name = e.target.closest('.work__name');
        setHoverName(name && name !== hoverName ? name : null);
      });
    });
    document.addEventListener('click', e => {
      // タッチ: 一覧の外をタップしたら元に戻す
      if (hoverName && !isMouse() && !e.target.closest('.work')) setHoverName(null);
    });
  }

  function initVideo() {
    const video = document.querySelector('.hero__frame video');
    if (!video) return;
    const update = () => {
      if (reducedMotion.matches) {
        video.pause();
      } else {
        const playback = video.play();
        if (playback) playback.catch(() => {});
      }
    };
    reducedMotion.addEventListener('change', update);
    update();
  }

  // メールアドレスを出す前の確認(自作の CAPTCHA。サーバー側は worker/index.js)。
  // 全コマを縦に並べた画像と暗号化した札をもらい、コマを 30 コマ/秒で順に描いて動かす。
  // 1コマだけでは雑音にしか見えず、動いているときだけ文字が見える。読んだ 4 文字を答える。
  // 答えるまでのあいだに、ブラウザで小さな計算(proof of work)を済ませておく
  function initContact() {
    const root = document.querySelector('[data-contact]');
    if (!root) return;
    const reveal = root.querySelector('[data-reveal]');
    const box = root.querySelector('[data-captcha]');
    const screen = root.querySelector('[data-captcha-screen]');
    const input = root.querySelector('[data-captcha-input]');
    const check = root.querySelector('[data-check]');
    const renew = root.querySelector('[data-renew]');
    const status = root.querySelector('[data-captcha-status]');
    const result = root.querySelector('[data-result]');
    const address = root.querySelector('[data-address]');
    const copy = root.querySelector('.copy');
    const ctx = screen.getContext('2d');

    let token = '';
    let work = null;     // proof of work の答え(Promise)
    let busy = false;
    let sprite = null;   // 全コマの画像
    let spec = null;     // { width, height, frames, fps }
    let raf = 0;
    let start = 0;

    const show = email => {
      stopPlay();
      box.hidden = true;
      reveal.hidden = true;
      address.textContent = email;
      address.href = 'mailto:' + email;
      copy.dataset.copy = email;
      result.hidden = false;
      // 同じタブで見ているあいだは、もう一度解かなくてよいようにする
      try { sessionStorage.setItem('kd-mail', email); } catch (e) {}
    };
    try { const saved = sessionStorage.getItem('kd-mail'); if (saved) show(saved); } catch (e) {}

    // コマを時間に合わせて描く(画面の書き換えの速さが 60 でも 120 でも、同じ速さで流れる)
    const draw = now => {
      raf = requestAnimationFrame(draw);
      if (!sprite || document.hidden) return;
      const f = Math.floor(((now - start) / 1000) * spec.fps) % spec.frames;
      ctx.drawImage(sprite, 0, f * spec.height, spec.width, spec.height, 0, 0, spec.width, spec.height);
    };
    const play = () => { if (!raf) { start = performance.now(); raf = requestAnimationFrame(draw); } };
    function stopPlay() { cancelAnimationFrame(raf); raf = 0; }

    // after: 問題を出したあとに残しておく文(まちがえたときの知らせを、次の問題でも見えるように)
    async function load(after = '') {
      busy = true;
      status.textContent = after || '問題を読み込んでいます…';
      check.disabled = true;
      input.value = '';
      try {
        const res = await fetch('/api/captcha', { cache: 'no-store' });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'error');
        const img = new Image();
        img.src = data.image;
        await img.decode();
        token = data.token;
        sprite = img;
        spec = data;
        screen.width = data.width;
        screen.height = data.height;
        ctx.imageSmoothingEnabled = false;
        play();
        work = solveWork(token, data.bits);
        status.textContent = after;
        check.disabled = false;
      } catch (err) {
        status.textContent = err.message === 'too_many'
          ? '短い時間に何度も試されたため、しばらくしてからもう一度お試しください。'
          : '問題を読み込めませんでした。もう一度お試しください。';
      }
      busy = false;
    }

    reveal.addEventListener('click', () => {
      box.hidden = false;
      reveal.hidden = true;
      load();
    });
    renew.addEventListener('click', () => { if (!busy) load(); });
    input.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing) check.click(); });

    check.addEventListener('click', async () => {
      if (busy || !token) return;
      const answer = input.value.trim();
      if (!answer) { status.textContent = '見えた文字を入力してください。'; input.focus(); return; }
      busy = true;
      check.disabled = true;
      status.textContent = '確かめています…';
      try {
        const nonce = await work;
        const res = await fetch('/api/captcha', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ token, answer, nonce }),
        });
        const data = await res.json();
        if (data.ok && data.email) {
          status.textContent = '';
          show(data.email);
          busy = false;
          return;
        }
        if (data.error === 'too_many') throw new Error('too_many');
        status.textContent = '正しくありませんでした。新しい問題でもう一度お試しください。';
        input.focus();
      } catch (err) {
        status.textContent = err.message === 'too_many'
          ? '短い時間に何度も試されたため、しばらくしてからもう一度お試しください。'
          : '確かめられませんでした。もう一度お試しください。';
      }
      busy = false;
      token = '';
      // 札は1回しか使えないので、次の問題を出す
      const msg = status.textContent;
      setTimeout(() => load(msg), 1200);
    });
  }

  // proof of work: SHA-256(token + ":" + nonce) の先頭 bits ビットがゼロになる nonce を探す
  async function solveWork(token, bits) {
    const enc = new TextEncoder();
    for (let n = 0; ; n++) {
      const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(token + ':' + n)));
      let left = bits, ok = true;
      for (let i = 0; left > 0; i++) {
        if (left >= 8) { if (hash[i] !== 0) { ok = false; break; } left -= 8; }
        else { if (hash[i] >> (8 - left) !== 0) ok = false; left = 0; }
      }
      if (ok) return String(n);
    }
  }

  function initCopy() {
    const button = document.querySelector('.copy');
    const status = document.querySelector('.copy__status');
    if (!button || !status) return;
    if (!navigator.clipboard) {
      button.hidden = true;
      return;
    }
    let timer;
    button.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(button.dataset.copy);
        status.textContent = 'メールアドレスをコピーしました。';
      } catch {
        status.textContent = 'コピーできませんでした。';
      }
      clearTimeout(timer);
      timer = setTimeout(() => { status.textContent = ''; }, 3000);
    });
  }

  function initYear() {
    const el = document.querySelector('[data-year]');
    if (el) el.textContent = String(new Date().getFullYear());
  }

  // ページ移動の幕: サイト内の別ページへのリンクを押したら、黒い幕が下から上がって画面を覆ってから移動する。
  // (幕には何も出さない。完成した K を出すと、移動先で K を組み立て直すときに一瞬ちらつくため)
  // 移動先では、いつものローディング(K の組み立て)から続く
  function initPageLeave() {
    if (reducedMotion.matches) return;
    const curtain = document.createElement('div');
    curtain.className = 'page-leave';
    curtain.setAttribute('aria-hidden', 'true');
    document.body.appendChild(curtain);

    let leaving = false;
    document.addEventListener('click', e => {
      if (leaving || e.defaultPrevented || e.button !== 0) return;
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = e.target.closest('a[href]');
      if (!a || (a.target && a.target !== '_self') || a.hasAttribute('download')) return;
      const url = new URL(a.href, location.href);
      if (url.origin !== location.origin) return;
      // 同じページの中の移動(#works など)は幕を出さない
      if (url.pathname === location.pathname && url.search === location.search) return;
      e.preventDefault();
      leaving = true;
      try { sessionStorage.setItem('kd-nav', '1'); } catch (err) {}
      document.body.classList.add('is-leaving');
      if (lenis && lenis.lock) lenis.lock();
      // 幕が閉じきってから移る。時間だけで移ると、端末が重いときに幕が閉じきる前に移り、
      // 前のページが一瞬見えてちらついた(たまに起きていた)。幕の動きが終わらない場合に備えて、時間でも移る
      let gone = false;
      const go = () => {
        if (gone) return;
        gone = true;
        curtain.removeEventListener('transitionend', onEnd);
        location.href = url.href;
      };
      const onEnd = ev => { if (ev.target === curtain && ev.propertyName === 'clip-path') go(); };
      curtain.addEventListener('transitionend', onEnd);
      setTimeout(go, 1200);
    });
    // 戻るボタンでキャッシュから戻ったときは幕を下ろしたままにしない
    window.addEventListener('pageshow', e => {
      if (!e.persisted) return;
      leaving = false;
      document.body.classList.remove('is-leaving');
      if (lenis) { if (lenis.reset) lenis.reset(); if (lenis.unlock) lenis.unlock(); lenis.start(); }
    });
  }

  // 滑らかなスクロール(Lenis)。GSAP の ScrollTrigger とも同期させる。
  // フレームを進めるのは Lenis の autoRaf だけ(gsap.ticker からは呼ばない。二重に進むとカクつく)
  let lenis = null;
  function initSmoothScroll() {
    gsap.registerPlugin(ScrollTrigger);
    lenis = new Lenis({
      autoRaf: true,
      anchors: true,               // ページ内リンク(#works など)も滑らかに
      stopInertiaOnNavigate: true, // 別ページへ移るときに惰性を止める
    });
    lenis.on('scroll', ScrollTrigger.update);
    // ローディング中は動かさない
    if (document.body.classList.contains('is-loading')) lenis.stop();
  }

  function init() {
    initSmoothScroll();
    initLoader();
    initPageLeave();
    initMenu();
    initDividers();
    initScroll();
    initWorks();
    document.documentElement.classList.add('js');
    initMotion();
    initVideo();
    initContact();
    initCopy();
    initYear();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})();
