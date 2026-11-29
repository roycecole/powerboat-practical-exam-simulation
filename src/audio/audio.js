// Web Audio 即時合成（規格書 13.3、6.4）：引擎聲、風聲、水聲、喇叭、換檔、碰撞、滿舵。
// 瀏覽器規定要使用者互動後才能出聲，所以由「開啟聲音」按鈕或第一次觸碰啟動。

import { KN } from '../util/math.js';

export function createAudio() {
  let ctx = null, master = null, nodes = null;
  const state = { enabled: false, volume: 0.7, engine: true, ambience: true, sfx: true };

  function noiseBuffer(c, seconds = 2) {
    const b = c.createBuffer(1, c.sampleRate * seconds, c.sampleRate), d = b.getChannelData(0);
    let last = 0;
    for (let i = 0; i < d.length; i++) { const w = Math.random() * 2 - 1; last = last * 0.97 + w * 0.03; d[i] = w * 0.6 + last * 4; }
    return b;
  }
  const loopNoise = (c, buf) => { const s = c.createBufferSource(); s.buffer = buf; s.loop = true; s.start(); return s; };

  function start() {
    if (ctx) { ctx.resume(); state.enabled = true; return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ctx = new AC();
    master = ctx.createGain(); master.gain.value = state.volume; master.connect(ctx.destination);
    const nb = noiseBuffer(ctx);

    // 引擎：兩個振盪器（點火頻率與倍頻）+ 低通，再加一點雜訊
    const eGain = ctx.createGain(); eGain.gain.value = 0;
    const eFilter = ctx.createBiquadFilter(); eFilter.type = 'lowpass'; eFilter.frequency.value = 400; eFilter.Q.value = 2;
    const o1 = ctx.createOscillator(); o1.type = 'sawtooth';
    const o2 = ctx.createOscillator(); o2.type = 'square';
    const o2g = ctx.createGain(); o2g.gain.value = 0.35;
    o1.connect(eFilter); o2.connect(o2g).connect(eFilter);
    const eNoise = loopNoise(ctx, nb), eNoiseF = ctx.createBiquadFilter(); eNoiseF.type = 'bandpass'; eNoiseF.frequency.value = 300;
    const eNoiseG = ctx.createGain(); eNoiseG.gain.value = 0.15;
    eNoise.connect(eNoiseF).connect(eNoiseG).connect(eFilter);
    eFilter.connect(eGain).connect(master);
    o1.start(); o2.start();

    // 風聲：雜訊帶通，音量隨相對風速
    const wSrc = loopNoise(ctx, nb), wF = ctx.createBiquadFilter(); wF.type = 'bandpass'; wF.frequency.value = 700; wF.Q.value = 0.6;
    const wG = ctx.createGain(); wG.gain.value = 0;
    wSrc.connect(wF).connect(wG).connect(master);
    // 水聲：低通雜訊，音量隨船速
    const hSrc = loopNoise(ctx, nb), hF = ctx.createBiquadFilter(); hF.type = 'lowpass'; hF.frequency.value = 500;
    const hG = ctx.createGain(); hG.gain.value = 0;
    hSrc.connect(hF).connect(hG).connect(master);

    nodes = { eGain, eFilter, o1, o2, eNoiseF, wF, wG, hF, hG, nb };
    state.enabled = true;
  }

  function stop() { if (ctx) ctx.suspend(); state.enabled = false; }

  /** 每幀呼叫：依轉速、負載、風、船速更新連續聲音 */
  function update(world) {
    if (!ctx || !state.enabled) return;
    const now = ctx.currentTime, e = world.engine, boat = world.boat, s = world.vessel;
    master.gain.setTargetAtTime(state.volume, now, 0.05);
    const cyl = boat.hp >= 200 ? 6 : 4;
    const fire = (e.rpm / 60) * (cyl / 2);
    const load = e.gear === 'N' ? 0.25 : Math.min(1, 0.4 + Math.abs(world.last.thrust) / boat.hydro.tMax);
    const rpmK = (e.rpm - boat.idleRpm) / (boat.maxRpm - boat.idleRpm);
    nodes.o1.frequency.setTargetAtTime(fire, now, 0.05);
    nodes.o2.frequency.setTargetAtTime(fire * 2.01, now, 0.05);
    nodes.eFilter.frequency.setTargetAtTime(220 + rpmK * 1400 + load * 300, now, 0.08);
    nodes.eNoiseF.frequency.setTargetAtTime(200 + rpmK * 1200, now, 0.08);
    nodes.eGain.gain.setTargetAtTime(state.engine ? (0.05 + 0.1 * rpmK + 0.05 * load) : 0, now, 0.08);
    const w = world.last.wind, c = world.last.current;
    const f = [Math.sin(s.h * Math.PI / 180), Math.cos(s.h * Math.PI / 180)];
    const vg = [s.u * f[0] + c[0], s.u * f[1] + c[1]];
    const app = Math.hypot(w[0] - vg[0], w[1] - vg[1]);
    nodes.wG.gain.setTargetAtTime(state.ambience ? Math.min(0.25, (app * app) / 900) : 0, now, 0.2);
    nodes.wF.frequency.setTargetAtTime(500 + app * 40, now, 0.3);
    const kn = Math.abs(s.u) / KN;
    nodes.hG.gain.setTargetAtTime(state.ambience ? Math.min(0.22, 0.01 + kn * 0.008) : 0, now, 0.2);
    nodes.hF.frequency.setTargetAtTime(300 + kn * 60, now, 0.3);
  }

  // 單次音效
  function burst({ freq = 200, type = 'bandpass', q = 1, dur = 0.15, gain = 0.4, noise = true, tone = 0, toneType = 'sine', toneDrop = 0 }) {
    if (!ctx || !state.enabled || !state.sfx) return;
    const now = ctx.currentTime, out = ctx.createGain();
    out.gain.setValueAtTime(gain, now); out.gain.exponentialRampToValueAtTime(0.001, now + dur);
    out.connect(master);
    if (noise) {
      const s = ctx.createBufferSource(); s.buffer = nodes.nb;
      const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
      s.connect(f).connect(out); s.start(now); s.stop(now + dur + 0.05);
    }
    if (tone) {
      const o = ctx.createOscillator(); o.type = toneType; o.frequency.setValueAtTime(tone, now);
      if (toneDrop) o.frequency.exponentialRampToValueAtTime(Math.max(20, tone * toneDrop), now + dur);
      o.connect(out); o.start(now); o.stop(now + dur + 0.05);
    }
  }

  function horn(seconds = 1) {
    if (!ctx || !state.enabled || !state.sfx) return;
    const now = ctx.currentTime, g = ctx.createGain();
    g.gain.setValueAtTime(0, now); g.gain.linearRampToValueAtTime(0.22, now + 0.03);
    g.gain.setValueAtTime(0.22, now + seconds - 0.05); g.gain.linearRampToValueAtTime(0, now + seconds);
    const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 1800;
    g.connect(f).connect(master);
    for (const hz of [220, 277]) { const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = hz; o.connect(g); o.start(now); o.stop(now + seconds); }
  }

  function handle(ev) {
    switch (ev.type) {
      case 'gear': burst(ev.gear === 'N' ? { freq: 900, dur: 0.06, gain: 0.15 } : { freq: 600, dur: 0.1, gain: 0.35, tone: 90, toneDrop: 0.6 }); break;
      case 'harshShift': burst({ freq: 1400, q: 3, dur: 0.35, gain: 0.6 * (0.6 + ev.severity * 0.4), tone: 1250, toneType: 'square', toneDrop: 0.5 }); burst({ freq: 300, dur: 0.25, gain: 0.5, tone: 70, toneDrop: 0.5 }); break;
      case 'fullLock': burst({ noise: false, tone: 110, toneDrop: 0.7, dur: 0.18, gain: 0.3 }); break;
      case 'collision':
        if (ev.target === 'dock') { burst({ freq: 180, dur: 0.4, gain: Math.min(0.9, 0.3 + ev.speed * 0.5), tone: 60, toneDrop: 0.5 }); burst({ freq: 2500, type: 'highpass', dur: 0.5, gain: 0.15 + ev.speed * 0.1 }); }
        else burst({ noise: false, tone: 160, toneDrop: 0.5, dur: 0.22, gain: Math.min(0.7, 0.25 + ev.speed * 0.4) });
        break;
      case 'horn': horn(0.9); break;
      default: break;
    }
  }

  return { state, start, stop, update, handle, get ready() { return !!ctx; } };
}
