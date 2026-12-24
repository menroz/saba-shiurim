/* SabaVoice — shared conversational voice engine (home + player).
   Usage: SabaVoice.start({ getContext:function(){return {...}}, run:function(action){ ... } });
   Call SabaVoice.cancel() whenever the user acts MANUALLY, so a late voice reply never double-fires. */
(function () {
  var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  var NATIVE = !!(window.AndroidSpeech && window.AndroidSpeech.available && window.AndroidSpeech.available());
  var HUB = 'https://saba-hub.men3535.workers.dev';
  function sabaVP(){var p={};try{p=JSON.parse(localStorage.getItem('sabaVoice')||'{}')||{};}catch(e){p={};}if(p.cloudModel===undefined){p.cloud='kepler';p.cloudModel='grok-tts';}return p;}
  (function(){try{var p=sabaVP(),A=window.AndroidSpeech;if(!A)return;if(p.name&&A.setVoice)A.setVoice(p.name);if(p.rate&&A.setRate)A.setRate(p.rate);if(p.pitch&&A.setPitch)A.setPitch(p.pitch);}catch(e){}})();
  var el, sEl, hEl, epoch = 0, active = false, listening = false, convo = [], rec = null, opts = {};

  function ensureUI() {
    if (el) return;
    var css = '#sv{position:fixed;z-index:99999;left:16px;bottom:16px;max-width:460px;background:rgba(10,14,20,.94);border:2px solid #C8862B;border-radius:22px;padding:16px 20px;display:none;flex-direction:row;align-items:center;gap:16px;color:#fff;box-shadow:0 10px 34px rgba(0,0,0,.6);font-family:Rubik,system-ui,Arial,sans-serif;direction:rtl}'
      + '#sv.show{display:flex}#sv .m{width:60px;height:60px;border-radius:50%;background:#C8862B;display:grid;place-items:center;flex:0 0 auto;animation:svp 1.4s infinite}'
      + '#sv .m svg{width:30px;height:30px;color:#fff}@keyframes svp{0%{box-shadow:0 0 0 0 rgba(200,134,43,.5)}100%{box-shadow:0 0 0 20px rgba(200,134,43,0)}}'
      + '#sv .tx{display:flex;flex-direction:column;gap:3px;min-width:0}#sv .st{font-size:17px;font-weight:700;color:#cfd8e3}#sv .hd{font-size:23px;font-weight:800;line-height:1.2;overflow-wrap:anywhere}'
      + '#sv .x{background:#333d4d;color:#fff;border:0;border-radius:12px;padding:9px 16px;font:inherit;font-size:16px;font-weight:700;cursor:pointer;flex:0 0 auto}';
    var st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);
    el = document.createElement('div'); el.id = 'sv';
    el.innerHTML = '<div class="m"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 1.8A3.2 3.2 0 0 0 8.8 5v6a3.2 3.2 0 0 0 6.4 0V5A3.2 3.2 0 0 0 12 1.8Z"/><path d="M5 10.5a7 7 0 0 0 14 0"/><path d="M12 17.5V21M8.5 21h7"/></svg></div>'
      + '<div class="tx"><div class="st" id="svSt">מקשיב…</div><div class="hd" id="svHd"></div></div>'
      + '<button class="x" id="svX">ביטול</button>';
    document.body.appendChild(el);
    sEl = document.getElementById('svSt'); hEl = document.getElementById('svHd');
    document.getElementById('svX').onclick = cancel;
  }
  function show(s, h) { ensureUI(); sEl.textContent = s; hEl.textContent = h || ''; el.classList.add('show'); }
  function hide() { if (el) el.classList.remove('show'); }

  var sabaAudio=null,sabaSeq=0;
  function sabaStopCloud(){sabaSeq++;try{if(sabaAudio){sabaAudio.pause();sabaAudio=null;}}catch(e){}}
  function sabaTtsUrl(t,p){return 'https://saba-hub.men3535.workers.dev/tts?model='+encodeURIComponent(p.cloudModel)+'&voice='+encodeURIComponent(p.cloud)+'&text='+encodeURIComponent(t);}
  // natural voice through bekalut: sentence by sentence (all prefetched), any failure -> device voice for the rest, silently
  function sabaCloudSpeak(t,p,cb,fail){
    sabaStopCloud();var my=sabaSeq,i=0;
    var parts=(t.match(/[^.!?…]+[.!?…]*/g)||[t]).map(function(x){return x.trim();}).filter(Boolean);
    var auds=parts.map(function(x){var a=new Audio(sabaTtsUrl(x,p));a.preload='auto';return a;});
    function next(){
      if(my!==sabaSeq)return; if(i>=auds.length){if(cb)cb();return;}
      var a=auds[i],idx=i,settled=false;i++;sabaAudio=a;
      function bad(){if(settled||my!==sabaSeq)return;settled=true;try{a.pause();}catch(e){}sabaSeq++;fail(parts.slice(idx).join(' '));}
      a.onended=function(){if(settled)return;settled=true;next();};a.onerror=bad;
      try{var pr=a.play();if(pr&&pr.catch)pr.catch(bad);}catch(e){bad();}
      setTimeout(function(){if(!settled&&a.currentTime===0&&a.readyState<3)bad();},6000);
    }
    next();
  }
  function speak(t,cb){var p=sabaVP();if(p.cloud&&p.cloudModel&&t){sabaCloudSpeak(t,p,cb,function(rest){deviceSpeak(rest,cb);});return;}deviceSpeak(t,cb);}
  function deviceSpeak(t, cb) {
    var fired = false; function go() { if (fired) return; fired = true; if (cb) cb(); }
    try {
      if (NATIVE) { if (t) window.AndroidSpeech.speak(t); setTimeout(go, Math.min(9000, t ? 1700 + t.length * 95 : 0)); return; }
      speechSynthesis.cancel(); if (!t) { go(); return; }
      var u = new SpeechSynthesisUtterance(t); u.lang = 'he-IL';
      var vp = sabaVP(); u.rate = vp.rate || 1; u.pitch = vp.pitch || 1; var vs = speechSynthesis.getVoices(), pick = null; for (var i = 0; i < vs.length; i++) { if (vp.name && vs[i].name === vp.name) { pick = vs[i]; break; } if (!pick && /^he|^iw/i.test(vs[i].lang)) pick = vs[i]; } if (pick) u.voice = pick;
      u.onend = go; u.onerror = go; speechSynthesis.speak(u); setTimeout(go, Math.min(9000, 1700 + t.length * 95));
    } catch (e) { go(); }
  }

  window.onNativeSpeech = function (text, isFinal) { if (!active && !listening) return; show('שמעתי:', text); if (isFinal && listening) { listening = false; userSaid(text); } };
  window.onNativeSpeechError = function () { listening = false; };

  function openMic() {
    if (!active) return;
    listening = true; show('מקשיב…', '');
    if (NATIVE) { try { window.AndroidSpeech.startListen(); } catch (e) { } return; }
    try { rec && rec.abort && rec.abort(); } catch (e) { }
    rec = new SR(); rec.lang = 'he-IL'; rec.interimResults = true; rec.maxAlternatives = 1; rec.continuous = false;
    var sent = false;
    rec.onresult = function (e) { var t = ''; for (var i = 0; i < e.results.length; i++) t += e.results[i][0].transcript; show('שמעתי:', t); if (e.results[e.results.length - 1].isFinal && !sent) { sent = true; userSaid(t); } };
    rec.onerror = function () { listening = false; };
    rec.onend = function () { listening = false; };
    try { rec.start(); } catch (e) { }
  }
  function userSaid(text) {
    listening = false; if (rec) { try { rec.stop(); } catch (e) { } } if (NATIVE) { try { window.AndroidSpeech.stopListen(); } catch (e) { } }
    var ep = epoch; convo.push({ role: 'user', content: text }); show('רגע…', text);
    askHub().then(function (a) { if (ep !== epoch) return; reply(text, a); }).catch(function () { if (ep === epoch) { show('אין חיבור כרגע', text); speak('אין חיבור כרגע'); setTimeout(hide, 2200); active = false; } });
  }
  function askHub() {
    var ctx = {}; try { ctx = opts.getContext ? opts.getContext() : {}; } catch (e) { }
    return fetch(HUB + '/brain', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ messages: convo, context: ctx }) }).then(function (r) { return r.json(); });
  }
  function reply(userText, a) {
    if (!a) { active = false; hide(); return; }
    convo.push({ role: 'assistant', content: a.say || '' });
    var handled = true;
    if (a.action && a.action !== 'none') { try { handled = opts.run ? opts.run(a) : false; } catch (e) { handled = false; } }
    show('אמרת: ' + userText, a.say || '');
    var finish = (a.done !== false);
    var ep = epoch;
    speak(a.say || '', function () { if (ep !== epoch || !active) return; if (finish) { active = false; show('לסיום', 'אם תרצה לדבר שוב — לחץ על הכפתור 🎙️'); setTimeout(hide, 3200); } else openMic(); });
  }
  function cancel() { sabaStopCloud(); epoch++; active = false; listening = false; try { if (rec) rec.abort(); } catch (e) { } if (NATIVE) { try { window.AndroidSpeech.stopListen(); window.AndroidSpeech.stopSpeak(); } catch (e) { } } try { speechSynthesis.cancel(); } catch (e) { } hide(); }

  window.SabaVoice = {
    supported: function () { return !!(SR || NATIVE); },
    start: function (o) {
      opts = o || {};
      if (!SR && !NATIVE) { alert('זיהוי דיבור נתמך בדפדפן כרום או באפליקציה המותקנת.'); return; }
      if (active || listening) { cancel(); return; }
      if (!NATIVE) { try { speechSynthesis.cancel(); var w = new SpeechSynthesisUtterance('.'); w.volume = 0.01; speechSynthesis.speak(w); } catch (e) { } }
      epoch++; convo = []; active = true; openMic();
    },
    cancel: cancel
  };
})();
