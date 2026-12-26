/* SabaVoice — the one conversational voice engine (home + player + results).
   SabaVoice.start({ getContext:fn, run:fn(action), offline:fn(text)->say|null })
   SabaVoice.cancel()  — call on any MANUAL action so a late voice reply never double-fires. */
(function () {
  var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  var NATIVE = !!(window.AndroidSpeech && window.AndroidSpeech.available && window.AndroidSpeech.available());
  var HUB = 'https://saba-hub.men3535.workers.dev';
  var SILENCE_MS = 1300;   // how long of a pause means "he finished the sentence"
  var NOSPEECH_MS = 9000;  // nothing heard at all -> close politely

  function sabaVP() { var p = {}; try { p = JSON.parse(localStorage.getItem('sabaVoice') || '{}') || {}; } catch (e) { p = {}; } if (p.cloudModel === undefined) { p.cloud = 'kepler'; p.cloudModel = 'grok-tts'; } return p; }
  (function () { try { var p = sabaVP(), A = window.AndroidSpeech; if (!A) return; if (p.name && A.setVoice) A.setVoice(p.name); if (p.rate && A.setRate) A.setRate(p.rate); if (p.pitch && A.setPitch) A.setPitch(p.pitch); } catch (e) { } })();

  var el, sEl, hEl, uEl, epoch = 0, active = false, listening = false, convo = [], rec = null, opts = {};
  var heard = '', silenceT = null, noSpeechT = null, turnDone = false;

  /* ---------- bubble (lives inside the scaled #app canvas, so it keeps the tablet proportion) ---------- */
  function ensureUI() {
    if (el) return;
    var host = document.getElementById('app'), inApp = !!host; if (!host) host = document.body;
    var css = '#sv{position:' + (inApp ? 'absolute' : 'fixed') + ';z-index:99999;left:1em;bottom:1em;max-width:22em;font-size:' + (inApp ? '30px' : '17px') + ';background:rgba(10,14,20,.95);border:.12em solid #C8862B;border-radius:1em;padding:.7em .9em;display:none;flex-direction:row;align-items:center;gap:.7em;color:#fff;box-shadow:0 .5em 1.6em rgba(0,0,0,.6);font-family:Rubik,system-ui,Arial,sans-serif;direction:rtl}'
      + '#sv.show{display:flex}#sv .m{width:2.6em;height:2.6em;border-radius:50%;background:#C8862B;display:grid;place-items:center;flex:0 0 auto}'
      + '#sv .m svg{width:1.3em;height:1.3em;color:#fff}@keyframes svp{0%{box-shadow:0 0 0 0 rgba(46,160,90,.6)}100%{box-shadow:0 0 0 .9em rgba(46,160,90,0)}}'
      + '#sv.listen{border-color:#2ea05a}#sv.listen .m{background:#2ea05a;animation:svp 1.2s infinite}'
      + '#sv.think{border-color:#C8862B}#sv.think .m{background:#C8862B;opacity:.75}'
      + '#sv.speak{border-color:#1E5A9C}#sv.speak .m{background:#1E5A9C}'
      + '#sv .tx{display:flex;flex-direction:column;gap:.1em;min-width:0}#sv .st{font-size:.72em;font-weight:700;color:#cfd8e3}#sv .hd{font-size:1em;font-weight:800;line-height:1.2;overflow-wrap:anywhere}#sv .us{font-size:.62em;color:#9aa6b6}'
      + '#sv .x{background:#333d4d;color:#fff;border:0;border-radius:.6em;padding:.5em .8em;font:inherit;font-size:.72em;font-weight:700;cursor:pointer;flex:0 0 auto}';
    var st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);
    el = document.createElement('div'); el.id = 'sv';
    el.innerHTML = '<div class="m"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 1.8A3.2 3.2 0 0 0 8.8 5v6a3.2 3.2 0 0 0 6.4 0V5A3.2 3.2 0 0 0 12 1.8Z"/><path d="M5 10.5a7 7 0 0 0 14 0"/><path d="M12 17.5V21M8.5 21h7"/></svg></div>'
      + '<div class="tx"><div class="us" id="svUs"></div><div class="st" id="svSt"></div><div class="hd" id="svHd"></div></div>'
      + '<button class="x" id="svX">ביטול</button>';
    host.appendChild(el);
    sEl = document.getElementById('svSt'); hEl = document.getElementById('svHd'); uEl = document.getElementById('svUs');
    document.getElementById('svX').onclick = function (e) { e.stopPropagation(); cancel(); };
    el.onclick = function () { if (active && !listening) interrupt(); };
  }
  // mode: listen (green, pulsing = "I hear you now") | think (orange) | speak (blue) | info
  function show(mode, status, big, user) {
    ensureUI(); el.className = 'show ' + mode; sEl.textContent = status || ''; hEl.textContent = big || '';
    var u = user ? ('אמרת: ' + (user.length > 70 ? user.slice(0, 68) + '…' : user)) : ''; uEl.textContent = u; uEl.style.display = u ? '' : 'none';
  }
  function hide() { if (el) el.className = ''; }

  /* ---------- settings from the hub (chosen in the admin panel, apply to every device) ---------- */
  var S = {};
  try { fetch(HUB + '/settings/get').then(function (r) { return r.json(); }).then(function (d) { S = d || {}; }).catch(function () { }); } catch (e) { }
  function engine() { try { var l = localStorage.getItem('sabaEngine'); if (l) return l; } catch (e) { } return S.engine || 'stream'; }
  // which natural voice to use: hub setting first, then this device's own choice, default Grok Kepler. null = device voice only
  function voiceCfg() {
    if (S.ttsModel === 'device') return null;
    if (S.ttsModel && S.ttsVoice) return { cloudModel: S.ttsModel, cloud: S.ttsVoice };
    var p = sabaVP(); return (p.cloud && p.cloudModel) ? p : null;
  }

  /* ---------- speaking: sentence after sentence, one sentence fetched ahead, played in order.
     A sentence that fails or does not start within 4 seconds -> the device voice takes over, silently. ---------- */
  var sabaAudio = null, sabaSeq = 0, START_MS = 4000;
  function stopCloud() { sabaSeq++; try { if (sabaAudio) { sabaAudio.pause(); sabaAudio = null; } } catch (e) { } }
  function ttsUrl(t, p) { return HUB + '/tts?model=' + encodeURIComponent(p.cloudModel) + '&voice=' + encodeURIComponent(p.cloud) + '&text=' + encodeURIComponent(t.slice(0, 600)); }
  function deviceSpeak(t, cb) {
    var fired = false; function go() { if (fired) return; fired = true; if (cb) cb(); }
    try {
      if (NATIVE) { if (t) window.AndroidSpeech.speak(t); setTimeout(go, Math.min(9000, t ? 1700 + t.length * 95 : 0)); return; }
      speechSynthesis.cancel(); if (!t) { go(); return; }
      var u = new SpeechSynthesisUtterance(t); u.lang = 'he-IL';
      var vp = sabaVP(); u.rate = vp.rate || 1; u.pitch = vp.pitch || 1; var vs = speechSynthesis.getVoices(), pick = null;
      for (var i = 0; i < vs.length; i++) { if (vp.name && vs[i].name === vp.name) { pick = vs[i]; break; } if (!pick && /^he|^iw/i.test(vs[i].lang)) pick = vs[i]; } if (pick) u.voice = pick;
      u.onend = go; u.onerror = go; speechSynthesis.speak(u); setTimeout(go, Math.min(9000, 1700 + t.length * 95));
    } catch (e) { go(); }
  }
  function Speaker(onFirstSound) {
    stopCloud();
    var q = [], auds = [], i = 0, my = sabaSeq, closed = false, playing = false, cfg = voiceCfg(), mode = cfg ? 'cloud' : 'device', doneCb = null, first = false;
    function mark(kind) { if (!first) { first = true; if (onFirstSound) onFirstSound(kind); } }
    function prefetch(k) { if (mode !== 'cloud' || k >= q.length || auds[k]) return; var a = new Audio(ttsUrl(q[k], cfg)); a.preload = 'auto'; try { a.load(); } catch (e) { } auds[k] = a; }
    function pump() {
      if (my !== sabaSeq || playing) return;
      if (i >= q.length) { if (closed && doneCb) { var c = doneCb; doneCb = null; c(); } return; }
      playing = true; var k = i, text = q[k];
      function nextOk() { playing = false; i = k + 1; pump(); }
      if (mode === 'device') { mark('device'); deviceSpeak(text, function () { if (my === sabaSeq) nextOk(); }); return; }
      prefetch(k); prefetch(k + 1);   // exactly one sentence ahead
      var a = auds[k], settled = false; sabaAudio = a;
      function bad() { if (settled || my !== sabaSeq) return; settled = true; try { a.pause(); } catch (e) { } mode = 'device'; playing = false; pump(); }
      a.onplaying = function () { mark('cloud'); };
      a.onended = function () { if (settled || my !== sabaSeq) return; settled = true; nextOk(); };
      a.onerror = bad;
      try { var pr = a.play(); if (pr && pr.catch) pr.catch(bad); } catch (e) { bad(); }
      setTimeout(function () { if (!settled && a.currentTime === 0) bad(); }, START_MS);
    }
    return {
      add: function (t) { t = (t || '').trim(); if (!t || my !== sabaSeq) return; q.push(t); if (q.length - 1 <= i + 1) prefetch(q.length - 1); pump(); },
      end: function (cb) { closed = true; doneCb = cb || null; pump(); },
      mode: function () { return mode; }
    };
  }
  function sentences(t) { return ((t || '').match(/[^.!?…\n]+[.!?…]*/g) || []).map(function (x) { return x.trim(); }).filter(Boolean); }
  function speak(t, cb) { var sp = Speaker(); sentences(t).forEach(function (x) { sp.add(x); }); sp.end(cb); }

  /* ---------- listening: wait for a real pause before deciding the sentence is over ---------- */
  function meaningful(t) { return (t || '').replace(/[\s.,!?…:;״"'׳\-–]/g, '').length > 0; }
  function clearTimers() { clearTimeout(silenceT); clearTimeout(noSpeechT); silenceT = noSpeechT = null; }
  function openMic() {
    if (!active) return;
    heard = ''; turnDone = false; listening = true; clearTimers();
    show('listen', 'מקשיב לך… דבר עכשיו', '');
    var ep = epoch;
    noSpeechT = setTimeout(function () { if (ep !== epoch || turnDone || meaningful(heard)) return; endQuiet(); }, NOSPEECH_MS);
    if (NATIVE) { try { window.AndroidSpeech.startListen(); } catch (e) { } return; }
    startRec(ep);
  }
  function startRec(ep) {
    try { rec && rec.abort && rec.abort(); } catch (e) { }
    rec = new SR(); rec.lang = 'he-IL'; rec.interimResults = true; rec.maxAlternatives = 1;
    rec.continuous = !/Android/i.test(navigator.userAgent); // Chrome on Android repeats phrases in continuous mode; there we restart after each phrase
    var base = heard;
    rec.onresult = function (e) {
      if (ep !== epoch || turnDone) return;
      var t = '';
      for (var i = 0; i < e.results.length; i++) { // a result that repeats the previous text replaces it instead of being added
        var x = (e.results[i][0].transcript || '').trim(); if (!x) continue;
        if (x.indexOf(t) === 0) t = x; else if (t.indexOf(x) !== 0) t += ' ' + x;
      }
      heard = (base ? base + ' ' : '') + t.trim();
      if (!meaningful(heard)) return;
      show('listen', 'שומע אותך…', heard);
      clearTimeout(silenceT); silenceT = setTimeout(function () { finishTurn(ep); }, SILENCE_MS);
    };
    rec.onerror = function (e) {
      var c = (e && e.error) || ''; if (ep !== epoch || turnDone) return;
      if (c === 'not-allowed' || c === 'service-not-allowed' || c === 'audio-capture') micFail(c, 'אין גישה למיקרופון', 'צריך לאשר מיקרופון בהגדרות');
      else if (c === 'network') micFail(c, 'אין חיבור', 'האינטרנט חלש, נסו שוב בעוד רגע');
    };
    rec.onend = function () { // the browser stopped by itself: keep listening until a real pause or the no-speech limit
      if (ep !== epoch || turnDone || !active) return;
      if (meaningful(heard)) { clearTimeout(silenceT); silenceT = setTimeout(function () { finishTurn(ep); }, 900); }
      setTimeout(function () { if (ep === epoch && !turnDone && active) startRec(ep); }, 150);
    };
    try { rec.start(); } catch (e) { }
  }
  function finishTurn(ep) {
    if (ep !== epoch || turnDone) return;
    if (!meaningful(heard)) return;
    turnDone = true; clearTimers(); listening = false;
    try { if (rec) rec.abort(); } catch (e) { }
    userSaid(heard.trim());
  }
  function micFail(code, title, msg) {
    turnDone = true; clearTimers(); listening = false; active = false; show('info', title, msg);
    sendMetrics({ err: 'mic:' + code, screen: getCtx().screen || '' }); setTimeout(function () { if (!active) hide(); }, 4500);
  }
  // pressing the mic (or the bubble) while the assistant talks: he goes quiet and listens, the conversation continues
  function interrupt() {
    epoch++; stopCloud(); try { speechSynthesis.cancel(); } catch (e) { } if (NATIVE) { try { window.AndroidSpeech.stopSpeak(); } catch (e) { } }
    openMic();
  }
  function endQuiet() { turnDone = true; clearTimers(); listening = false; active = false; try { if (rec) rec.abort(); } catch (e) { } if (NATIVE) { try { window.AndroidSpeech.stopListen(); } catch (e) { } } show('info', 'לא שמעתי', 'כדי לדבר — לחץ שוב על הכפתור 🎙️'); setTimeout(function () { if (!active) hide(); }, 3000); }

  window.onNativeSpeech = function (text, isFinal) {
    if (!active || turnDone) return;
    if (meaningful(text)) { heard = text; show('listen', 'שומע אותך…', text); }
    if (!isFinal) return;
    if (!meaningful(heard)) { try { window.AndroidSpeech.startListen(); } catch (e) { } return; } // noise only: keep listening
    turnDone = true; clearTimers(); listening = false; userSaid(heard.trim());
  };
  window.onNativeSpeechError = function () { if (active && !turnDone) { try { window.AndroidSpeech.startListen(); } catch (e) { } } };

  /* ---------- the conversation ---------- */
  var FALLBACK_MODEL = 'gpt-5.4-mini';
  function getCtx() { var c = {}; try { c = opts.getContext ? opts.getContext() : {}; } catch (e) { } return c || {}; }
  function sendMetrics(m) {
    try {
      var v = voiceCfg(); m.voice = v ? v.cloud : 'device'; m.ttsModel = v ? v.cloudModel : 'device'; m.device = NATIVE ? 'app' : 'web';
      fetch(HUB + '/metrics', { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(m) }).catch(function () { });
    } catch (e) { }
  }
  function warm() { if (engine() !== 'classic') { try { fetch(HUB + '/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"warm":true}' }).catch(function () { }); } catch (e) { } } }
  function userSaid(text) {
    // obvious one-word commands (stop / continue / louder...) are done instantly, without waiting for the AI
    var quick = null; try { quick = opts.quick ? opts.quick(text) : null; } catch (e) { }
    if (quick) { active = false; show('speak', '', quick, text); speak(quick); setTimeout(function () { if (!active) hide(); }, 2200); return; }
    convo.push({ role: 'user', content: text }); show('think', 'חושב…', '', text);
    if (engine() === 'classic') { classicTurn(text); return; }
    streamTurn(text, null, false);
  }
  function failTurn(text) {
    var say = null; try { say = opts.offline ? opts.offline(text) : null; } catch (e) { }
    active = false; show('speak', '', say || 'אין חיבור כרגע', text); speak(say || 'אין חיבור כרגע'); setTimeout(function () { if (!active) hide(); }, 2600);
  }
  function runAct(a) { if (a && a.action && a.action !== 'none') { try { if (opts.run) opts.run(a); } catch (e) { } } }
  function closeTurn(a, ep) {   // after the last sentence was spoken
    if (ep !== epoch || !active) return;
    if (a.done !== false) { active = false; show('info', '', 'כדי לדבר שוב — לחץ על הכפתור 🎙️'); setTimeout(function () { if (!active) hide(); }, 2600); }
    else openMic();
  }

  // ---- streaming turn: text shows while it arrives; each finished sentence is spoken at once ----
  function streamTurn(text, modelOverride, retried) {
    var ep = epoch, t0 = performance.now(), ctx = getCtx(), m = { screen: ctx.screen || '' }, full = '', spoken = 0, ended = false, finished = false;
    var sp = Speaker(function (kind) { m.ttfa = Math.round(performance.now() - t0); m.speech = kind; });
    var body = { messages: convo, context: ctx }; if (modelOverride) body.model = modelOverride;
    function again(why) {
      if (ep !== epoch) return;
      stopCloud();
      if (!retried) { streamTurn(text, FALLBACK_MODEL, true); return; }   // one more try with the default model
      m.err = String(why || 'fail').slice(0, 60); sendMetrics(m); failTurn(text);
    }
    function feed() {
      var cutAt = full.indexOf('@@'), say = cutAt >= 0 ? full.slice(0, cutAt) : full, final = ended || cutAt >= 0;
      var shown = say.replace(/@+$/, '').trim(); if (shown) show('speak', '', shown, text);
      var rest = say.slice(spoken), rx = /[.!?…]+\s|\n/g, mm, cut = -1;
      while ((mm = rx.exec(rest))) cut = mm.index + mm[0].length;
      if (final) cut = rest.length;
      // a long sentence with no full stop yet: start speaking at the last comma so sound begins sooner
      else if (cut < 0 && rest.length > 48) { var cm = rest.lastIndexOf(', '); if (cm > 24) cut = cm + 2; }
      if (cut > 0) { spoken += cut; sentences(rest.slice(0, cut).replace(/@+$/, '')).forEach(function (x) { sp.add(x); }); }
    }
    function finish() {
      if (finished || ep !== epoch) return; finished = true;
      var cutAt = full.indexOf('@@'), say = (cutAt >= 0 ? full.slice(0, cutAt) : full).trim(), a = { action: null, done: true };
      if (cutAt >= 0) { try { a = JSON.parse(full.slice(cutAt + 2).trim().replace(/^`+(json)?|`+$/g, '').trim()); } catch (e) { } }
      else if (say.charAt(0) === '{') { try { var o = JSON.parse(say); a = o; say = o.say || ''; sentences(say).forEach(function (x) { sp.add(x); }); show('speak', '', say, text); } catch (e) { } }
      if (!say && !(a && a.action)) { again('empty'); return; }
      m.done = Math.round(performance.now() - t0); m.chars = say.length;
      convo.push({ role: 'assistant', content: say });
      if (/^(search|playRabbi|goHome)$/.test(a.action || '')) {   // leaving the page: go right away, the new screen is the answer
        active = false; sendMetrics(m); setTimeout(function () { if (ep === epoch) runAct(a); }, 700); return;
      }
      runAct(a);
      sp.end(function () { sendMetrics(m); closeTurn(a, ep); });
    }
    setTimeout(function () { if (ep === epoch && !finished && m.ttft === undefined) show('think', 'החיבור איטי, עוד רגע…', '', text); }, 3500);
    fetch(HUB + '/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(function (r) {
      if (!r.ok || !r.body) throw new Error('http ' + r.status);
      m.hdr = Math.round(performance.now() - t0); m.prep = +r.headers.get('X-Saba-Prep') || 0; m.up = +r.headers.get('X-Saba-Up') || 0;
      m.lane = r.headers.get('X-BK-Lane') || ''; m.model = r.headers.get('X-Saba-Model') || ''; m.fallback = r.headers.get('X-Saba-Fallback') === '1' || !!retried;
      var rd = r.body.getReader(), dec = new TextDecoder(), buf = '';
      function read() {
        return rd.read().then(function (x) {
          if (ep !== epoch) { try { rd.cancel(); } catch (e) { } return; }
          if (!x.done) {
            buf += dec.decode(x.value, { stream: true }); var lines = buf.split('\n'); buf = lines.pop();
            lines.forEach(function (l) {
              l = l.trim(); if (l.indexOf('data:') !== 0) return; var d = l.slice(5).trim();
              if (d === '[DONE]') { ended = true; return; }
              try { var j = JSON.parse(d), c = j.choices && j.choices[0] && j.choices[0].delta && j.choices[0].delta.content; if (c) { if (m.ttft === undefined) m.ttft = Math.round(performance.now() - t0); full += c; } } catch (e) { }
            });
          } else ended = true;
          feed();
          if (ended) { finish(); return; }
          return read();
        });
      }
      return read();
    }).catch(function (e) { if (finished) return; again(e && e.message); });
  }

  // ---- classic turn (the previous engine, kept as a way back): one JSON answer, no streaming ----
  function classicTurn(text) {
    var ep = epoch;
    fetch(HUB + '/brain', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ messages: convo, context: getCtx() }) }).then(function (r) { return r.json(); }).then(function (a) {
      if (ep !== epoch) return; if (!a) { failTurn(text); return; }
      convo.push({ role: 'assistant', content: a.say || '' }); show('speak', '', a.say || '', text);
      if (/^(search|playRabbi|goHome)$/.test(a.action || '')) { active = false; setTimeout(function () { if (ep === epoch) runAct(a); }, 700); return; }
      runAct(a); speak(a.say || '', function () { closeTurn(a, ep); });
    }).catch(function () { if (ep === epoch) failTurn(text); });
  }
  function cancel() { stopCloud(); epoch++; active = false; listening = false; turnDone = true; clearTimers(); try { if (rec) rec.abort(); } catch (e) { } if (NATIVE) { try { window.AndroidSpeech.stopListen(); window.AndroidSpeech.stopSpeak(); } catch (e) { } } try { speechSynthesis.cancel(); } catch (e) { } hide(); }

  window.SabaVoice = {
    supported: function () { return !!(SR || NATIVE); },
    isActive: function () { return active; },
    start: function (o) {
      opts = o || {};
      if (!SR && !NATIVE) { alert('זיהוי דיבור נתמך בדפדפן כרום או באפליקציה המותקנת.'); return; }
      if (active) { if (listening) cancel(); else interrupt(); return; }
      stopCloud(); epoch++; convo = []; active = true; warm(); openMic();
    },
    cancel: cancel
  };
})();
