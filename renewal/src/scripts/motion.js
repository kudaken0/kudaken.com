// GSAP の動き。スクロールは Lenis(main.js の initSmoothScroll)と ScrollTrigger でつないでいる。
// 動きを減らす設定の人には何もしない(gsap.matchMedia で、条件が外れたら元に戻る)。
import { gsap } from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { SplitText } from 'gsap/SplitText';

gsap.registerPlugin(ScrollTrigger, SplitText);
// 開発中(npm run dev)だけ、ブラウザから調べられるようにする
if (import.meta.env.DEV) window.__motion = { gsap, ScrollTrigger };

const EASE = 'expo.out';

// 1文字ずつに分け、それぞれを切り抜きの枠(mask)で包む。
// 見出しは行の高さが小さい(.8 など)ので、枠を上下に広げておかないと文字の上下が欠ける
function splitChars(el) {
  const split = SplitText.create(el, { type: 'chars', mask: 'chars' });
  split.masks.forEach(m => { m.style.padding = '.15em .06em'; m.style.margin = '-.15em -.06em'; });
  return split;
}

// 文字を1文字ずつ下から出す準備。分けてすぐに隠しておき、返した関数を呼ぶとせり上がる。
// (隠すのを出す直前にすると、ローディングの幕が上がったときに完成した文字が一瞬見えて、ちらつく)
// 出し終えても分割は戻さない(戻すと字詰めが変わって、見出しがガタっと動くため)
function prepareRise(el) {
  const split = splitChars(el);
  gsap.set(split.chars, { yPercent: 125 });
  const rise = (vars = {}) => gsap.to(split.chars, {
    yPercent: 0,
    duration: 1.1,
    ease: EASE,
    stagger: 0.04,
    ...vars,
  });
  rise.chars = split.chars;
  return rise;
}

// WebGL が使えるか(古い端末や、設定で切っている人には DOM の動きで見せる)
function canUseWebGL() {
  try {
    const c = document.createElement('canvas');
    return !!(c.getContext('webgl2') || c.getContext('webgl'));
  } catch {
    return false;
  }
}

// ヒーローの 3D のトンネルを、必要になったときだけ読み込んで動かす。
// 描くのは、トンネルが画面に出ている範囲(start〜end のスクロール位置)にいるあいだだけ
function initHeroGL(wrap, images, state, flyTrigger, start, end) {
  let gl = null;
  let active = false;
  let velocity = 0;
  const tilt = { x: 0, y: 0, tx: 0, ty: 0 };

  // 読み込みに失敗したら1回だけやり直す(デプロイの直後などに、まれに失敗する)。
  // それでもだめなら、最後の作品の画像を真ん中に置いて、何もない画面にならないようにする
  const load = retries => import('./hero-gl.js').catch(error => {
    if (!retries) throw error;
    return new Promise(resolve => setTimeout(resolve, 1000)).then(() => load(retries - 1));
  });
  load(1)
    .then(({ createHeroGL }) => {
      gl = createHeroGL(wrap, images);
      if (active) gsap.ticker.add(tick);
    })
    .catch(() => {
      wrap.classList.add('is-fallback');
      wrap.appendChild(images[images.length - 1].cloneNode());
    });

  ScrollTrigger.create({
    trigger: document.body,
    start,
    end,
    invalidateOnRefresh: true,
    onToggle: self => {
      active = self.isActive;
      if (!gl) return;
      if (active) gsap.ticker.add(tick);
      else gsap.ticker.remove(tick);
    },
    onRefresh: () => gl && gl.resize(),
  });

  // マウスの位置で、視点をわずかに傾ける(マウスで操作する端末だけ)
  if (window.matchMedia('(hover: hover) and (pointer: fine)').matches) {
    window.addEventListener('pointermove', e => {
      tilt.tx = (e.clientX / innerWidth) * 2 - 1;
      tilt.ty = (e.clientY / innerHeight) * 2 - 1;
    }, { passive: true });
  }

  const body = document.body;
  function tick(time) {
    // メニューを開いているあいだと、ページを移る幕を閉じているあいだは描かない
    // (後ろで描き続けると重くなり、幕の動きがカクついた)
    if (body.classList.contains('is-menu-open') || body.classList.contains('is-leaving')) return;
    // スクロールの速さは、急に変わらないようになめらかにする
    velocity += ((flyTrigger ? flyTrigger.getVelocity() : 0) - velocity) * 0.12;
    tilt.x += (tilt.tx - tilt.x) * 0.06;
    tilt.y += (tilt.ty - tilt.y) * 0.06;
    gl.render({ progress: state.progress, alpha: state.alpha, velocity, tiltX: tilt.x, tiltY: tilt.y, time });
  }
}

// ローディングの幕が上がったら呼ばれる(main.js の initLoader が 'kd:ready' を出す)
function onReady(fn) {
  if (!document.body.classList.contains('is-loading')) fn();
  else document.addEventListener('kd:ready', fn, { once: true });
}

export function initMotion() {
  const mm = gsap.matchMedia();

  mm.add('(prefers-reduced-motion: no-preference)', () => {
    // ---- トップ: ヒーロー ----
    const hero = document.querySelector('.hero');
    if (hero) {
      const stage = hero.querySelector('.hero__stage');
      const title = hero.querySelector('.hero__title span');
      const info = hero.querySelector('.hero__info');
      const scrollCue = hero.querySelector('.hero__scroll');
      const infoItems = info ? [...info.children] : [];
      const video = hero.querySelector('.hero__frame video');
      const shade = hero.querySelector('.hero__shade');
      const k = hero.querySelector('.hero__k');
      const kZoom = hero.querySelector('.hero__k-zoom');
      const shotsWrap = hero.querySelector('.hero__shots');
      const shots = [...shotsWrap.children];

      // 幕が上がったら、KUDAKEN が下からせり上がる
      // (スクロールで動かす要素と分けるため、右下の箱とボタンは中身を動かす)
      gsap.set(infoItems, { autoAlpha: 0, y: 30 });
      if (scrollCue) gsap.set(scrollCue, { autoAlpha: 0 });
      let cueReady = false;
      // スクロールし始めたら SCROLL を消し、いちばん上まで戻ったらまた出す
      if (scrollCue) {
        ScrollTrigger.create({
          start: 40,
          end: 'max',
          onEnter: () => gsap.to(scrollCue, { autoAlpha: 0, duration: 0.3, overwrite: true }),
          onLeaveBack: () => cueReady && gsap.to(scrollCue, { autoAlpha: 1, duration: 0.6, overwrite: true }),
        });
      }
      const riseTitle = prepareRise(title);
      onReady(() => {
        riseTitle({ duration: 1.4, stagger: 0.06, delay: 0.1 });
        gsap.to(infoItems, { autoAlpha: 1, y: 0, duration: 1.2, ease: EASE, stagger: 0.1, delay: 0.5 });
        // 右の端の SCROLL は、KUDAKEN が出そろってから出す
        if (scrollCue) {
          cueReady = true;
          if (window.scrollY < 40) gsap.to(scrollCue, { autoAlpha: 1, duration: 1, ease: 'power2.out', delay: 1.1, overwrite: true });
        }
      });

      // 範囲: 中身が画面に貼り付いているあいだ(ヒーローの高さ − 画面2枚)で K を通り抜け、
      // そのあと画面1枚ぶんで次のセクションがかぶさってくる
      const flyEnd = () => hero.offsetHeight - stage.offsetHeight * 2;
      const fly = gsap.timeline({
        defaults: { ease: 'none' },
        scrollTrigger: { trigger: document.body, start: 0, end: flyEnd, scrub: true, invalidateOnRefresh: true },
      });
      // 動画の K から、同じ位置のベクターの K に入れ替える(重なっているので切り替わりは見えない)
      fly.fromTo(k, { opacity: 0 }, { opacity: 1, duration: 0.04 }, 0)
        .fromTo(video, { opacity: 1 }, { opacity: 0, duration: 0.04 }, 0.02)
        // K の腕と青い帯のあいだのすき間に向かって寄っていき、K が横を通り過ぎる
        // (中心はすき間の中の点。動画の座標 1920×1080 で指定)
        .fromTo(kZoom, { scale: 1, rotation: 0 }, {
          scale: 42, rotation: -8, svgOrigin: '1019.7 505.7', ease: 'power3.in', duration: 0.6,
        }, 0)
        .fromTo(shade, { opacity: 1 }, { opacity: 0, duration: 0.3 }, 0.1)
        .to(k, { opacity: 0, duration: 0.05 }, 0.55)
        // KUDAKEN は上の枠の外へ抜け、右下の箱とボタンは消える
        // (せり上がりは yPercent、抜けるのは y で動かし、幕が上がった直後にスクロールしてもぶつからないようにする)
        .fromTo(riseTitle.chars, { y: 0 }, {
          y: (i, el) => -el.offsetHeight * 1.4, ease: 'power2.in', duration: 0.2, stagger: 0.015,
        }, 0)
        .fromTo(info, { autoAlpha: 1 }, { autoAlpha: 0, duration: 0.15 }, 0);
      // 通り抜けたら、作品のパネルが螺旋に並んだ 3D のトンネルを進む(WebGL)。
      // WebGL が使えないときは、画像を奥から飛ばす(DOM)
      const glWrap = hero.querySelector('.hero__gl');
      const useGL = canUseWebGL();
      const tail = useGL ? glWrap : shotsWrap; // かぶさってくるあいだに暗くする方
      if (useGL) {
        const glState = { progress: 0, alpha: 0 };
        fly.set(glWrap, { visibility: 'visible' }, 0.4)
          .fromTo(glState, { progress: 0 }, { progress: 1, ease: 'power1.inOut', duration: 0.58 }, 0.42)
          .fromTo(glState, { alpha: 0 }, { alpha: 1, duration: 0.06 }, 0.42);
        initHeroGL(glWrap, shots, glState, fly.scrollTrigger, () => flyEnd() * 0.38, () => flyEnd() + stage.offsetHeight);
      } else {
        fly.set(shotsWrap, { visibility: 'visible' }, 0.4);
        const spread = [[-0.3, -0.16], [0.3, 0.14]]; // 通り過ぎる方向(画面の幅・高さに対する割合)
        shots.slice(0, -1).forEach((shot, i) => {
          const [sx, sy] = spread[i % spread.length];
          const at = 0.42 + i * 0.12;
          fly.fromTo(shot, {
            x: () => innerWidth * sx * 0.15, y: () => innerHeight * sy * 0.15, scale: 0.15, autoAlpha: 0,
          }, {
            x: () => innerWidth * sx * 7, y: () => innerHeight * sy * 7, scale: 3.5, ease: 'power2.in', duration: 0.36,
          }, at)
            .to(shot, { autoAlpha: 1, duration: 0.06 }, at)
            // 画面の外へ抜ける間際に消して、端に切れ端が残らないようにする
            .to(shot, { autoAlpha: 0, duration: 0.05 }, at + 0.31);
        });
        const last = shots[shots.length - 1];
        fly.fromTo(last, { scale: 0.15, autoAlpha: 0 }, { scale: 1, ease: 'power3.out', duration: 0.4 }, 0.6)
          .to(last, { autoAlpha: 1, duration: 0.08 }, 0.6);
      }

      // 次のセクションがかぶさってくるあいだ、真ん中の画像(トンネルの最後の1枚)は少し上へずれて暗くなる
      gsap.timeline({
        defaults: { ease: 'none' },
        scrollTrigger: {
          trigger: document.body,
          start: flyEnd,
          end: () => flyEnd() + stage.offsetHeight,
          scrub: true,
          invalidateOnRefresh: true,
        },
      }).fromTo(tail, { y: 0, opacity: 1 }, { y: () => -stage.offsetHeight * 0.2, opacity: 0.3 });
    }

    // ---- 見出し: 画面に入ったら1文字ずつ ----
    // ScrollTrigger に直接つないだ from() は、位置を測り直す(refresh)ときに隠した状態が外れることがある
    // (WORKS の見出しが最初から出ていた)。そこで隠した状態は gsap.set で置き、入ったときに動きを作る
    document.querySelectorAll('.heading:not(.page-hero__title)').forEach(el => {
      const split = splitChars(el);
      gsap.set(split.chars, { yPercent: 125 });
      ScrollTrigger.create({
        trigger: el,
        start: 'top 85%',
        once: true,
        onEnter: () => gsap.to(split.chars, {
          yPercent: 0, duration: 1.1, ease: EASE, stagger: 0.05,
              }),
      });
    });

    // ---- トップ: WORKS の後ろの画像が、近づくにつれて大きくなる ----
    const visual = document.querySelector('.works__visual');
    if (visual) {
      gsap.fromTo(visual, { scale: 0.78 }, {
        scale: 1,
        ease: 'none',
        scrollTrigger: { trigger: '.works__stage', start: 'top bottom', end: 'center center', scrub: true },
      });
    }

    // ---- プロフィールの画像: 少し遅れて動く ----
    const photo = document.querySelector('.profile__photo img');
    if (photo) {
      gsap.fromTo(photo, { yPercent: 8 }, {
        yPercent: -8,
        ease: 'none',
        scrollTrigger: { trigger: '.profile__photo', start: 'top bottom', end: 'bottom top', scrub: true },
      });
    }

    // ---- 文や行: 画面に入ったものから順に下から出す ----
    // そのページにあるものだけ(無いものを渡すと、GSAP がコンソールに警告を出すため)
    const items = gsap.utils.toArray('.profile__text > *, .profile__head .btn, .links__list li, .contact__lead, .contact__mail, .page-hero__lead, .work-item__body > *');
    if (items.length) gsap.set(items, { autoAlpha: 0, y: 40 });
    if (items.length) ScrollTrigger.batch(items, {
      start: 'top 90%',
      once: true,
      // 出し終えたら GSAP の指定を外す(ボタンの押したときの縮みなど、CSS の動きを邪魔しないように)
      onEnter: batch => gsap.to(batch, { autoAlpha: 1, y: 0, duration: 1, ease: EASE, stagger: 0.08, overwrite: true, clearProps: 'all' }),
    });

    // ---- WORKS ページ ----
    const pageTitle = document.querySelector('.page-hero__title');
    if (pageTitle) {
      const count = document.querySelector('.page-hero__count');
      gsap.set(count, { autoAlpha: 0 });
      const riseTitle = prepareRise(pageTitle);
      onReady(() => {
        riseTitle({ duration: 1.4, stagger: 0.07 });
        gsap.to(count, { autoAlpha: 1, duration: 1, delay: 0.4 });
      });
    }
    // 作品の画像: 下から幕が開くように出て、中の画像は少し引く(見出しと同じく、隠した状態は先に置く)
    document.querySelectorAll('.work-item__img').forEach(fig => {
      const img = fig.querySelector('img');
      gsap.set(fig, { clipPath: 'inset(100% 0% 0% 0%)' });
      gsap.set(img, { scale: 1.3 });
      ScrollTrigger.create({
        trigger: fig,
        start: 'top 85%',
        once: true,
        onEnter: () => {
          gsap.to(fig, { clipPath: 'inset(0% 0% 0% 0%)', duration: 1.3, ease: 'expo.inOut', clearProps: 'clipPath' });
          gsap.to(img, { scale: 1, duration: 1.6, ease: EASE, delay: 0.2, clearProps: 'transform' });
        },
      });
    });

    // フォントが読み込まれたら位置を測り直す
    document.fonts?.ready.then(() => ScrollTrigger.refresh());
  });

  // 動きを減らす設定の人: 動き(移動)はなくし、ふわっと出るだけにする
  mm.add('(prefers-reduced-motion: reduce)', () => {
    const items = gsap.utils.toArray('.heading, .profile__text > *, .links__list li, .contact__lead, .contact__mail, .work-item');
    if (!items.length) return;
    gsap.set(items, { opacity: 0 });
    ScrollTrigger.batch(items, {
      start: 'top 90%',
      once: true,
      onEnter: batch => gsap.to(batch, { opacity: 1, duration: 0.4, ease: 'power1.out', clearProps: 'opacity' }),
    });
  });
}
