/* Voice Receptionist widget — single-file embed, no dependencies.
 * Usage: <script src="https://your-backend/widget/widget.js" data-backend="https://your-backend"></script>
 * data-backend defaults to the origin the script was loaded from.
 */
(function () {
  'use strict';

  // ---- config ----
  var script = document.currentScript;
  var BACKEND = (script && script.dataset.backend) || (script && new URL(script.src).origin) || '';
  BACKEND = BACKEND.replace(/\/$/, '');

  var GREETING_FALLBACK =
    "Hi, thanks for stopping by! I'm Aviral's receptionist. Ask me anything about his work, or leave a message and I'll pass it along.";

  // ---- styles (kept in sync with widget/widget.css) ----
  var CSS = [
    ':host { all: initial; }',
    '* { box-sizing: border-box; margin: 0; padding: 0; }',
    '.vr-root { position: fixed; bottom: 20px; right: 20px; z-index: 2147483000; font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; font-size: 14px; color: #1a1a2e; }',
    '.vr-fab { width: 56px; height: 56px; border: none; border-radius: 50%; background: #4f46e5; color: #fff; cursor: pointer; box-shadow: 0 4px 14px rgba(0,0,0,0.25); display: flex; align-items: center; justify-content: center; transition: transform 0.15s ease; }',
    '.vr-fab:hover { transform: scale(1.06); }',
    '.vr-fab svg { width: 26px; height: 26px; }',
    '.vr-panel { position: absolute; bottom: 70px; right: 0; width: 320px; max-width: calc(100vw - 40px); height: 440px; background: #fff; border-radius: 14px; box-shadow: 0 10px 40px rgba(0,0,0,0.28); display: none; flex-direction: column; overflow: hidden; }',
    '.vr-panel.open { display: flex; }',
    '.vr-header { background: #4f46e5; color: #fff; padding: 12px 14px; display: flex; align-items: center; justify-content: space-between; }',
    '.vr-header h3 { font-size: 15px; font-weight: 600; }',
    '.vr-header small { display: block; font-weight: 400; opacity: 0.85; font-size: 11px; margin-top: 2px; }',
    '.vr-close { background: none; border: none; color: #fff; font-size: 18px; cursor: pointer; line-height: 1; padding: 4px; }',
    '.vr-log { flex: 1; overflow-y: auto; padding: 12px; display: flex; flex-direction: column; gap: 8px; background: #f7f7fb; }',
    '.vr-msg { max-width: 85%; padding: 8px 11px; border-radius: 12px; line-height: 1.35; white-space: pre-wrap; word-wrap: break-word; }',
    '.vr-msg.user { align-self: flex-end; background: #4f46e5; color: #fff; border-bottom-right-radius: 3px; }',
    '.vr-msg.bot { align-self: flex-start; background: #fff; border: 1px solid #e4e4ef; border-bottom-left-radius: 3px; }',
    '.vr-msg.note { align-self: center; background: transparent; color: #777; font-size: 12px; font-style: italic; }',
    '.vr-status { text-align: center; font-size: 12px; color: #666; padding: 4px 0; min-height: 20px; background: #f7f7fb; }',
    '.vr-status.active { color: #4f46e5; font-weight: 600; }',
    '.vr-controls { padding: 10px 12px; border-top: 1px solid #ececf4; background: #fff; display: flex; align-items: center; gap: 8px; }',
    '.vr-talk { flex: 1; border: none; border-radius: 10px; background: #4f46e5; color: #fff; padding: 12px; font-size: 14px; font-weight: 600; cursor: pointer; user-select: none; -webkit-user-select: none; touch-action: none; display: flex; align-items: center; justify-content: center; gap: 8px; }',
    '.vr-talk.recording { background: #dc2626; }',
    '.vr-talk:disabled { background: #b8b8cf; cursor: default; }',
    '.vr-talk svg { width: 17px; height: 17px; }',
    '.vr-textrow { flex: 1; display: none; gap: 8px; }',
    '.vr-textrow.on { display: flex; }',
    '.vr-textrow input { flex: 1; border: 1px solid #d6d6e4; border-radius: 10px; padding: 10px 12px; font-size: 14px; font-family: inherit; outline: none; }',
    '.vr-textrow input:focus { border-color: #4f46e5; }',
    '.vr-send { border: none; border-radius: 10px; background: #4f46e5; color: #fff; padding: 0 16px; font-size: 14px; font-weight: 600; cursor: pointer; }',
    '.vr-send:disabled { background: #b8b8cf; cursor: default; }',
  ].join('\n');

  var MIC_SVG =
    '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 14a3 3 0 0 0 3-3V5a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3z"/><path d="M19 11a7 7 0 0 1-14 0H3a9 9 0 0 0 8 8.94V23h2v-3.06A9 9 0 0 0 21 11h-2z"/></svg>';

  // ---- state (memory only; resets on reload) ----
  var history = [];          // [{role, content}, ...]
  var busy = false;
  var textMode = false;
  var greeted = false;
  var limitReached = false;
  var recorder = null;
  var chunks = [];
  var currentAudio = null;

  // ---- DOM (shadow root so host CSS can't interfere) ----
  var host = document.createElement('div');
  // 'open' keeps full style isolation (host CSS can't leak in) while letting
  // you inspect/debug the widget from devtools
  var shadow = host.attachShadow({ mode: 'open' });
  var style = document.createElement('style');
  style.textContent = CSS;
  shadow.appendChild(style);

  var root = document.createElement('div');
  root.className = 'vr-root';
  root.innerHTML =
    '<div class="vr-panel" part="panel">' +
    '  <div class="vr-header"><div><h3>Aviral’s receptionist</h3><small>Hold the button and speak</small></div>' +
    '    <button class="vr-close" aria-label="Close">×</button></div>' +
    '  <div class="vr-log" aria-live="polite"></div>' +
    '  <div class="vr-status"></div>' +
    '  <div class="vr-controls">' +
    '    <button class="vr-talk">' + MIC_SVG + '<span>Hold to talk</span></button>' +
    '    <div class="vr-textrow"><input type="text" placeholder="Type your message…" maxlength="500">' +
    '      <button class="vr-send">Send</button></div>' +
    '  </div>' +
    '</div>' +
    '<button class="vr-fab" aria-label="Talk to Aviral’s receptionist">' + MIC_SVG + '</button>';
  shadow.appendChild(root);

  var panel = root.querySelector('.vr-panel');
  var fab = root.querySelector('.vr-fab');
  var closeBtn = root.querySelector('.vr-close');
  var log = root.querySelector('.vr-log');
  var statusEl = root.querySelector('.vr-status');
  var talkBtn = root.querySelector('.vr-talk');
  var textRow = root.querySelector('.vr-textrow');
  var textInput = textRow.querySelector('input');
  var sendBtn = root.querySelector('.vr-send');

  function addMsg(kind, text) {
    var el = document.createElement('div');
    el.className = 'vr-msg ' + kind;
    el.textContent = text;
    log.appendChild(el);
    log.scrollTop = log.scrollHeight;
  }

  function setStatus(text, active) {
    statusEl.textContent = text || '';
    statusEl.className = 'vr-status' + (active ? ' active' : '');
  }

  function setBusy(b) {
    busy = b;
    talkBtn.disabled = b;
    sendBtn.disabled = b;
  }

  function enterTextMode(reason) {
    if (textMode) return;
    textMode = true;
    talkBtn.style.display = 'none';
    textRow.classList.add('on');
    if (reason) addMsg('note', reason);
  }

  function playBase64Mp3(b64, onDone) {
    stopAudio();
    currentAudio = new Audio('data:audio/mpeg;base64,' + b64);
    currentAudio.onended = function () { if (onDone) onDone(); };
    currentAudio.onerror = function () { if (onDone) onDone(); };
    currentAudio.play().catch(function () { if (onDone) onDone(); });
  }

  function stopAudio() {
    if (currentAudio) {
      currentAudio.pause();
      currentAudio = null;
    }
  }

  // ---- greeting (cached MP3 served by the backend; never generated per visitor) ----
  function greet() {
    if (greeted) return;
    greeted = true;
    addMsg('bot', GREETING_FALLBACK);
    setStatus('Speaking…', true);
    var audio = new Audio(BACKEND + '/greeting.mp3');
    audio.onended = function () { setStatus(''); };
    audio.onerror = function () { setStatus(''); };
    audio.play().catch(function () { setStatus(''); });
    currentAudio = audio;
  }

  // ---- turn plumbing ----
  function sendTurn(payload, shownText) {
    if (busy) return;
    setBusy(true);
    if (shownText) addMsg('user', shownText);
    setStatus('Processing…', true);
    payload.history = history.slice(-16);

    fetch(BACKEND + '/api/turn', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
      .then(function (res) {
        if (res.status === 429) throw new Error('rate');
        if (!res.ok) throw new Error('server');
        return res.json();
      })
      .then(function (data) {
        if (data.empty) {
          setBusy(false);
          setStatus('');
          addMsg('note', "Didn't catch that — try again.");
          return;
        }
        if (!shownText && data.transcript) addMsg('user', data.transcript);
        history.push({ role: 'user', content: data.transcript || shownText || '' });
        history.push({ role: 'assistant', content: data.reply });
        addMsg('bot', data.reply);
        if (data.saved) addMsg('note', 'Message saved ✓');
        if (data.limitReached && !limitReached) {
          limitReached = true;
          addMsg('note', 'Conversation limit reached — you can still leave a message.');
        }
        setStatus('Speaking…', true);
        playBase64Mp3(data.audio, function () {
          setStatus('');
        });
        setBusy(false);
      })
      .catch(function (err) {
        setBusy(false);
        setStatus('');
        addMsg('note', err.message === 'rate'
          ? 'Too many requests — please wait a few minutes.'
          : 'Something went wrong. Please try again.');
      });
  }

  // ---- voice: push-to-talk with MediaRecorder ----
  function pickMime() {
    var candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'];
    for (var i = 0; i < candidates.length; i++) {
      if (window.MediaRecorder && MediaRecorder.isTypeSupported(candidates[i])) return candidates[i];
    }
    return '';
  }

  function startRecording() {
    if (busy || textMode) return;
    stopAudio();
    setStatus('Requesting microphone…', true);
    // Some environments neither grant nor deny mic access — the promise just
    // hangs. Race a timeout so the widget falls back to text mode instead of
    // appearing dead.
    var timedOut = false;
    var timeout = new Promise(function (_, reject) {
      setTimeout(function () {
        timedOut = true;
        reject(new Error('mic-timeout'));
      }, 5000);
    });
    Promise.race([navigator.mediaDevices.getUserMedia({ audio: true }), timeout])
      .then(function (stream) {
        // permission may arrive after the timeout or after the button was
        // released — in either case don't start a recording nobody can stop
        if (timedOut || !pressing) {
          stream.getTracks().forEach(function (t) { t.stop(); });
          if (!timedOut) setStatus('');
          return;
        }
        chunks = [];
        var mime = pickMime();
        var rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
        recorder = rec;
        rec.ondataavailable = function (e) {
          if (e.data && e.data.size) chunks.push(e.data);
        };
        rec.onstop = function () {
          stream.getTracks().forEach(function (t) { t.stop(); });
          talkBtn.classList.remove('recording');
          var blob = new Blob(chunks, { type: rec.mimeType || 'audio/webm' });
          if (blob.size < 1000) {
            setStatus('');
            return; // too short to be speech
          }
          var reader = new FileReader();
          reader.onloadend = function () {
            var b64 = String(reader.result).split(',')[1];
            var fmt = (rec.mimeType || 'audio/webm').indexOf('mp4') !== -1 ? 'm4a' : 'webm';
            sendTurn({ audio: b64, format: fmt }, null);
          };
          reader.readAsDataURL(blob);
        };
        rec.start();
        talkBtn.classList.add('recording');
        setStatus('Listening… release to send', true);
      })
      .catch(function () {
        enterTextMode('Microphone unavailable — you can type instead. Replies are still spoken.');
      });
  }

  var pressing = false;
  function stopRecording() {
    pressing = false;
    if (recorder && recorder.state === 'recording') recorder.stop();
    recorder = null;
  }

  talkBtn.addEventListener('pointerdown', function (e) {
    e.preventDefault();
    pressing = true;
    startRecording();
  });
  talkBtn.addEventListener('pointerup', stopRecording);
  talkBtn.addEventListener('pointerleave', stopRecording);
  talkBtn.addEventListener('pointercancel', stopRecording);

  // ---- text fallback ----
  function sendText() {
    var value = textInput.value.trim();
    if (!value || busy) return;
    textInput.value = '';
    stopAudio();
    sendTurn({ text: value }, value);
  }
  sendBtn.addEventListener('click', sendText);
  textInput.addEventListener('keydown', function (e) {
    if (e.key === 'Enter') sendText();
  });

  // ---- open/close ----
  fab.addEventListener('click', function () {
    var open = panel.classList.toggle('open');
    if (open) {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !window.MediaRecorder) {
        enterTextMode('Voice input not supported here — you can type instead.');
      }
      greet();
      if (textMode) textInput.focus();
    } else {
      stopAudio();
      setStatus('');
    }
  });
  closeBtn.addEventListener('click', function () {
    panel.classList.remove('open');
    stopAudio();
    setStatus('');
  });

  function mount() { document.body.appendChild(host); }
  if (document.body) mount();
  else document.addEventListener('DOMContentLoaded', mount);
})();
