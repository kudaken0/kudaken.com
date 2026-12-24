// 3D のページの音。音のファイルは使わず、Web Audio でその場で作る。
// 最初は鳴らさない(ブラウザは、人が押すまで音を出させてくれないため)。SOUND を押すと鳴り出す。
// 入ってくる動きの音は、space-gl.js の INTRO の時刻に合わせて予約する。
import { INTRO } from './space-gl.js';

export function createAudio() {
  let ctx = null;
  let master = null;   // 全体の音量(オン・オフでなめらかに上げ下げ)
  let dry = null;      // そのままの音
  let wet = null;      // 響き(リバーブ)に送る音
  let noise = null;    // 雑音の素(使い回す)
  let pad = null;      // ずっと鳴っている空間の音
  let on = false;
  const scheduled = new Set(); // 入ってくる動きのために予約した音(飛ばしたら止める)

  function ensure() {
    if (ctx) return ctx;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = 0;
    // 大きな音が割れないように、最後に軽く圧縮する
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 4;
    master.connect(comp).connect(ctx.destination);
    dry = ctx.createGain();
    dry.connect(master);
    // 響き: 指数的に消えていく雑音を、たたみ込みの素にする(宇宙の広さ)
    const len = Math.floor(ctx.sampleRate * 3.2);
    const ir = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = ir.getChannelData(c);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3.2);
    }
    const verb = ctx.createConvolver();
    verb.buffer = ir;
    wet = ctx.createGain();
    wet.gain.value = 0.55;
    wet.connect(verb).connect(master);
    noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const nd = noise.getChannelData(0);
    for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
    return ctx;
  }

  // 音の出口: dry と wet の両方へ(wetAmount で響きの量を決める)
  function out(node, wetAmount = 0.4) {
    node.connect(dry);
    const send = ctx.createGain();
    send.gain.value = wetAmount;
    node.connect(send).connect(wet);
  }
  function track(src, intro) {
    if (intro) {
      scheduled.add(src);
      src.addEventListener('ended', () => scheduled.delete(src));
    }
    return src;
  }
  function noiseSrc(intro) {
    const s = ctx.createBufferSource();
    s.buffer = noise;
    s.loop = true;
    return track(s, intro);
  }
  function osc(type, freq, intro) {
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.value = freq;
    return track(o, intro);
  }

  // ---- 音の部品 ----
  // ワープ: 雑音の帯が上がっていき、低いうなりも上がる。end で一気に消える
  function warp(t0, dur, intro, rising = false) {
    const n = noiseSrc(intro);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 1.4;
    bp.frequency.setValueAtTime(rising ? 400 : 220, t0);
    bp.frequency.exponentialRampToValueAtTime(rising ? 6000 : 3200, t0 + dur * 0.85);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(0.5, t0 + Math.min(0.5, dur * 0.4));
    g.gain.setValueAtTime(0.5, t0 + dur * 0.8);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    n.connect(bp).connect(g);
    out(g, 0.3);
    n.start(t0);
    n.stop(t0 + dur + 0.05);
    // 低いうなり(少しずらした2本で、うねらせる)
    for (const det of [0, 7]) {
      const o = osc('sawtooth', 38, intro);
      o.detune.value = det;
      o.frequency.setValueAtTime(rising ? 50 : 36, t0);
      o.frequency.exponentialRampToValueAtTime(rising ? 180 : 95, t0 + dur);
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(200, t0);
      lp.frequency.exponentialRampToValueAtTime(1400, t0 + dur);
      const og = ctx.createGain();
      og.gain.setValueAtTime(0.0001, t0);
      og.gain.exponentialRampToValueAtTime(0.16, t0 + dur * 0.5);
      og.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      o.connect(lp).connect(og);
      out(og, 0.2);
      o.start(t0);
      o.stop(t0 + dur + 0.05);
    }
  }
  // 着いたときの衝撃(低く沈む音と、ざっという雑音)
  function impact(t0, intro, size = 1) {
    const o = osc('sine', 120, intro);
    o.frequency.setValueAtTime(130, t0);
    o.frequency.exponentialRampToValueAtTime(32, t0 + 0.9);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.9 * size, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + 1.4);
    o.connect(g);
    out(g, 0.5);
    o.start(t0);
    o.stop(t0 + 1.5);
    const n = noiseSrc(intro);
    const hp = ctx.createBiquadFilter();
    hp.type = 'lowpass';
    hp.frequency.setValueAtTime(5000, t0);
    hp.frequency.exponentialRampToValueAtTime(300, t0 + 0.8);
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.35 * size, t0);
    ng.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.9);
    n.connect(hp).connect(ng);
    out(ng, 0.7);
    n.start(t0);
    n.stop(t0 + 1);
  }
  // K のパーツが着いた音(重い金属がはまる音)
  function clang(t0, pitch, intro) {
    const o = osc('sine', 80, intro);
    o.frequency.setValueAtTime(95, t0);
    o.frequency.exponentialRampToValueAtTime(48, t0 + 0.25);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.6, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.5);
    o.connect(g);
    out(g, 0.3);
    o.start(t0);
    o.stop(t0 + 0.6);
    // 金属の響き(倍音のずれた三角波)
    for (const [ratio, amp] of [[1, 0.12], [2.76, 0.06], [5.4, 0.03]]) {
      const m = osc('triangle', pitch * ratio, intro);
      const mg = ctx.createGain();
      mg.gain.setValueAtTime(amp, t0);
      mg.gain.exponentialRampToValueAtTime(0.0001, t0 + 1.2);
      m.connect(mg);
      out(mg, 0.6);
      m.start(t0);
      m.stop(t0 + 1.3);
    }
  }
  // 組み上がったときのきらめき(鐘のような和音を少しずつずらして鳴らす)
  function shimmer(t0, intro) {
    const notes = [659.3, 830.6, 987.8, 1244.5, 1318.5, 1975.5];
    notes.forEach((f, i) => {
      const t = t0 + i * 0.07;
      const carrier = osc('sine', f, intro);
      const mod = osc('sine', f * 3.5, intro);
      const modGain = ctx.createGain();
      modGain.gain.setValueAtTime(f * 0.6, t);
      modGain.gain.exponentialRampToValueAtTime(1, t + 1.5);
      mod.connect(modGain).connect(carrier.frequency);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.09, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 2.8);
      carrier.connect(g);
      out(g, 0.8);
      carrier.start(t); mod.start(t);
      carrier.stop(t + 2.9); mod.stop(t + 2.9);
    });
  }
  // 小さな音(カーソルを合わせたとき)
  function tick() {
    if (!on || !ctx) return;
    const t = ctx.currentTime;
    const o = osc('sine', 1900);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.05, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.08);
    o.connect(g);
    out(g, 0.5);
    o.start(t);
    o.stop(t + 0.1);
  }
  // 押したとき(ふわっと開く音)
  function whoosh() {
    if (!on || !ctx) return;
    const t = ctx.currentTime;
    const n = noiseSrc();
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 2;
    bp.frequency.setValueAtTime(500, t);
    bp.frequency.exponentialRampToValueAtTime(2600, t + 0.3);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.25, t + 0.08);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.4);
    n.connect(bp).connect(g);
    out(g, 0.6);
    n.start(t);
    n.stop(t + 0.45);
  }

  // ずっと鳴っている空間の音(低い和音を、ゆっくり明るさが変わるフィルターに通す)
  function startPad() {
    if (pad) return;
    const t = ctx.currentTime;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.06, t + 4);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 520;
    lp.Q.value = 3;
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.06;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 320;
    lfo.connect(lfoGain).connect(lp.frequency);
    lfo.start(t);
    const oscs = [55, 82.4, 110.2, 164.8, 246.9].flatMap(f => [-6, 6].map(det => {
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = f;
      o.detune.value = det;
      o.connect(lp);
      o.start(t);
      return o;
    }));
    lp.connect(g);
    out(g, 0.7);
    pad = { g, oscs, lfo };
  }
  function stopPad() {
    if (!pad) return;
    const t = ctx.currentTime;
    const p = pad;
    pad = null;
    p.g.gain.cancelScheduledValues(t);
    p.g.gain.setTargetAtTime(0.0001, t, 0.4);
    setTimeout(() => { p.oscs.forEach(o => o.stop()); p.lfo.stop(); }, 2000);
  }

  return {
    get on() { return on; },
    // オン・オフ。オンにするのは、押されたとき(ブラウザが音を許してくれるとき)に呼ぶ
    setOn(v, introTime = null) {
      on = v;
      if (!ensure()) return;
      if (v) {
        ctx.resume();
        master.gain.cancelScheduledValues(ctx.currentTime);
        master.gain.setTargetAtTime(0.85, ctx.currentTime, 0.15);
        startPad();
        if (introTime !== null) this.playIntro(introTime);
      } else {
        master.gain.cancelScheduledValues(ctx.currentTime);
        master.gain.setTargetAtTime(0, ctx.currentTime, 0.15);
        this.stopIntro();
        stopPad();
      }
    },
    // 入ってくる動きの音を、いまの経過時間 from(秒)から予約する
    playIntro(from = 0) {
      if (!on || !ctx) return;
      this.stopIntro();
      const now = ctx.currentTime + 0.02;
      const at = sec => now + (sec - from);
      if (from < INTRO.warpEnd - 0.2) warp(now, INTRO.warpEnd - from, true);
      if (from < INTRO.warpEnd) impact(at(INTRO.warpEnd), true);
      [[INTRO.bar, 210], [INTRO.arm, 280], [INTRO.band, 350]].forEach(([sec, pitch]) => {
        if (from < sec) clang(at(sec), pitch, true);
      });
      if (from < INTRO.ring) { impact(at(INTRO.ring), true, 0.6); shimmer(at(INTRO.ring), true); }
    },
    // 飛ばしたときは、まだ鳴っていない入りの音を止める
    stopIntro() {
      for (const s of scheduled) { try { s.stop(); } catch (e) {} }
      scheduled.clear();
    },
    // 出ていくときのワープ(上がっていく音と、最後の衝撃)
    warpOut(dur) {
      if (!on || !ctx) return;
      const t = ctx.currentTime + 0.02;
      warp(t, dur, false, true);
      impact(t + dur - 0.1, false, 0.8);
      stopPad();
    },
    tick,
    whoosh,
  };
}
