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
    document.getElementById('svX').onclick = cancel;
  }
  // mode: listen (green, pulsing = "I hear you now") | think (orange) | speak (blue) | info
  function show(mode, status, big, user) {
    ensureUI(); el.className = 'show ' + mode; sEl.textContent = status || ''; hEl.textContent = big || '';
    var u = user ? ('אמרת: ' + (user.length > 70 ? user.slice(0, 68) + '…' : user)) : ''; uEl.textContent = u; uEl.style.display = u ? '' : 'none';
  }
  function hide() { if (el) el.className = ''; }

  /* ---------- speaking: natural voice through bekalut, sentence by sentence; any failure -> device voice ---------- */
  var sabaAudio = null, sabaSeq = 0;
  function stopCloud() { sabaSeq++; try { if (sabaAudio) { sabaAudio.pause(); sabaAudio = null; } } catch (e) { } }
  function ttsUrl(t, p) { return HUB + '/tts?model=' + encodeURIComponent(p.cloudModel) + '&voice=' + encodeURIComponent(p.cloud) + '&text=' + encodeURIComponent(t); }
  function cloudSpeak(t, p, cb, fail) {
    stopCloud(); var my = sabaSeq, i = 0;
    var parts = (t.match(/[^.!?…]+[.!?…]*/g) || [t]).map(function (x) { return x.trim(); }).filter(Boolean);
    var auds = parts.map(function (x) { var a = new Audio(ttsUrl(x, p)); a.preload = 'auto'; return a; });
    function next() {
      if (my !== sabaSeq) return; if (i >= auds.length) { if (cb) cb(); return; }
      var a = auds[i], idx = i, settled = false; i++; sabaAudio = a;
      function bad() { if (settled || my !== sabaSeq) return; settled = true; try { a.pause(); } catch (e) { } sabaSeq++; fail(parts.slice(idx).join(' ')); }
      a.onended = function () { if (settled) return; settled = true; next(); }; a.onerror = bad;
      try { var pr = a.play(); if (pr && pr.catch) pr.catch(bad); } catch (e) { bad(); }
      setTimeout(function () { if (!settled && a.currentTime === 0 && a.readyState < 3) bad(); }, 5000);
    }
    next();
  }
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
  function speak(t, cb) { var p = sabaVP(); if (p.cloud && p.cloudModel && t) { cloudSpeak(t, p, cb, function (rest) { deviceSpeak(rest, cb); }); return; } deviceSpeak(t, cb); }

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
    rec = new SR(); rec.lang = 'he-IL'; rec.interimResults = true; rec.maxAlternatives = 1; rec.continuous = true;
    var base = heard;
    rec.onresult = function (e) {
      if (ep !== epoch || turnDone) return;
      var t = ''; for (var i = 0; i < e.results.length; i++) t += e.results[i][0].transcript;
      heard = (base ? base + ' ' : '') + t.trim();
      if (!meaningful(heard)) return;
      show('listen', 'שומע אותך…', heard);
      clearTimeout(silenceT); silenceT = setTimeout(function () { finishTurn(ep); }, SILENCE_MS);
    };
    rec.onerror = function () { };
    rec.onend = function () { // the browser stopped by itself: keep listening until a real pause or the no-speech limit
      if (ep !== epoch || turnDone || !active) return;
      if (meaningful(heard)) { clearTimeout(silenceT); silenceT = setTimeout(function () { finishTurn(ep); }, 700); }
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
  function userSaid(text) {
    // obvious one-word commands (stop / continue / louder...) are done instantly, without waiting for the AI
    var quick = null; try { quick = opts.quick ? opts.quick(text) : null; } catch (e) { }
    if (quick) { active = false; show('speak', '', quick, text); speak(quick); setTimeout(function () { if (!active) hide(); }, 2200); return; }
    var ep = epoch; convo.push({ role: 'user', content: text }); show('think', 'חושב…', '', text);
    askHub().then(function (a) { if (ep !== epoch) return; reply(text, a); }).catch(function () {
      if (ep !== epoch) return;
      var say = null; try { say = opts.offline ? opts.offline(text) : null; } catch (e) { }
      active = false; show('speak', '', say || 'אין חיבור כרגע', text); speak(say || 'אין חיבור כרגע'); setTimeout(function () { if (!active) hide(); }, 2600);
    });
  }
  function askHub() {
    var ctx = {}; try { ctx = opts.getContext ? opts.getContext() : {}; } catch (e) { }
    return fetch(HUB + '/brain', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ messages: convo, context: ctx }) }).then(function (r) { return r.json(); });
  }
  function reply(userText, a) {
    if (!a) { active = false; hide(); return; }
    convo.push({ role: 'assistant', content: a.say || '' });
    var finish = (a.done !== false), ep = epoch, nav = false;
    show('speak', '', a.say || '', userText);
    function act() { if (a.action && a.action !== 'none') { try { if (opts.run) opts.run(a); } catch (e) { } } }
    // actions that leave the page run only after he heard the answer; in-page actions run at once
    nav = /^(search|playRabbi|goHome)$/.test(a.action || '');
    // leaving the page: the new screen is the answer, so go right away instead of waiting for speech
    if (nav) { active = false; setTimeout(function () { if (ep === epoch) act(); }, 700); return; }
    act();
    speak(a.say || '', function () {
      if (ep !== epoch || !active) return;
      if (finish) { active = false; show('info', '', 'כדי לדבר שוב — לחץ על הכפתור 🎙️'); setTimeout(function () { if (!active) hide(); }, 2600); }
      else openMic();
    });
  }
  function cancel() { stopCloud(); epoch++; active = false; listening = false; turnDone = true; clearTimers(); try { if (rec) rec.abort(); } catch (e) { } if (NATIVE) { try { window.AndroidSpeech.stopListen(); window.AndroidSpeech.stopSpeak(); } catch (e) { } } try { speechSynthesis.cancel(); } catch (e) { } hide(); }

  window.SabaVoice = {
    supported: function () { return !!(SR || NATIVE); },
    isActive: function () { return active; },
    start: function (o) {
      opts = o || {};
      if (!SR && !NATIVE) { alert('זיהוי דיבור נתמך בדפדפן כרום או באפליקציה המותקנת.'); return; }
      if (active) { cancel(); return; }
      stopCloud(); epoch++; convo = []; active = true; openMic();
    },
    cancel: cancel
  };
})();
