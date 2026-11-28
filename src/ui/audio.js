/*
 * audio.js - WebAudio-synthesized SFX + generative background music.
 *
 * No external audio files. Every sound is synthesized with oscillators and
 * gain envelopes. The AudioContext is created LAZILY on the first user gesture
 * (browsers block autoplay otherwise). When WebAudio is unavailable (Node, old
 * browsers, tests) every method is a safe no-op so nothing crashes.
 *
 * SFX: tap, goal, whistle, card, purchase, error.
 * Music: a slow generative chord/arpeggio loop scheduled ahead of the clock.
 *
 * UMD-ish wrapper: window.GT.audio in the browser, require()-able in Node.
 * No browser globals are touched at module load time.
 */
(function (root, factory) {
  'use strict';
  var mod = factory();
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = mod;
  } else {
    root.GT = root.GT || {};
    root.GT.audio = mod;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function getAudioContextCtor() {
    if (typeof window === 'undefined') { return null; }
    return window.AudioContext || window.webkitAudioContext || null;
  }

  var ctx = null;
  var master = null;
  var musicGain = null;
  var sfxGain = null;
  var musicTimer = null;
  var musicOn = true;
  var sfxOn = true;
  var started = false;

  function available() { return getAudioContextCtor() !== null; }

  // Lazily create the AudioContext. Must be called from a user-gesture handler.
  function ensure() {
    if (ctx) { return ctx; }
    var Ctor = getAudioContextCtor();
    if (!Ctor) { return null; }
    try {
      ctx = new Ctor();
      master = ctx.createGain();
      master.gain.value = 0.9;
      master.connect(ctx.destination);
      sfxGain = ctx.createGain();
      sfxGain.gain.value = 0.6;
      sfxGain.connect(master);
      musicGain = ctx.createGain();
      musicGain.gain.value = 0.18;
      musicGain.connect(master);
    } catch (e) {
      ctx = null;
    }
    return ctx;
  }

  // Resume + mark started on the first gesture.
  function unlock() {
    var c = ensure();
    if (!c) { return; }
    try { if (c.state === 'suspended') { c.resume(); } } catch (e) {}
    started = true;
  }

  // ---- Low-level tone helper ----
  function tone(freq, startOffset, dur, type, peak, bus) {
    if (!ctx) { return; }
    try {
      var t0 = ctx.currentTime + (startOffset || 0);
      var osc = ctx.createOscillator();
      var g = ctx.createGain();
      osc.type = type || 'sine';
      osc.frequency.setValueAtTime(freq, t0);
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak || 0.3), t0 + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + (dur || 0.2));
      osc.connect(g);
      g.connect(bus || sfxGain || master);
      osc.start(t0);
      osc.stop(t0 + (dur || 0.2) + 0.02);
    } catch (e) { /* ignore */ }
  }

  function noiseBurst(startOffset, dur, peak, bus) {
    if (!ctx) { return; }
    try {
      var t0 = ctx.currentTime + (startOffset || 0);
      var len = Math.floor(ctx.sampleRate * (dur || 0.2));
      var buf = ctx.createBuffer(1, len, ctx.sampleRate);
      var data = buf.getChannelData(0);
      // deterministic-ish pseudo noise (does not affect game determinism).
      var s = 1234567;
      for (var i = 0; i < len; i++) {
        s = (s * 16807) % 2147483647;
        data[i] = ((s / 2147483647) * 2 - 1) * (1 - i / len);
      }
      var src = ctx.createBufferSource();
      src.buffer = buf;
      var g = ctx.createGain();
      g.gain.value = peak || 0.3;
      var filt = ctx.createBiquadFilter();
      filt.type = 'highpass';
      filt.frequency.value = 1200;
      src.connect(filt);
      filt.connect(g);
      g.connect(bus || sfxGain || master);
      src.start(t0);
      src.stop(t0 + (dur || 0.2));
    } catch (e) {}
  }

  // ---- Named SFX ----
  function play(name) {
    if (!sfxOn) { return; }
    ensure();
    if (!ctx) { return; }
    switch (name) {
      case 'tap':
        tone(520, 0, 0.08, 'triangle', 0.22);
        break;
      case 'goal':
        tone(523, 0, 0.14, 'sawtooth', 0.3);
        tone(659, 0.1, 0.14, 'sawtooth', 0.3);
        tone(784, 0.2, 0.18, 'sawtooth', 0.32);
        tone(1047, 0.32, 0.35, 'sawtooth', 0.34);
        noiseBurst(0.0, 0.25, 0.12);
        break;
      case 'whistle':
        tone(2100, 0, 0.18, 'sine', 0.25);
        tone(2100, 0.22, 0.12, 'sine', 0.22);
        break;
      case 'card':
        tone(300, 0, 0.12, 'square', 0.2);
        tone(220, 0.1, 0.16, 'square', 0.18);
        break;
      case 'purchase':
        tone(660, 0, 0.1, 'triangle', 0.26);
        tone(880, 0.09, 0.14, 'triangle', 0.26);
        tone(1320, 0.2, 0.2, 'triangle', 0.24);
        break;
      case 'error':
        tone(180, 0, 0.18, 'sawtooth', 0.22);
        tone(140, 0.12, 0.22, 'sawtooth', 0.2);
        break;
      default:
        tone(440, 0, 0.08, 'sine', 0.2);
    }
  }

  // ---- Generative background music ----
  // A slow i-VI-III-VII style loop, one chord every ~2s, with a soft arpeggio.
  var CHORDS = [
    [220.0, 261.6, 329.6],
    [196.0, 246.9, 293.7],
    [174.6, 220.0, 261.6],
    [246.9, 293.7, 369.9]
  ];
  var chordIdx = 0;

  function scheduleChord() {
    if (!ctx || !musicOn) { return; }
    var chord = CHORDS[chordIdx % CHORDS.length];
    chordIdx++;
    for (var i = 0; i < chord.length; i++) {
      tone(chord[i], 0, 1.8, 'sine', 0.12, musicGain);
      // gentle arpeggio an octave up
      tone(chord[i] * 2, 0.2 + i * 0.18, 0.5, 'triangle', 0.05, musicGain);
    }
  }

  function startMusic() {
    ensure();
    if (!ctx) { return; }
    musicOn = true;
    if (musicTimer) { return; }
    scheduleChord();
    musicTimer = setInterval(scheduleChord, 2000);
  }

  function stopMusic() {
    musicOn = false;
    if (musicTimer) { clearInterval(musicTimer); musicTimer = null; }
  }

  function toggleMusic(on) {
    if (on === undefined) { on = !musicOn; }
    if (on) { startMusic(); } else { stopMusic(); }
    return musicOn;
  }

  function toggleSfx(on) {
    if (on === undefined) { on = !sfxOn; }
    sfxOn = !!on;
    return sfxOn;
  }

  function isMusicOn() { return musicOn; }
  function isSfxOn() { return sfxOn; }
  function isStarted() { return started; }

  return {
    available: available,
    ensure: ensure,
    unlock: unlock,
    play: play,
    startMusic: startMusic,
    stopMusic: stopMusic,
    toggleMusic: toggleMusic,
    toggleSfx: toggleSfx,
    isMusicOn: isMusicOn,
    isSfxOn: isSfxOn,
    isStarted: isStarted
  };
});
