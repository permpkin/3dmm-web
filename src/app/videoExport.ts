// Offline video export — steps the movie deterministically at the 6fps clock,
// encodes frames with WebCodecs, renders audio into an OfflineAudioContext by
// replaying the sound queue's channel semantics against a virtual timeline,
// and muxes everything into a .webm in memory. No realtime capture: a 60s
// movie is ~360 frames however fast the machine renders them.
import { Muxer, ArrayBufferTarget } from 'webm-muxer';
import { FPS, WIT } from '../engine/player.ts';
import { STY } from '../format/content.ts';
import { telemetry } from './telemetry.ts';

const FRAME_US = Math.round(1e6 / FPS);
const AUDIO_RATE = 48000;
const UNTIL_CLICK_HOLD = 2 * FPS; // frames an UntilClick pause holds in a video (no user to click)
const MAX_TAIL_S = 4;             // cap on the audio play-out tail after the last frame

/** What this browser can export — probed once. */
export const exportSupport = async () => {
  const out = { video: false, audio: false };
  if (typeof VideoEncoder === 'undefined') return out;
  for (const codec of ['vp09.00.10.08', 'vp8']) {
    try {
      if ((await VideoEncoder.isConfigSupported({ codec, width: 640, height: 480, bitrate: 1_500_000, framerate: FPS })).supported) { out.video = codec as any; break; }
    } catch { /* try next */ }
  }
  if (typeof AudioEncoder !== 'undefined') {
    try { out.audio = (await AudioEncoder.isConfigSupported({ codec: 'opus', sampleRate: AUDIO_RATE, numberOfChannels: 2, bitrate: 128000 })).supported; } catch { /* no opus */ }
  }
  return out;
};

/** Static simulation of SoundQueue's per-channel queue/preempt/loop semantics
 *  over a virtual timeline. playAt() mirrors play(); stopLoopsAt() mirrors
 *  stopLoops(). Emits absolute-time source placements for the offline mix. */
export class AudioTimeline {
  channels = new Map(); // key -> {cur, queue}
  placements = [];        // {buf, vlm, loop, start, end}
  /** One sound event at virtual time t — same tag loop as SoundQueue.play. */
  async playAt(ev, t, resolve) {
    const d = ev.data;
    const tags = d.tags ? d.tags : [{ tag: d.tag }];
    let i = 0;
    for (const tt of tags) {
      const tag = tt.tag || tt;
      const got = await resolve(tag); // {buf, isMidi, vlm0} or null
      if (!got?.buf) { i++; continue; }
      const vlm = Math.max(0, Math.min(1, (d.vlm || 1) * (got.vlm0 ?? 1)));
      const key = `${ev.scope === 'actor' ? `a${ev.arid}` : 's'}:${d.sty ?? 0}`;
      if (d.mm) { const ch = this.channels.get(key); if (ch?.cur && ch.cur.cno === tag.cno && ch.cur.end > t) { i++; continue; } }
      this._enqueue(key, { buf: got.buf, vlm, loop: !!(d.fLoop || got.isMidi), cno: tag.cno }, i > 0 || d.fQueue, t);
      i++;
    }
  }
  /** Channel fetch-or-make. */
  _ch(key) { let ch = this.channels.get(key); if (!ch) this.channels.set(key, (ch = { cur: null, queue: [] })); return ch; }
  /** Advance a channel's chain up to time t — finished one-shots hand off to
   *  the next queued item at the moment they end. */
  _advance(ch, t) {
    while (ch.cur && !ch.cur.loop && ch.cur.end <= t) {
      this.placements.push(ch.cur);
      const next = ch.queue.shift();
      ch.cur = next ? { ...next, start: ch.cur.end, end: ch.cur.end + next.buf.duration } : null;
      if (!next) break;
    }
    // a loop at the head never advances on its own — only preempts/stops end it
  }
  /** Mirror of SoundQueue._enqueue over the timeline. */
  _enqueue(key, item, queued, t) {
    const ch = this._ch(key);
    this._advance(ch, t);
    if (ch.cur && queued) { ch.queue.push(item); return; }
    if (ch.cur) { // preempt — the live source stops now
      ch.cur.end = Math.min(ch.cur.end, t);
      this.placements.push(ch.cur); ch.cur = null;
      ch.queue.length = 0;
    }
    ch.cur = { ...item, start: t, end: item.loop ? Infinity : t + item.buf.duration };
  }
  /** Mirror of SoundQueue.stopLoops — loops die now, one-shots play out; a
   *  killed loop hands its slot to the next non-loop queued item. */
  stopLoopsAt(t) {
    for (const ch of this.channels.values()) {
      this._advance(ch, t);
      ch.queue = ch.queue.filter((q) => !q.loop);
      if (ch.cur?.loop) {
        ch.cur.end = t;
        this.placements.push(ch.cur); ch.cur = null;
        const next = ch.queue.shift();
        if (next) ch.cur = { ...next, start: t, end: t + next.buf.duration };
      }
    }
  }
  /** True while any channel has non-looping output beyond t — backs UntilSnd
   *  holds; loops carry end=Infinity and can never gate a wait-for-sound. */
  playingAt(t) {
    for (const ch of this.channels.values()) {
      this._advance(ch, t);
      if (ch.cur && !ch.cur.loop && ch.cur.end > t) return true;
      if (ch.queue.some((q) => !q.loop)) return true;
    }
    return false;
  }
  /** End of movie — loops cut at t, one-shots play out; returns the audio end
   *  time (including the play-out tail). */
  finish(t) {
    let end = t;
    for (const ch of this.channels.values()) {
      this._advance(ch, t);
      if (ch.cur) {
        if (ch.cur.loop) ch.cur.end = t;
        this.placements.push(ch.cur);
        end = Math.max(end, ch.cur.end);
        ch.cur = null;
      }
      for (const q of ch.queue) { q.start = end = end; } // unreachable in practice — queue drains through cur
      ch.queue.length = 0;
    }
    return Math.min(end, t + MAX_TAIL_S);
  }
}

/** Scan the movie's timeline: step the player with the collector wired in,
 *  counting virtual seconds per step. Mutates the player — the caller
 *  restores position after. Returns {seconds, timeline, frames}. */
const scanTimeline = async (player, timeline, resolveSnd, signal) => {
  let frames = 0;
  let clickHold = 0;
  const vt = () => frames / FPS;
  const realNow = performance.now.bind(performance);
  (performance as any).now = () => frames * (1000 / FPS); // virtualize the scroll clock during steps
  const oldSound = player.onSound, oldStop = player.onSoundStop, oldPlaying = player.isSoundPlaying;
  player.onSoundStop = () => timeline.stopLoopsAt(vt());
  player.isSoundPlaying = () => timeline.playingAt(vt());
  const pending: Promise<any>[] = [];
  let chain: Promise<any> = Promise.resolve(); // serialize playAt — channel state must evolve in virtual-time order even when decodes finish out of order
  player.onSound = (ev) => { const t = vt(); chain = chain.then(() => timeline.playAt(ev, t, resolveSnd)); pending.push(chain); };
  try {
    while (player.scene) {
      if (signal?.aborted) throw new DOMException('aborted', 'AbortError');
      // UntilClick can't wait for a user in a video — hold briefly, then move on
      if (player.wit?.wit === WIT.UntilClick) { if (++clickHold >= UNTIL_CLICK_HOLD) { player.clk = true; clickHold = 0; } }
      if (!player.step()) break;
      frames++;
      if (frames > FPS * 60 * 30) break; // 30-minute hard cap — pathological movies can't spin forever
      if (frames % 30 === 0) await new Promise((r) => setTimeout(r)); // keep the tab responsive
    }
    await Promise.all(pending);
  } finally {
    (performance as any).now = realNow;
    player.onSound = oldSound; player.onSoundStop = oldStop; player.isSoundPlaying = oldPlaying;
  }
  return { frames, seconds: frames / FPS, audioEnd: timeline.finish(frames / FPS) };
};

/** Render the offline audio mix for the scanned timeline. */
const renderAudio = async (timeline, seconds) => {
  if (!timeline.placements.length) return null;
  const n = Math.ceil(seconds * AUDIO_RATE);
  if (n <= 0) return null;
  const oc = new OfflineAudioContext(2, n, AUDIO_RATE);
  for (const p of timeline.placements) {
    if (p.end - p.start <= 0.005) continue;
    const src = oc.createBufferSource();
    src.buffer = p.buf; src.loop = !!p.loop;
    const g = oc.createGain(); g.gain.value = p.vlm;
    src.connect(g).connect(oc.destination);
    src.start(p.start);
    src.stop(Math.min(p.end, seconds));
  }
  return oc.startRendering();
};

/** Encode an AudioBuffer to opus chunks into the muxer. */
const encodeAudio = async (audioBuf, muxer) => {
  let encErr = null;
  const encoder = new AudioEncoder({
    output: (chunk, meta) => muxer.addAudioChunk(chunk, meta),
    error: (e) => { encErr = e; },
  });
  encoder.configure({ codec: 'opus', sampleRate: AUDIO_RATE, numberOfChannels: 2, bitrate: 128000 });
  const CHUNK = 960; // 20ms opus frames at 48k
  const L = audioBuf.getChannelData(0), R = audioBuf.numberOfChannels > 1 ? audioBuf.getChannelData(1) : L;
  for (let off = 0; off < audioBuf.length; off += CHUNK) {
    const len = Math.min(CHUNK, audioBuf.length - off);
    const data = new Float32Array(len * 2);
    data.set(L.subarray(off, off + len), 0);
    data.set(R.subarray(off, off + len), len);
    const ad = new AudioData({
      format: 'f32-planar', sampleRate: AUDIO_RATE, numberOfFrames: len, numberOfChannels: 2,
      timestamp: Math.round((off / AUDIO_RATE) * 1e6), data,
    });
    encoder.encode(ad);
    ad.close();
  }
  await encoder.flush();
  encoder.close();
  if (encErr) throw encErr;
};

/** The export driver. `hooks`: {onProgress(0..1), signal}. Resolves to a Blob
 *  — caller handles the save picker/download. Restores the player's position
 *  and the live sound wiring when done. */
export const exportMovie = async ({ player, sceneRenderer, soundQueue, contentLibrary, codec, withAudio, hooks = {} }: any) => {
  const { onProgress = () => {}, signal } = hooks;
  // position snapshot — export rewinds/scans the whole movie, then puts it back
  const savedScene = player.sceneIndex, savedFrame = player.frame;
  const restore = () => {
    try {
      if (savedScene >= 0) { player.loadScene(savedScene); player.gotoFrame(savedFrame); }
      player.transition = null;
      sceneRenderer.render(player);
    } catch (e) { console.warn('[export] restore:', e); }
  };
  const resolveSnd = async (tag) => {
    if (tag.sid === 'usr') {
      const u = await soundQueue.userSnd?.(tag.cno);
      return u?.buf ? { buf: u.buf, isMidi: !!u.midi, vlm0: 1 } : null;
    }
    const msnd = contentLibrary.msnd(tag);
    if (!msnd || msnd.invalid) return null;
    const buf = await soundQueue._buffer(msnd); // shares the live decode cache — AudioBuffers are cross-context
    return buf ? { buf, isMidi: msnd.sty === STY.Midi, vlm0: msnd.vlm || 1 } : null;
  };
  const support = { audio: withAudio };
  try {
    // --- pass 1: scan the timeline (no rendering — just frame math + sound events)
    player.loadScene(0);
    const timeline = new AudioTimeline();
    onProgress(0.02);
    const scan = await scanTimeline(player, timeline, support.audio ? resolveSnd : async () => null, signal);
    if (!scan.frames) { // expected failure (empty movie) — toast only, never reported
      const e: any = new Error('nothing to export — the movie has no frames');
      e.userFacing = true; throw e;
    }
    const seconds = Math.max(scan.seconds, scan.audioEnd);
    // --- pass 2: re-scan, rendering + encoding video frames
    player.loadScene(0);
    const canvas = sceneRenderer.gl.domElement;
    const width = canvas.width, height = canvas.height;
    const muxer = new Muxer({
      target: new ArrayBufferTarget(),
      video: { codec: codec.startsWith('vp09') ? 'V_VP9' : 'V_VP8', width, height },
      ...(support.audio ? { audio: { codec: 'A_OPUS', numberOfChannels: 2, sampleRate: AUDIO_RATE } } : {})
    });
    let encErr = null;
    const encoder = new VideoEncoder({
      output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
      error: (e) => { encErr = e; },
    });
    encoder.configure({ codec, width, height, bitrate: 1_500_000, framerate: FPS });
    const totalFrames = Math.ceil(seconds * FPS);
    // pass-2 sound wiring must reproduce the scan's UntilSnd holds exactly —
    // answer from the already-computed placements instead of the live queue
    const placements = timeline.placements;
    const virtPlaying = () => { const t = framesDone / FPS; return placements.some((pl) => !pl.loop && pl.start <= t && pl.end > t); };
    const oldSound2 = player.onSound, oldStop2 = player.onSoundStop, oldPlaying2 = player.isSoundPlaying;
    player.onSound = null; player.onSoundStop = null; player.isSoundPlaying = virtPlaying;
    const realNow = performance.now.bind(performance);
    (performance as any).now = () => framesDone * (1000 / FPS);
    const oldHideChrome = sceneRenderer.hideEditorChrome;
    sceneRenderer.hideEditorChrome = true; // the playback loop re-stamps selection/textbox chrome every repaint — suppress it in the renderer itself
    let framesDone = 0, clickHold2 = 0;
    try {
      let alive = true;
      while (framesDone < totalFrames) {
        if (signal?.aborted) throw new DOMException('aborted', 'AbortError');
        if (alive) {
          if (player.wit?.wit === WIT.UntilClick) { if (++clickHold2 >= UNTIL_CLICK_HOLD) { player.clk = true; clickHold2 = 0; } } // same short hold as the scan
          alive = player.step();
        }
        sceneRenderer.render(player);
        const vf = new VideoFrame(canvas, { timestamp: framesDone * FRAME_US, duration: FRAME_US });
        encoder.encode(vf, { keyFrame: framesDone % (FPS * 10) === 0 });
        vf.close();
        framesDone++;
        if (framesDone % 12 === 0) { onProgress(0.05 + 0.75 * (framesDone / totalFrames)); await new Promise((r) => setTimeout(r)); }
      }
      await encoder.flush();
      if (encErr) throw encErr;
    } finally {
      (performance as any).now = realNow;
      sceneRenderer.hideEditorChrome = oldHideChrome;
      player.onSound = oldSound2; player.onSoundStop = oldStop2; player.isSoundPlaying = oldPlaying2;
      encoder.close();
    }
    // --- audio: offline mix + opus encode
    if (support.audio) {
      onProgress(0.85);
      const audioBuf = await renderAudio(timeline, seconds);
      if (audioBuf) await encodeAudio(audioBuf, muxer);
    }
    onProgress(0.95);
    muxer.finalize();
    const blob = new Blob([muxer.target.buffer], { type: 'video/webm' });
    onProgress(1);
    telemetry.track('video_export', { seconds: Math.round(seconds), bytes: blob.size, audio: !!support.audio });
    return blob;
  } finally {
    restore();
  }
};
