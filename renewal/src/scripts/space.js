// 3D のページ(/3d/)の画面まわり: 空間(space-gl.js)を作り、押されたものに応じて
// 作品の説明のカードを開いたり、ページを移ったりする。WebGL が使えないときは案内を出す。
import { createSpace, INTRO } from './space-gl.js';
import { createAudio } from './space-audio.js';

function canUseWebGL() {
  try {
    const c = document.createElement('canvas');
    return !!(c.getContext('webgl2') || c.getContext('webgl'));
  } catch {
    return false;
  }
}

function onReady(fn) {
  if (!document.body.classList.contains('is-loading')) fn();
  else document.addEventListener('kd:ready', fn, { once: true });
}

async function init() {
  const root = document.querySelector('[data-space]');
  if (!root) return;
  const stage = root.querySelector('[data-space-gl]');
  const data = JSON.parse(root.dataset.space);
  const links = [...root.querySelectorAll('[data-space-link]')];
  const card = root.querySelector('[data-card]');
  const tip = root.querySelector('[data-tip]');
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  if (!canUseWebGL()) {
    root.classList.add('is-fallback');
    return;
  }

  // 文字の画像にフォントを使うので、読み込みを待つ(待ちすぎないように最大 1.5 秒)
  await Promise.race([
    document.fonts ? document.fonts.load('700 120px "Stack Sans Notch"') : Promise.resolve(),
    new Promise(resolve => setTimeout(resolve, 1500)),
  ]).catch(() => {});

  // ---- 入ってくるときの演出(ページの側: 上下の帯、タイトル、光、距離の表示) ----
  const status = root.querySelector('[data-intro-status]');
  const bar = root.querySelector('[data-intro-bar]');
  const dist = root.querySelector('[data-intro-dist]');
  const body = document.body;
  const fmt = new Intl.NumberFormat('en-US');
  const audio = createAudio();
  const onIntro = (progress, done, skipped) => {
    if (done) {
      root.classList.remove('is-intro');
      body.classList.remove('is-space-intro');
      if (skipped) audio.stopIntro();
      return;
    }
    const sec = progress * INTRO.end;
    // ワープのあいだは、着くまでの距離が減っていく
    const left = Math.max(0, 1 - sec / INTRO.warpEnd);
    dist.textContent = left > 0 ? `${fmt.format(Math.round(12480 * left * left))} LY` : '0 LY';
    status.textContent = sec < INTRO.warpEnd ? 'WARP DRIVE' : sec < INTRO.ring ? 'ARRIVED' : 'BUILDING SPACE';
    bar.style.transform = `scaleX(${progress})`;
  };
  const playIntro = () => {
    root.classList.remove('is-intro');
    void root.offsetWidth; // CSS の動きを最初からやり直す
    root.classList.add('is-intro');
    body.classList.add('is-space-intro');
  };

  let space;
  let lastHover = '';
  try {
    space = createSpace(stage, {
      works: data.works,
      links: data.links,
      reduced,
      onIntro,
      onPick: item => {
        audio.whoosh();
        if (item.type === 'work') openCard(item.index);
        else links[item.index].click();
      },
      onHover: (item, x, y) => {
        // 合わせたものが変わったときだけ、小さな音を鳴らす
        const key = item ? item.type + item.index : '';
        if (key !== lastHover) { lastHover = key; if (item) audio.tick(); }
        if (!item) { tip.hidden = true; return; }
        tip.textContent = item.type === 'work' ? `${item.name} — OPEN` : `GO TO ${item.name}`;
        tip.style.transform = `translate(${x + 16}px, ${y + 16}px)`;
        tip.hidden = false;
      },
    });
  } catch (err) {
    root.classList.add('is-fallback');
    return;
  }
  onReady(() => {
    if (!reduced) playIntro();
    space.start();
    audio.playIntro(0);
  });
  root.querySelector('[data-skip]').addEventListener('click', () => space.skip());
  root.querySelector('[data-replay]').addEventListener('click', () => {
    closeCard();
    playIntro();
    space.replay();
    audio.playIntro(0);
  });
  if (reduced) root.querySelector('[data-replay]').hidden = true;
  // ---- 音のオン・オフ(ボタンは上の帯と左下の2か所。選んだ状態は覚えておく) ----
  const soundButtons = [...root.querySelectorAll('[data-sound]')];
  const showSound = () => soundButtons.forEach(b => {
    b.setAttribute('aria-pressed', String(audio.on));
    b.querySelector('b').textContent = audio.on ? 'ON' : 'OFF';
  });
  soundButtons.forEach(b => b.addEventListener('click', () => {
    const next = !audio.on;
    // 入ってくる動きの途中でオンにしたら、いまの時刻から続きの音を鳴らす
    audio.setOn(next, next && space.playing ? space.introTime : null);
    try { localStorage.setItem('kd-sound', next ? '1' : '0'); } catch (e) {}
    showSound();
  }));
  // 前にオンにしていた人は、最初に押したときに鳴り出す(ブラウザが、押す前の音を許さないため)
  let wantSound = false;
  try { wantSound = localStorage.getItem('kd-sound') === '1'; } catch (e) {}
  if (wantSound) {
    const resume = e => {
      if (e.target.closest && e.target.closest('[data-sound]')) return;
      if (!audio.on) { audio.setOn(true, space.playing ? space.introTime : null); showSound(); }
    };
    window.addEventListener('pointerdown', resume, { once: true, capture: true });
    window.addEventListener('keydown', resume, { once: true, capture: true });
  }

  // ---- 出ていくワープ(EXIT 3D と、空間の名前から別のページへ行くとき) ----
  let leavingTo = null;
  root.querySelectorAll('[data-warp-out]').forEach(a => a.addEventListener('click', e => {
    if (reduced || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault(); // ふつうのページ移動の幕(main.js)は出さない
    if (leavingTo) return;
    leavingTo = a.href;
    closeCard();
    tip.hidden = true;
    root.classList.remove('is-intro');
    root.classList.add('is-warp-out');
    body.classList.add('is-space-intro');
    audio.warpOut(space.leaveDuration);
    try { sessionStorage.setItem('kd-nav', '1'); } catch (err) {}
    space.warpOut().then(() => setTimeout(() => { location.href = leavingTo; }, 120));
  }));
  // 戻るボタンでキャッシュから戻ってきたときは、最初からやり直す
  window.addEventListener('pageshow', e => { if (e.persisted && leavingTo) location.reload(); });

  // 入ってくる動きの途中で、キーを押したら飛ばす
  document.addEventListener('keydown', e => {
    if (e.target.closest && e.target.closest('button, a')) return; // ボタンを押したキーでは飛ばさない
    if (space.playing) space.skip();
  });

  // ---- 作品の説明のカード ----
  const fields = {
    num: card.querySelector('[data-card-num]'),
    cat: card.querySelector('[data-card-cat]'),
    title: card.querySelector('[data-card-title]'),
    desc: card.querySelector('[data-card-desc]'),
    links: card.querySelector('[data-card-links]'),
  };
  const close = card.querySelector('[data-card-close]');
  function openCard(i) {
    const w = data.works[i];
    fields.num.textContent = String(i + 1).padStart(2, '0');
    fields.cat.textContent = w.category;
    fields.title.textContent = w.title;
    fields.desc.textContent = w.description;
    fields.links.replaceChildren(...w.links.map((link, j) => {
      const a = document.createElement('a');
      a.className = 'btn ' + (j === 0 ? 'btn--light' : 'btn--ghost');
      a.href = link.href;
      a.innerHTML = `${link.label} <span class="btn__arrow" aria-hidden="true">→</span>`;
      return a;
    }));
    card.hidden = false;
    requestAnimationFrame(() => card.classList.add('is-open'));
    space.setPaused(true);
    close.focus({ preventScroll: true });
  }
  function closeCard() {
    if (card.hidden) return;
    card.classList.remove('is-open');
    space.setPaused(false);
    setTimeout(() => { if (!card.classList.contains('is-open')) card.hidden = true; }, 300);
  }
  close.addEventListener('click', closeCard);
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closeCard(); });
}

init();
