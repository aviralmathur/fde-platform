/*
 * AI Receptionist — single-file embeddable widget.
 *
 * Embed with one tag:
 *   <script src="http://localhost:3000/widget.js" data-backend="http://localhost:3000"></script>
 *
 * - data-backend (optional): backend base URL. Defaults to the origin this
 *   script was served from.
 * - Vanilla JS, no dependencies, no build step. All UI lives in a shadow root
 *   so the host page's CSS can't touch it (and vice-versa).
 * - No localStorage/sessionStorage: conversation lives in memory and resets on
 *   page reload.
 *
 * The stylesheet below is kept identical to widget/widget.css.
 */
(function () {
  'use strict';

  if (window.__aiReceptionistLoaded) return;
  window.__aiReceptionistLoaded = true;

  // ---- Resolve backend URL --------------------------------------------------
  var currentScript =
    document.currentScript ||
    (function () {
      var s = document.getElementsByTagName('script');
      return s[s.length - 1];
    })();
  var backend =
    (currentScript && currentScript.getAttribute('data-backend')) ||
    (function () {
      try {
        return new URL(currentScript.src).origin;
      } catch (e) {
        return window.location.origin;
      }
    })();
  backend = backend.replace(/\/$/, '');

  // ---- Styles (mirror of widget.css) ---------------------------------------
  var WIDGET_CSS = `
:host {
  all: initial;
  --ar-accent: #2f6f6a;
  --ar-accent-strong: #24534f;
  --ar-bg: #ffffff;
  --ar-fg: #1c2430;
  --ar-muted: #6b7684;
  --ar-user-bg: #2f6f6a;
  --ar-user-fg: #ffffff;
  --ar-bot-bg: #f1f3f5;
  --ar-bot-fg: #1c2430;
  --ar-danger: #b23b3b;
  --ar-font: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  font-family: var(--ar-font);
}
* { box-sizing: border-box; }
.ar-root { position: fixed; right: 20px; bottom: 20px; z-index: 2147483000; font-family: var(--ar-font); }
.ar-launcher {
  width: 60px; height: 60px; border-radius: 50%; border: none; background: var(--ar-accent);
  color: #fff; cursor: pointer; box-shadow: 0 6px 20px rgba(0,0,0,0.22);
  display: flex; align-items: center; justify-content: center; transition: transform 0.15s ease, background 0.15s ease;
}
.ar-launcher:hover { transform: scale(1.06); background: var(--ar-accent-strong); }
.ar-launcher svg { width: 28px; height: 28px; }
.ar-panel {
  position: absolute; right: 0; bottom: 74px; width: 340px; max-width: calc(100vw - 32px);
  height: 480px; max-height: calc(100vh - 120px); background: var(--ar-bg); border-radius: 16px;
  box-shadow: 0 12px 40px rgba(0,0,0,0.25); display: none; flex-direction: column; overflow: hidden;
}
.ar-root.ar-open .ar-panel { display: flex; }
.ar-root.ar-open .ar-launcher { display: none; }
.ar-header { background: var(--ar-accent); color: #fff; padding: 14px 16px; display: flex; align-items: center; gap: 10px; }
.ar-header .ar-title { font-weight: 600; font-size: 15px; line-height: 1.2; }
.ar-header .ar-sub { font-size: 12px; opacity: 0.85; }
.ar-header .ar-avatar { width: 34px; height: 34px; border-radius: 50%; background: rgba(255,255,255,0.2); display: flex; align-items: center; justify-content: center; }
.ar-header .ar-avatar svg { width: 20px; height: 20px; }
.ar-close { margin-left: auto; background: transparent; border: none; color: #fff; cursor: pointer; font-size: 20px; line-height: 1; padding: 4px; opacity: 0.9; }
.ar-close:hover { opacity: 1; }
.ar-log { flex: 1; overflow-y: auto; padding: 14px; display: flex; flex-direction: column; gap: 10px; background: #fafbfc; }
.ar-msg { max-width: 85%; padding: 9px 12px; border-radius: 14px; font-size: 14px; line-height: 1.4; white-space: pre-wrap; word-wrap: break-word; }
.ar-msg.ar-user { align-self: flex-end; background: var(--ar-user-bg); color: var(--ar-user-fg); border-bottom-right-radius: 4px; }
.ar-msg.ar-bot { align-self: flex-start; background: var(--ar-bot-bg); color: var(--ar-bot-fg); border-bottom-left-radius: 4px; }
.ar-msg.ar-sys { align-self: center; background: transparent; color: var(--ar-muted); font-size: 12px; text-align: center; }
.ar-dots { display: inline-flex; gap: 4px; align-items: center; }
.ar-dots span { width: 7px; height: 7px; border-radius: 50%; background: var(--ar-muted); animation: ar-blink 1.2s infinite ease-in-out; }
.ar-dots span:nth-child(2) { animation-delay: 0.2s; }
.ar-dots span:nth-child(3) { animation-delay: 0.4s; }
@keyframes ar-blink { 0%, 80%, 100% { opacity: 0.3; } 40% { opacity: 1; } }
.ar-status { padding: 6px 14px; font-size: 12px; color: var(--ar-muted); min-height: 26px; text-align: center; }
.ar-status.ar-error { color: var(--ar-danger); }
.ar-controls { padding: 12px 14px 16px; border-top: 1px solid #eceff1; display: flex; flex-direction: column; gap: 10px; background: var(--ar-bg); }
.ar-mic-row { display: flex; justify-content: center; }
.ar-mic { width: 66px; height: 66px; border-radius: 50%; border: none; cursor: pointer; color: #fff; background: var(--ar-accent); display: flex; align-items: center; justify-content: center; box-shadow: 0 4px 14px rgba(0,0,0,0.18); transition: transform 0.1s ease, background 0.15s ease; touch-action: none; user-select: none; }
.ar-mic svg { width: 28px; height: 28px; }
.ar-mic:hover { background: var(--ar-accent-strong); }
.ar-mic.ar-recording { background: var(--ar-danger); transform: scale(1.08); animation: ar-pulse 1.1s infinite; }
.ar-mic:disabled { opacity: 0.45; cursor: not-allowed; }
@keyframes ar-pulse { 0% { box-shadow: 0 0 0 0 rgba(178,59,59,0.45);} 70% { box-shadow: 0 0 0 14px rgba(178,59,59,0);} 100% { box-shadow: 0 0 0 0 rgba(178,59,59,0);} }
.ar-mic-hint { text-align: center; font-size: 11px; color: var(--ar-muted); margin-top: -4px; }
.ar-text-row { display: flex; gap: 8px; }
.ar-text-row input { flex: 1; border: 1px solid #d5dbe0; border-radius: 20px; padding: 9px 14px; font-size: 14px; outline: none; font-family: var(--ar-font); color: var(--ar-fg); background: #fff; }
.ar-text-row input:focus { border-color: var(--ar-accent); }
.ar-text-row button { border: none; background: var(--ar-accent); color: #fff; border-radius: 20px; padding: 0 16px; cursor: pointer; font-size: 14px; font-family: var(--ar-font); }
.ar-text-row button:hover { background: var(--ar-accent-strong); }
.ar-text-row button:disabled { opacity: 0.5; cursor: not-allowed; }
.ar-hidden { display: none !important; }
`;

  var ICONS = {
    chat: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 3C6.5 3 2 6.9 2 11.7c0 2.2.9 4.2 2.5 5.7-.1 1.2-.5 2.6-1.4 3.6 1.6-.1 3.2-.6 4.4-1.5 1.3.5 2.7.8 4.5.8 5.5 0 10-3.9 10-8.6S17.5 3 12 3z"/></svg>',
    mic: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 15a3 3 0 0 0 3-3V6a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3z"/><path d="M19 11a1 1 0 1 0-2 0 5 5 0 0 1-10 0 1 1 0 1 0-2 0 7 7 0 0 0 6 6.9V21a1 1 0 1 0 2 0v-3.1A7 7 0 0 0 19 11z"/></svg>',
    person: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm0 2c-4 0-8 2-8 5v1h16v-1c0-3-4-5-8-5z"/></svg>',
  };

  // ---- State ----------------------------------------------------------------
  var history = [];          // [{role, content}]
  var opened = false;        // has the panel been opened at least once
  var busy = false;          // a turn is in flight
  var micState = 'idle';     // 'idle' | 'starting' | 'recording' (click-to-toggle)
  var conversationDone = false;
  var micSupported = !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && window.MediaRecorder);
  var stream = null;
  var recorder = null;
  var chunks = [];
  var currentAudio = null;

  // ---- Build DOM ------------------------------------------------------------
  var hostEl = document.createElement('div');
  hostEl.setAttribute('data-ai-receptionist', '');
  document.body.appendChild(hostEl);
  var shadow = hostEl.attachShadow({ mode: 'open' });

  var style = document.createElement('style');
  style.textContent = WIDGET_CSS;
  shadow.appendChild(style);

  var root = document.createElement('div');
  root.className = 'ar-root';
  root.innerHTML =
    '<button class="ar-launcher" aria-label="Open the receptionist">' + ICONS.chat + '</button>' +
    '<div class="ar-panel" role="dialog" aria-label="AI receptionist">' +
      '<div class="ar-header">' +
        '<div class="ar-avatar">' + ICONS.person + '</div>' +
        '<div>' +
          '<div class="ar-title">Aviral’s Receptionist</div>' +
          '<div class="ar-sub">Ask a question or leave a message</div>' +
        '</div>' +
        '<button class="ar-close" aria-label="Close">×</button>' +
      '</div>' +
      '<div class="ar-log" aria-live="polite"></div>' +
      '<div class="ar-status"></div>' +
      '<div class="ar-controls">' +
        '<div class="ar-mic-row">' +
          '<button class="ar-mic" aria-label="Click to talk">' + ICONS.mic + '</button>' +
        '</div>' +
        '<div class="ar-mic-hint">Click to talk, click again to send</div>' +
        '<div class="ar-text-row">' +
          '<input type="text" placeholder="…or type your message" aria-label="Type your message" />' +
          '<button class="ar-send">Send</button>' +
        '</div>' +
      '</div>' +
    '</div>';
  shadow.appendChild(root);

  var $ = function (sel) { return root.querySelector(sel); };
  var launcher = $('.ar-launcher');
  var panel = $('.ar-panel');
  var closeBtn = $('.ar-close');
  var log = $('.ar-log');
  var statusEl = $('.ar-status');
  var micBtn = $('.ar-mic');
  var micHint = $('.ar-mic-hint');
  var micRow = $('.ar-mic-row');
  var textInput = $('.ar-text-row input');
  var sendBtn = $('.ar-send');

  // ---- UI helpers -----------------------------------------------------------
  function addMessage(role, text) {
    var el = document.createElement('div');
    el.className = 'ar-msg ar-' + role; // user | bot | sys
    el.textContent = text;
    log.appendChild(el);
    log.scrollTop = log.scrollHeight;
    return el;
  }

  function showTyping() {
    var el = document.createElement('div');
    el.className = 'ar-msg ar-bot';
    el.innerHTML = '<span class="ar-dots"><span></span><span></span><span></span></span>';
    log.appendChild(el);
    log.scrollTop = log.scrollHeight;
    return el;
  }

  function setStatus(text, isError) {
    statusEl.textContent = text || '';
    statusEl.classList.toggle('ar-error', !!isError);
  }

  function setBusy(state) {
    busy = state;
    micBtn.disabled = state || conversationDone || !micSupported;
    sendBtn.disabled = state || conversationDone;
    textInput.disabled = state || conversationDone;
  }

  function lockConversation(note) {
    conversationDone = true;
    micBtn.disabled = true;
    setStatus(note || 'This session has ended. Reload the page to start over.');
  }

  // If the mic isn't usable, fall back to text-only.
  function disableMic(reason) {
    micSupported = false;
    micRow.classList.add('ar-hidden');
    micHint.classList.add('ar-hidden');
    textInput.placeholder = 'Type your message';
    if (reason) setStatus(reason);
  }

  // ---- Audio playback -------------------------------------------------------
  function playReply(audioBase64) {
    if (!audioBase64) return;
    try {
      if (currentAudio) { currentAudio.pause(); currentAudio = null; }
      currentAudio = new Audio('data:audio/mpeg;base64,' + audioBase64);
      setStatus('Speaking…');
      currentAudio.onended = function () { if (!busy) setStatus(''); };
      currentAudio.play().catch(function () {
        setStatus('Reply ready (tap it to hear) — autoplay was blocked.');
      });
    } catch (e) { /* ignore playback issues; transcript is still shown */ }
  }

  function playUrl(url) {
    try {
      if (currentAudio) { currentAudio.pause(); currentAudio = null; }
      currentAudio = new Audio(url);
      setStatus('Speaking…');
      currentAudio.onended = function () { if (!busy) setStatus(''); };
      currentAudio.play().catch(function () { setStatus(''); });
    } catch (e) { /* ignore */ }
  }

  // ---- Networking -----------------------------------------------------------
  function sendTurn(payload) {
    if (conversationDone) return;
    if (busy) { setStatus('One moment — still finishing the last reply…'); return; }
    setBusy(true);

    // In text mode we already know what the user said; show it immediately.
    if (payload.text) addMessage('user', payload.text);
    setStatus(payload.text ? 'Thinking…' : 'Transcribing…');
    var typing = showTyping();

    // Client-side timeout guard: even if the server hangs, the widget frees
    // itself (busy resets in .catch) so later messages can still be sent.
    var ctrl = new AbortController();
    var timer = setTimeout(function () { ctrl.abort(); }, 90000);

    fetch(backend + '/api/turn', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text: payload.text,
        audioBase64: payload.audioBase64,
        audioFormat: payload.audioFormat,
        history: history,
      }),
      signal: ctrl.signal,
    })
      .then(function (res) {
        return res.json().then(function (data) { return { ok: res.ok, status: res.status, data: data }; });
      })
      .then(function (r) {
        clearTimeout(timer);
        typing.remove();
        if (!r.ok) {
          setStatus(r.data && r.data.error ? r.data.error : 'Something went wrong. Please try again.', true);
          setBusy(false);
          return;
        }
        var d = r.data;
        // For audio turns, reveal the transcribed user text now.
        if (!payload.text && d.transcript) {
          addMessage('user', d.transcript);
          history.push({ role: 'user', content: d.transcript });
        } else if (payload.text) {
          history.push({ role: 'user', content: payload.text });
        }
        addMessage('bot', d.reply);
        history.push({ role: 'assistant', content: d.reply });
        setStatus('');
        playReply(d.audioBase64);
        setBusy(false);
        if (d.done) lockConversation('Thanks for chatting! Reload the page to start a new conversation.');
      })
      .catch(function () {
        clearTimeout(timer);
        typing.remove();
        setStatus('That took too long or the connection dropped. Please try again.', true);
        setBusy(false);
      });
  }

  // ---- Recording ------------------------------------------------------------
  function pickMime() {
    var candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];
    for (var i = 0; i < candidates.length; i++) {
      if (window.MediaRecorder && MediaRecorder.isTypeSupported(candidates[i])) return candidates[i];
    }
    return '';
  }

  function mimeToFormat(mime) {
    if (mime.indexOf('webm') !== -1) return 'webm';
    if (mime.indexOf('mp4') !== -1) return 'mp4';
    if (mime.indexOf('ogg') !== -1) return 'ogg';
    return 'webm';
  }

  // Click-to-toggle: 1st click starts recording, 2nd click stops & sends.
  function toggleMic() {
    if (conversationDone || !micSupported) return;
    if (busy) { setStatus('One moment — still finishing the last reply…'); return; }
    if (micState === 'recording') { stopRecording(); return; }
    if (micState === 'starting') { micState = 'idle'; return; } // cancel a pending start
    startRecording();
  }

  function startRecording() {
    micState = 'starting';
    setStatus('Starting microphone…');
    navigator.mediaDevices.getUserMedia({ audio: true })
      .then(function (s) {
        // User may have clicked again to cancel while permission was pending.
        if (micState !== 'starting') { s.getTracks().forEach(function (t) { t.stop(); }); return; }
        stream = s;
        var mime = pickMime();
        chunks = [];
        recorder = mime ? new MediaRecorder(s, { mimeType: mime }) : new MediaRecorder(s);
        recorder.ondataavailable = function (e) { if (e.data && e.data.size > 0) chunks.push(e.data); };
        recorder.onstop = function () {
          stopStream();
          var blob = new Blob(chunks, { type: recorder.mimeType || mime || 'audio/webm' });
          if (blob.size < 800) { // essentially silence / too short
            setStatus('That was too short — click the mic, speak, then click again to send.');
            return;
          }
          blobToBase64(blob).then(function (b64) {
            sendTurn({ audioBase64: b64, audioFormat: mimeToFormat(recorder.mimeType || mime || 'audio/webm') });
          });
        };
        recorder.start();
        micState = 'recording';
        micBtn.classList.add('ar-recording');
        setStatus('Listening… click the mic again to send');
      })
      .catch(function () {
        micState = 'idle';
        micBtn.classList.remove('ar-recording');
        disableMic('Microphone unavailable — you can type your message instead.');
      });
  }

  function stopRecording() {
    if (micState !== 'recording') { micState = 'idle'; return; }
    micState = 'idle';
    micBtn.classList.remove('ar-recording');
    setStatus('Transcribing…');
    try { if (recorder && recorder.state !== 'inactive') recorder.stop(); } catch (e) { stopStream(); }
  }

  function stopStream() {
    if (stream) { stream.getTracks().forEach(function (t) { t.stop(); }); stream = null; }
  }

  function blobToBase64(blob) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onloadend = function () {
        var s = String(reader.result);
        var comma = s.indexOf(',');
        resolve(comma >= 0 ? s.slice(comma + 1) : s);
      };
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
  }

  // ---- Open / close ---------------------------------------------------------
  function openPanel() {
    root.classList.add('ar-open');
    if (!opened) {
      opened = true;
      if (!micSupported) disableMic('Voice input isn’t supported here — type your message below.');
      loadGreeting();
    }
  }

  function closePanel() {
    root.classList.remove('ar-open');
    stopRecording();
    if (currentAudio) { currentAudio.pause(); currentAudio = null; }
  }

  function loadGreeting() {
    fetch(backend + '/api/greeting')
      .then(function (r) { return r.json(); })
      .then(function (g) {
        addMessage('bot', g.text);
        // The greeting audio is pre-generated & cached on the server.
        if (g.hasAudio && g.audioUrl) playUrl(backend + g.audioUrl);
      })
      .catch(function () {
        addMessage('bot', 'Hi there! How can I help you regarding Aviral?');
      });
  }

  // ---- Wire up events -------------------------------------------------------
  launcher.addEventListener('click', openPanel);
  closeBtn.addEventListener('click', closePanel);

  // Click-to-toggle: click to start, click again to send. Robust across
  // browsers/devices (no pointer-capture or hold-release edge cases).
  micBtn.addEventListener('click', function (e) { e.preventDefault(); toggleMic(); });

  function submitText() {
    var v = textInput.value.trim();
    if (!v) return;
    textInput.value = '';
    sendTurn({ text: v });
  }
  sendBtn.addEventListener('click', submitText);
  textInput.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); submitText(); } });
})();
