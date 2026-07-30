/*
 * AI Receptionist — single-file embeddable widget (v2: real-time streaming).
 *
 * Embed with one tag:
 *   <script src="http://localhost:3000/widget.js" data-backend="http://localhost:3000"></script>
 *
 * How it works:
 * - Hands-free: click "Start conversation" once, then just talk. The widget
 *   watches your mic level (voice-activity detection), auto-detects when you
 *   start and stop speaking, and sends each utterance — no push-to-talk.
 * - Streaming: replies come back over a WebSocket sentence-by-sentence, so the
 *   first audio plays while the rest is still being generated.
 * - Barge-in: start talking while it's speaking and it stops to listen.
 * - Text box always works as a fallback (skips the mic, still gets a voice reply).
 * - No localStorage/sessionStorage; conversation is in-memory and resets on reload.
 * - Everything lives in a shadow root so the host page's CSS can't interfere.
 */
(function () {
  'use strict';
  if (window.__aiReceptionistLoaded) return;
  window.__aiReceptionistLoaded = true;

  // ---- Resolve backend URL --------------------------------------------------
  var currentScript = document.currentScript ||
    (function () { var s = document.getElementsByTagName('script'); return s[s.length - 1]; })();
  var backend = (currentScript && currentScript.getAttribute('data-backend')) ||
    (function () { try { return new URL(currentScript.src).origin; } catch (e) { return window.location.origin; } })();
  backend = backend.replace(/\/$/, '');
  function wsUrl() { return (backend || window.location.origin).replace(/^http/, 'ws') + '/ws'; }

  // ---- VAD tuning -----------------------------------------------------------
  var ONSET_MS = 160;      // sustained voice before we treat it as speech start
  var SILENCE_MS = 900;    // sustained silence that ends an utterance
  var BARGE_MS = 300;      // sustained voice (while bot speaks) to trigger barge-in
  var CAL_MS = 600;        // initial noise-floor calibration window
  var VOICE_DELTA = 0.014; // how far above the noise floor counts as "voice"

  // ---- Styles (mirror of widget.css) ---------------------------------------
  var WIDGET_CSS = `
:host { all: initial; --ar-accent:#2f6f6a; --ar-accent-strong:#24534f; --ar-bg:#fff; --ar-fg:#1c2430; --ar-muted:#6b7684; --ar-user-bg:#2f6f6a; --ar-user-fg:#fff; --ar-bot-bg:#f1f3f5; --ar-bot-fg:#1c2430; --ar-danger:#b23b3b; --ar-font:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif; font-family:var(--ar-font); }
* { box-sizing:border-box; }
.ar-root { position:fixed; right:20px; bottom:20px; z-index:2147483000; font-family:var(--ar-font); }
.ar-launcher { width:60px; height:60px; border-radius:50%; border:none; background:var(--ar-accent); color:#fff; cursor:pointer; box-shadow:0 6px 20px rgba(0,0,0,.22); display:flex; align-items:center; justify-content:center; transition:transform .15s ease,background .15s ease; }
.ar-launcher:hover { transform:scale(1.06); background:var(--ar-accent-strong); }
.ar-launcher svg { width:28px; height:28px; }
.ar-panel { position:absolute; right:0; bottom:74px; width:340px; max-width:calc(100vw - 32px); height:500px; max-height:calc(100vh - 120px); background:var(--ar-bg); border-radius:16px; box-shadow:0 12px 40px rgba(0,0,0,.25); display:none; flex-direction:column; overflow:hidden; }
.ar-root.ar-open .ar-panel { display:flex; }
.ar-root.ar-open .ar-launcher { display:none; }
.ar-header { background:var(--ar-accent); color:#fff; padding:14px 16px; display:flex; align-items:center; gap:10px; }
.ar-header .ar-title { font-weight:600; font-size:15px; line-height:1.2; }
.ar-header .ar-sub { font-size:12px; opacity:.85; }
.ar-header .ar-avatar { width:34px; height:34px; border-radius:50%; background:rgba(255,255,255,.2); display:flex; align-items:center; justify-content:center; }
.ar-header .ar-avatar svg { width:20px; height:20px; }
.ar-close { margin-left:auto; background:transparent; border:none; color:#fff; cursor:pointer; font-size:20px; line-height:1; padding:4px; opacity:.9; }
.ar-close:hover { opacity:1; }
.ar-log { flex:1; overflow-y:auto; padding:14px; display:flex; flex-direction:column; gap:10px; background:#fafbfc; }
.ar-msg { max-width:85%; padding:9px 12px; border-radius:14px; font-size:14px; line-height:1.4; white-space:pre-wrap; word-wrap:break-word; }
.ar-msg.ar-user { align-self:flex-end; background:var(--ar-user-bg); color:var(--ar-user-fg); border-bottom-right-radius:4px; }
.ar-msg.ar-bot { align-self:flex-start; background:var(--ar-bot-bg); color:var(--ar-bot-fg); border-bottom-left-radius:4px; }
.ar-msg.ar-sys { align-self:center; background:transparent; color:var(--ar-muted); font-size:12px; text-align:center; }
.ar-dots { display:inline-flex; gap:4px; align-items:center; }
.ar-dots span { width:7px; height:7px; border-radius:50%; background:var(--ar-muted); animation:ar-blink 1.2s infinite ease-in-out; }
.ar-dots span:nth-child(2){animation-delay:.2s;} .ar-dots span:nth-child(3){animation-delay:.4s;}
@keyframes ar-blink { 0%,80%,100%{opacity:.3;} 40%{opacity:1;} }
.ar-status { padding:6px 14px; font-size:12px; color:var(--ar-muted); min-height:26px; text-align:center; }
.ar-status.ar-error { color:var(--ar-danger); }
.ar-controls { padding:12px 14px 16px; border-top:1px solid #eceff1; display:flex; flex-direction:column; gap:10px; background:var(--ar-bg); }
.ar-convo { display:flex; flex-direction:column; gap:8px; align-items:center; }
.ar-primary { border:none; border-radius:22px; padding:11px 20px; font-size:14px; font-weight:600; cursor:pointer; color:#fff; background:var(--ar-accent); font-family:var(--ar-font); display:inline-flex; align-items:center; gap:8px; }
.ar-primary:hover { background:var(--ar-accent-strong); }
.ar-primary.ar-live { background:var(--ar-danger); }
.ar-primary svg { width:18px; height:18px; }
.ar-level { width:160px; height:6px; border-radius:3px; background:#e6eaed; overflow:hidden; }
.ar-level > i { display:block; height:100%; width:0%; background:var(--ar-accent); transition:width .08s linear; }
.ar-level.ar-hot > i { background:var(--ar-danger); }
.ar-text-row { display:flex; gap:8px; }
.ar-text-row input { flex:1; border:1px solid #d5dbe0; border-radius:20px; padding:9px 14px; font-size:14px; outline:none; font-family:var(--ar-font); color:var(--ar-fg); background:#fff; }
.ar-text-row input:focus { border-color:var(--ar-accent); }
.ar-text-row button { border:none; background:var(--ar-accent); color:#fff; border-radius:20px; padding:0 16px; cursor:pointer; font-size:14px; font-family:var(--ar-font); }
.ar-text-row button:hover { background:var(--ar-accent-strong); }
.ar-text-row button:disabled { opacity:.5; cursor:not-allowed; }
.ar-hidden { display:none !important; }
`;

  var ICONS = {
    chat: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 3C6.5 3 2 6.9 2 11.7c0 2.2.9 4.2 2.5 5.7-.1 1.2-.5 2.6-1.4 3.6 1.6-.1 3.2-.6 4.4-1.5 1.3.5 2.7.8 4.5.8 5.5 0 10-3.9 10-8.6S17.5 3 12 3z"/></svg>',
    mic: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 15a3 3 0 0 0 3-3V6a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3z"/><path d="M19 11a1 1 0 1 0-2 0 5 5 0 0 1-10 0 1 1 0 1 0-2 0 7 7 0 0 0 6 6.9V21a1 1 0 1 0 2 0v-3.1A7 7 0 0 0 19 11z"/></svg>',
    stop: '<svg viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>',
    person: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm0 2c-4 0-8 2-8 5v1h16v-1c0-3-4-5-8-5z"/></svg>',
  };

  // ---- State ----------------------------------------------------------------
  var opened = false;
  var micSupported = !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && window.MediaRecorder && window.AudioContext);
  var convoOn = false;                 // hands-free conversation active
  var phase = 'idle';                  // idle | listening | recording | thinking | speaking
  var conversationDone = false;

  var ws = null, wsReady = false, pendingSends = [];
  var stream = null, audioCtx = null, analyser = null, vadData = null, rafId = null;
  var recorder = null, chunks = [], recMime = '';
  var noiseFloor = 0.01, calibrating = false, calStart = 0, calSum = 0, calN = 0;
  var voiceSince = 0, silenceSince = 0;
  var audioQueue = [], playing = false, currentAudio = null, awaitingDone = false;
  var botBubble = null;
  var heardVoice = false, convoStart = 0, warnedNoAudio = false;

  function now() { return (window.performance && performance.now) ? performance.now() : Date.now(); }

  // ---- Build DOM ------------------------------------------------------------
  var hostEl = document.createElement('div');
  hostEl.setAttribute('data-ai-receptionist', '');
  document.body.appendChild(hostEl);
  var shadow = hostEl.attachShadow({ mode: 'open' });
  var style = document.createElement('style'); style.textContent = WIDGET_CSS; shadow.appendChild(style);

  var root = document.createElement('div');
  root.className = 'ar-root';
  root.innerHTML =
    '<button class="ar-launcher" aria-label="Open the receptionist">' + ICONS.chat + '</button>' +
    '<div class="ar-panel" role="dialog" aria-label="AI receptionist">' +
      '<div class="ar-header">' +
        '<div class="ar-avatar">' + ICONS.person + '</div>' +
        '<div><div class="ar-title">Aviral’s Receptionist</div><div class="ar-sub">Talk or type — I’m listening</div></div>' +
        '<button class="ar-close" aria-label="Close">×</button>' +
      '</div>' +
      '<div class="ar-log" aria-live="polite"></div>' +
      '<div class="ar-status"></div>' +
      '<div class="ar-controls">' +
        '<div class="ar-convo">' +
          '<button class="ar-primary">' + ICONS.mic + '<span class="ar-primary-label">Start conversation</span></button>' +
          '<div class="ar-level ar-hidden"><i></i></div>' +
        '</div>' +
        '<div class="ar-text-row">' +
          '<input type="text" placeholder="…or type your message" aria-label="Type your message" />' +
          '<button class="ar-send">Send</button>' +
        '</div>' +
      '</div>' +
    '</div>';
  shadow.appendChild(root);

  var $ = function (s) { return root.querySelector(s); };
  var launcher = $('.ar-launcher'), panel = $('.ar-panel'), closeBtn = $('.ar-close');
  var log = $('.ar-log'), statusEl = $('.ar-status');
  var primaryBtn = $('.ar-primary'), primaryLabel = $('.ar-primary-label');
  var levelWrap = $('.ar-level'), levelBar = $('.ar-level > i');
  var textInput = $('.ar-text-row input'), sendBtn = $('.ar-send');

  // ---- UI helpers -----------------------------------------------------------
  function addMessage(role, text) {
    var el = document.createElement('div');
    el.className = 'ar-msg ar-' + role;
    el.textContent = text;
    log.appendChild(el); log.scrollTop = log.scrollHeight;
    return el;
  }
  function setStatus(t, err) { statusEl.textContent = t || ''; statusEl.classList.toggle('ar-error', !!err); }
  function setPhase(p) {
    phase = p;
    if (p === 'listening') setStatus('Listening… just talk');
    else if (p === 'recording') setStatus('Listening…');
    else if (p === 'thinking') setStatus('Thinking…');
    else if (p === 'speaking') setStatus('Speaking…');
  }

  // ---- WebSocket ------------------------------------------------------------
  function connectWs() {
    if (ws && (ws.readyState === 0 || ws.readyState === 1)) return;
    try { ws = new WebSocket(wsUrl()); } catch (e) { return; }
    ws.onopen = function () { wsReady = true; pendingSends.forEach(function (m) { ws.send(m); }); pendingSends = []; };
    ws.onclose = function () { wsReady = false; };
    ws.onerror = function () { /* onclose will follow */ };
    ws.onmessage = onWsMessage;
  }
  function sendWs(obj) {
    var m = JSON.stringify(obj);
    if (ws && ws.readyState === 1) ws.send(m);
    else { pendingSends.push(m); connectWs(); }
  }

  function onWsMessage(ev) {
    var d; try { d = JSON.parse(ev.data); } catch (e) { return; }
    if (d.type === 'transcript') {
      addMessage('user', d.text);
      botBubble = null;
      setPhase('thinking');
    } else if (d.type === 'reply_delta') {
      if (!botBubble) botBubble = addMessage('bot', '');
      botBubble.textContent += (botBubble.textContent ? ' ' : '') + d.text;
      log.scrollTop = log.scrollHeight;
    } else if (d.type === 'audio') {
      enqueueAudio(d.mp3Base64);
    } else if (d.type === 'reply') {
      if (!botBubble) botBubble = addMessage('bot', d.text);
      else botBubble.textContent = d.text;
      log.scrollTop = log.scrollHeight;
    } else if (d.type === 'saved') {
      /* message captured — no extra UI needed */
    } else if (d.type === 'empty') {
      if (convoOn) setPhase('listening');
    } else if (d.type === 'error') {
      setStatus(d.message || 'Something went wrong.', true);
      if (convoOn) setPhase('listening');
    } else if (d.type === 'done') {
      awaitingDone = false;
      if (d.done) { endConversation('Thanks for chatting! Reload the page to start over.'); conversationDone = true; }
      else if (!playing && audioQueue.length === 0 && convoOn) setPhase('listening');
    }
  }

  // ---- Audio playback queue -------------------------------------------------
  function enqueueAudio(b64) {
    audioQueue.push(b64);
    if (convoOn) setPhase('speaking');
    if (!playing) playNext();
  }
  function playNext() {
    if (audioQueue.length === 0) {
      playing = false;
      if (!awaitingDone && convoOn && !conversationDone) setPhase('listening');
      else if (!convoOn) setStatus('');
      return;
    }
    playing = true;
    var b64 = audioQueue.shift();
    try {
      currentAudio = new Audio('data:audio/mpeg;base64,' + b64);
      currentAudio.onended = function () { currentAudio = null; playNext(); };
      currentAudio.onerror = function () { currentAudio = null; playNext(); };
      currentAudio.play().catch(function () { /* autoplay blocked; skip */ currentAudio = null; playNext(); });
    } catch (e) { currentAudio = null; playNext(); }
  }
  function stopPlayback() {
    audioQueue = [];
    if (currentAudio) { try { currentAudio.pause(); } catch (e) {} currentAudio = null; }
    playing = false;
  }
  function playUrl(url) {
    try { var a = new Audio(url); a.play().catch(function () {}); } catch (e) {}
  }

  // ---- Conversation (hands-free) --------------------------------------------
  function startConversation() {
    if (convoOn || conversationDone) return;
    if (!micSupported) { setStatus('Voice isn’t supported here — type your message below.'); return; }
    setStatus('Starting microphone…');
    // IMPORTANT: create + resume the AudioContext synchronously inside the click
    // gesture, otherwise some browsers leave it suspended and the analyser reads
    // pure silence (voice detection would never fire).
    try {
      audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      if (audioCtx.state === 'suspended') audioCtx.resume();
    } catch (e) { setStatus('Audio isn’t supported here — type your message instead.', true); return; }

    navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    }).then(function (s) {
      stream = s;
      if (audioCtx.state === 'suspended') audioCtx.resume();
      var src = audioCtx.createMediaStreamSource(s);
      analyser = audioCtx.createAnalyser();
      analyser.fftSize = 1024;
      vadData = new Float32Array(analyser.fftSize);
      src.connect(analyser);
      convoOn = true;
      conversationDone = false;
      primaryBtn.classList.add('ar-live');
      primaryLabel.textContent = 'End';
      primaryBtn.firstChild && (primaryBtn.innerHTML = ICONS.stop + '<span class="ar-primary-label">End</span>');
      primaryLabel = $('.ar-primary-label');
      levelWrap.classList.remove('ar-hidden');
      connectWs();
      // start calibrating the noise floor
      calibrating = true; calStart = now(); calSum = 0; calN = 0;
      voiceSince = 0; silenceSince = now();
      heardVoice = false; warnedNoAudio = false;
      convoStart = now();
      setPhase('listening');
      vadLoop();
    }).catch(function () {
      if (audioCtx) { try { audioCtx.close(); } catch (e) {} audioCtx = null; }
      setStatus('Microphone blocked — you can type your message instead.', true);
    });
  }

  function endConversation(note) {
    convoOn = false;
    stopVadLoop();
    stopRecorder(true);
    if (stream) { stream.getTracks().forEach(function (t) { t.stop(); }); stream = null; }
    if (audioCtx) { try { audioCtx.close(); } catch (e) {} audioCtx = null; }
    analyser = null;
    primaryBtn.classList.remove('ar-live');
    primaryBtn.innerHTML = ICONS.mic + '<span class="ar-primary-label">Start conversation</span>';
    primaryLabel = $('.ar-primary-label');
    levelWrap.classList.add('ar-hidden');
    levelBar.style.width = '0%';
    setStatus(note || '');
  }

  function stopVadLoop() { if (rafId) { cancelAnimationFrame(rafId); rafId = null; } }

  function vadLoop() {
    if (!convoOn || !analyser) return;
    // Some browsers re-suspend the context; keep nudging it awake.
    if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume();
    analyser.getFloatTimeDomainData(vadData);
    var sum = 0, peak = 0;
    for (var i = 0; i < vadData.length; i++) { var v = vadData[i]; sum += v * v; if (v > peak) peak = v; }
    var rms = Math.sqrt(sum / vadData.length);
    var t = now();

    // Calibrate the noise floor for the first CAL_MS. Cap it so that talking
    // during calibration (or a noisy room) can't set the bar impossibly high.
    if (calibrating) {
      calSum += rms; calN++;
      levelBar.style.width = '0%';
      if (t - calStart >= CAL_MS) {
        noiseFloor = Math.min(0.02, Math.max(0.004, calSum / Math.max(1, calN)));
        calibrating = false;
      }
      rafId = requestAnimationFrame(vadLoop);
      return;
    }

    var threshold = noiseFloor + VOICE_DELTA;
    var isVoice = rms > threshold;
    if (isVoice) heardVoice = true;

    // Level meter (visual feedback).
    var pct = Math.min(100, Math.max(0, ((rms - noiseFloor) / (VOICE_DELTA * 4)) * 100));
    levelBar.style.width = pct.toFixed(0) + '%';
    levelWrap.classList.toggle('ar-hot', isVoice);

    // If we never pick up ANY signal in the first few seconds, the mic input is
    // almost certainly the wrong device or muted — tell the user instead of
    // sitting silently.
    if (!heardVoice && !warnedNoAudio && phase === 'listening' && t - convoStart > 4000 && peak < 0.002) {
      warnedNoAudio = true;
      setStatus('I can’t hear any mic input — check your input device / OS mic, or just type below.', true);
    }

    // Slowly adapt the floor downward during quiet.
    if (!isVoice && rms < noiseFloor) noiseFloor = noiseFloor * 0.95 + rms * 0.05;

    if (phase === 'listening') {
      if (isVoice) {
        if (!voiceSince) voiceSince = t;
        if (t - voiceSince >= ONSET_MS) { beginRecording(); }
      } else { voiceSince = 0; }
    } else if (phase === 'recording') {
      if (isVoice) { silenceSince = 0; }
      else {
        if (!silenceSince) silenceSince = t;
        if (t - silenceSince >= SILENCE_MS) { finishRecording(); }
      }
    } else if (phase === 'speaking') {
      // Barge-in: user talks over the bot.
      if (isVoice) {
        if (!voiceSince) voiceSince = t;
        if (t - voiceSince >= BARGE_MS) { bargeIn(); }
      } else { voiceSince = 0; }
    }

    rafId = requestAnimationFrame(vadLoop);
  }

  function pickMime() {
    var c = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];
    for (var i = 0; i < c.length; i++) if (window.MediaRecorder && MediaRecorder.isTypeSupported(c[i])) return c[i];
    return '';
  }
  function mimeToFormat(m) { return m.indexOf('mp4') !== -1 ? 'mp4' : (m.indexOf('ogg') !== -1 ? 'ogg' : 'webm'); }

  function beginRecording() {
    if (!stream || phase === 'recording') return;
    try {
      recMime = pickMime();
      chunks = [];
      recorder = recMime ? new MediaRecorder(stream, { mimeType: recMime }) : new MediaRecorder(stream);
      recorder.ondataavailable = function (e) { if (e.data && e.data.size > 0) chunks.push(e.data); };
      recorder.onstop = function () {
        var blob = new Blob(chunks, { type: recorder.mimeType || recMime || 'audio/webm' });
        if (blob.size < 1200) { if (convoOn) setPhase('listening'); return; } // too short / silence
        var reader = new FileReader();
        reader.onloadend = function () {
          var s = String(reader.result), c = s.indexOf(',');
          awaitingDone = true;
          sendWs({ type: 'utterance', audioBase64: c >= 0 ? s.slice(c + 1) : s, format: mimeToFormat(recorder.mimeType || recMime || 'audio/webm') });
        };
        reader.readAsDataURL(blob);
      };
      recorder.start();
      setPhase('recording');
      silenceSince = 0; voiceSince = 0;
    } catch (e) { if (convoOn) setPhase('listening'); }
  }

  function stopRecorder(discard) {
    if (recorder && recorder.state !== 'inactive') {
      if (discard) recorder.onstop = null;
      try { recorder.stop(); } catch (e) {}
    }
    recorder = null;
  }

  function finishRecording() {
    if (phase !== 'recording') return;
    setPhase('thinking');
    stopRecorder(false);
  }

  function bargeIn() {
    // Stop the bot immediately and start capturing the user's interruption.
    stopPlayback();
    sendWs({ type: 'interrupt' });
    awaitingDone = false;
    voiceSince = 0;
    setPhase('listening');
    beginRecording();
  }

  // ---- Open / close ---------------------------------------------------------
  function openPanel() {
    root.classList.add('ar-open');
    if (!opened) {
      opened = true;
      connectWs();
      if (!micSupported) { primaryBtn.disabled = true; primaryBtn.title = 'Voice not supported here'; }
      loadGreeting();
    }
  }
  function closePanel() {
    root.classList.remove('ar-open');
    if (convoOn) endConversation('');
    stopPlayback();
  }
  function loadGreeting() {
    fetch(backend + '/api/greeting').then(function (r) { return r.json(); }).then(function (g) {
      addMessage('bot', g.text);
      if (g.hasAudio && g.audioUrl) playUrl(backend + g.audioUrl);
    }).catch(function () { addMessage('bot', 'Hi there! How can I help you regarding Aviral?'); });
  }

  // ---- Text fallback --------------------------------------------------------
  function submitText() {
    var v = textInput.value.trim();
    if (!v || conversationDone) return;
    textInput.value = '';
    connectWs();
    botBubble = null;
    awaitingDone = true;
    sendWs({ type: 'text', text: v });
    setStatus('Thinking…');
  }

  // ---- Wire up --------------------------------------------------------------
  launcher.addEventListener('click', openPanel);
  closeBtn.addEventListener('click', closePanel);
  primaryBtn.addEventListener('click', function () { if (convoOn) endConversation('Conversation ended.'); else startConversation(); });
  sendBtn.addEventListener('click', submitText);
  textInput.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); submitText(); } });
})();
