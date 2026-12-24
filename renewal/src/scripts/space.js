// 3D のページ(/3d/)の画面まわり: 空間(space-gl.js)を作り、押されたものに応じて
// 作品の説明のカードを開いたり、ページを移ったりする。WebGL が使えないときは案内を出す。
import { createSpace } from './space-gl.js';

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

  let space;
  try {
    space = createSpace(stage, {
      works: data.works,
      links: data.links,
      reduced,
      onPick: item => (item.type === 'work' ? openCard(item.index) : links[item.index].click()),
      onHover: (item, x, y) => {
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
  onReady(() => space.start());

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
