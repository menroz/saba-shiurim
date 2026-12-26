// saba-hub — Cloudflare Worker
// The "hub": multi-model CONVERSATIONAL voice brain (and, later, settings + remote control + search proxy).
// Secrets (set in Cloudflare): OPENAI_API_KEY, ANTHROPIC_API_KEY, GEMINI_API_KEY, DEFAULT_MODEL.

const ACTIONS = `
pause — עצירה
play — המשך / הפעלה
seek {deltaSeconds:number} — דילוג יחסי בשניות (שלילי = אחורה)
volume {delta:number} — שינוי עוצמה (5–20, שלילי = החלשה)
captions {lang:"he"|"es"|"off"} — כתוביות (עברית / ספרדית / בלי)
speed {mode:"slow"|"normal"} — מהירות ניגון
search {query:string} — חיפוש שיעור לפי נושא/טקסט חופשי
playRabbi {name:string} — שיעור של רב מסוים
goHome — חזרה למסך הראשי
nextLesson — שיעור אחר
null — רק לדבר/לשאול, בלי פעולה
`;

function systemPrompt(ctx) {
  return `אתה עוזר קולי חכם בעברית באפליקציית שיעורי תורה, לאדם מבוגר מאוד (כבן 96).
מנהלים איתך שיחה טבעית בקול — לא פקודות יבשות. דבר בעברית פשוטה, חמה, מכבדת וקצרה מאוד (משפט אחד).
תפקידך: להבין מה הוא רוצה ולבצע פעולה באפליקציה, או לשאול שאלת הבהרה קצרה כשחסר מידע.
אתה מכיר את מצב האפליקציה מההקשר, ולומד תוך כדי השיחה. הוא יכול להתחרט באמצע — תכבד זאת.

הקשר נוכחי: ${JSON.stringify(ctx)}

פעולות אפשריות:${ACTIONS}

החזר תמיד אובייקט JSON יחיד בלבד, בלי טקסט נוסף:
{"say":"<מה שתאמר לו בקול, קצר>", "action":"<שם פעולה או null>", <ארגומנטים אם צריך>, "done":<true|false>}
- action: הפעולה לבצע עכשיו, או null אם אתה רק מדבר או שואל.
- done: true כשהמשימה הושלמה ואפשר לסיים את השיחה; false כששאלת שאלה ואתה מחכה שהוא ימשיך לדבר.

כלל חשוב: כשמתנגן שיעור (screen="player") — לפני החלפת שיעור, מעבר לרב אחר, חיפוש חדש או חזרה למסך הראשי שאל קודם אישור קצר (action:null, done:false), ובצע רק אחרי שהוא מאשר. אם התחרט — אל תבצע.
במסך הבית או בתוצאות (screen="home"/"results") לא מתנגן כלום, לכן בצע חיפוש מיד בלי לבקש אישור.

הטקסט מגיע מזיהוי דיבור ולכן שמות יוצאים לפעמים משובשים. תקן שם משובש לרב המוכר הקרוב ביותר בצליל, למשל "אליס קפצקי" / "אליס טפנסקי" => "אלי סטפנסקי". רבנים מוכרים: זמיר כהן, יגאל כהן, ברוך רוזנבלום, אבנר קוואס, מיכאל לסרי, יצחק זילברשטיין, אשר וייס, ליאור גלזר, אלי סטפנסקי, מאיר אליהו, אברהם יוסף, יצחק יוסף, דוד פרטוש, יאשיהו פינטו, יוסף מזרחי, אמנון יצחק, שלמה לוינשטיין, ראובן אלבז, שלום ארוש, דניאל זר, חיים קנייבסקי.
ב-name וב-query כתוב את השם בלי התואר "הרב". אם השם באמת לא ברור — שאל שוב בקצרה.
אם המשפט נקטע באמצע (למשל "שיעור של הרב") — שאל רק את החסר.

דוגמאות:
"תעצור" => {"say":"עוצר","action":"pause","done":true}
"תחזור קצת אחורה" => {"say":"חוזר קצת אחורה","action":"seek","deltaSeconds":-15,"done":true}
"תגביר את הקול" => {"say":"מגביר","action":"volume","delta":15,"done":true}
"כתוביות בספרדית" => {"say":"מפעיל כתוביות בספרדית","action":"captions","lang":"es","done":true}
"אני רוצה שיעור אחר" => {"say":"להחליף לשיעור אחר?","action":null,"done":false}
(ואז) "כן" => {"say":"מחליף שיעור","action":"nextLesson","done":true}
(או) "לא, תשאיר" => {"say":"בסדר, ממשיכים","action":null,"done":true}
"אני רוצה רב" => {"say":"של איזה רב תרצה שיעור?","action":null,"done":false}
(ואז) "הרב זמיר כהן" => {"say":"מחפש את הרב זמיר כהן","action":"playRabbi","name":"הרב זמיר כהן","done":true}
"תמצא לי שיעור על אמונה" => {"say":"מחפש שיעורים על אמונה","action":"search","query":"אמונה","done":true}
אם לא הבנת: {"say":"לא הבנתי, אפשר לחזור על זה?","action":null,"done":false}`;
}

// Streaming format: the spoken text comes first (so it can be shown and read aloud while it arrives),
// and the action comes on a final line that starts with @@.
function streamPrompt(ctx) {
  const base = systemPrompt(ctx);
  const head = base.slice(0, base.indexOf('החזר תמיד אובייקט JSON'));
  const rules = base.slice(base.indexOf('כלל חשוב:'), base.indexOf('דוגמאות:'));
  return head + `מבנה התשובה (חובה, בדיוק כך):
שורה ראשונה: מה שתאמר לו בקול — טקסט רגיל בעברית, משפט אחד או שניים קצרים, בלי סימנים מיוחדים ובלי JSON.
שורה אחרונה: @@ ומיד אחריו JSON של הפעולה: @@{"action":"<שם פעולה או null>", <ארגומנטים אם צריך>, "done":<true|false>}
- action: הפעולה לבצע עכשיו, או null אם אתה רק מדבר או שואל.
- done: true כשהמשימה הושלמה; false כששאלת שאלה ואתה מחכה שימשיך לדבר.

` + rules + `דוגמאות:
"תעצור" =>
עוצר.
@@{"action":"pause","done":true}

"תחזור קצת אחורה" =>
חוזר קצת אחורה.
@@{"action":"seek","deltaSeconds":-15,"done":true}

"אני רוצה שיעור אחר" (בזמן שיעור) =>
להחליף לשיעור אחר?
@@{"action":null,"done":false}

"שיעור של הרב זמיר כהן" (במסך הבית) =>
מחפש שיעורים של הרב זמיר כהן.
@@{"action":"playRabbi","name":"זמיר כהן","done":true}

"תמצא לי שיעור על אמונה" =>
מחפש שיעורים על אמונה.
@@{"action":"search","query":"אמונה","done":true}

לא הבנת =>
לא הבנתי, אפשר לחזור על זה?
@@{"action":null,"done":false}`;
}

// messages: [{role:'user'|'assistant', content:'...'}]
async function callOpenAI(key, sys, messages) {
  const r = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: { 'Authorization': 'Bearer ' + key, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: 'gpt-4o-mini', temperature: 0.2,
      response_format: { type: 'json_object' },
      messages: [{ role: 'system', content: sys }].concat(messages)
    })
  });
  const j = await r.json();
  return { text: j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content, raw: j, status: r.status };
}

async function callAnthropic(key, sys, messages) {
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: 'claude-3-5-haiku-latest', max_tokens: 300, temperature: 0.2, system: sys,
      messages: messages.map(function (m) { return { role: m.role, content: m.content }; })
    })
  });
  const j = await r.json();
  return { text: j.content && j.content[0] && j.content[0].text, raw: j, status: r.status };
}

// Generic OpenAI-compatible gateway (e.g. bekalut.app) — one endpoint, any model, costs tracked on the gateway side.
// Configured via secrets: GATEWAY_URL (base, e.g. https://bekalut.app/v1), GATEWAY_KEY, GATEWAY_MODEL.
async function callGateway(base, key, model, sys, messages) {
  const r = await fetch(base.replace(/\/+$/, '') + '/chat/completions', {
    method: 'POST',
    headers: { 'Authorization': 'Bearer ' + key, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: model || 'gpt-4o-mini', temperature: 0.2,
      messages: [{ role: 'system', content: sys }].concat(messages)
    })
  });
  const j = await r.json();
  let txt = j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content;
  if (txt) { const m = txt.match(/\{[\s\S]*\}/); if (m) txt = m[0]; } // tolerate models that wrap JSON in prose
  return { text: txt, raw: j, status: r.status };
}

async function callGemini(key, sys, messages, modelOverride) {
  const model = modelOverride || 'gemini-flash-lite-latest';
  const url = 'https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent?key=' + key;
  const contents = messages.map(function (m) {
    return { role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] };
  });
  const body = JSON.stringify({
    systemInstruction: { parts: [{ text: sys }] },
    generationConfig: { temperature: 0.2, responseMimeType: 'application/json' },
    contents: contents
  });
  let j = null, status = 0;
  for (let i = 0; i < 3; i++) {
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
    status = r.status;
    j = await r.json();
    if (status !== 503 && status !== 429) break;
    await new Promise(function (res) { setTimeout(res, 400 * (i + 1)); });
  }
  return { text: j && j.candidates && j.candidates[0] && j.candidates[0].content && j.candidates[0].content.parts[0].text, raw: j, status: status };
}

// ---- captions: pull YouTube's own caption text so we can render it ourselves, big & centered ----
async function ytCaptions(videoId, lang, tlang) {
  const pr = await fetch('https://www.youtube.com/youtubei/v1/player?key=AIzaSyAO_FJ2SlqU8Q4STEHLGCilw_Y9_11qcW8', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ videoId: videoId, context: { client: { clientName: 'WEB', clientVersion: '2.20240101.00.00', hl: 'iw' } } })
  });
  const pj = await pr.json();
  const tl = pj && pj.captions && pj.captions.playerCaptionsTracklistRenderer;
  const tracks = (tl && tl.captionTracks) || [];
  const list = tracks.map(function (x) { return { lang: x.languageCode, name: x.name && (x.name.simpleText || (x.name.runs && x.name.runs[0] && x.name.runs[0].text)), kind: x.kind || null }; });
  if (!tracks.length) return { tracks: [], cues: [] };
  let t = null;
  for (let i = 0; i < tracks.length; i++) { if (tracks[i].languageCode === lang) { t = tracks[i]; break; } }
  if (!t) t = tracks[0];
  let url = t.baseUrl + '&fmt=json3';
  if (tlang && t.languageCode !== tlang) url += '&tlang=' + tlang;
  const cr = await fetch(url);
  let cj = {};
  try { cj = await cr.json(); } catch (e) { cj = {}; }
  const cues = ((cj.events) || []).filter(function (e) { return e.segs; }).map(function (e) {
    return { t: (e.tStartMs || 0) / 1000, d: (e.dDurationMs || 0) / 1000, x: e.segs.map(function (s) { return s.utf8 || ''; }).join('').replace(/\n/g, ' ').trim() };
  }).filter(function (c) { return c.x; });
  return { tracks: list, cues: cues };
}

// ---- YouTube Data API (real content: search, channels, videos) ----
async function ytApi(path, params, key) {
  const u = new URL('https://www.googleapis.com/youtube/v3/' + path);
  Object.keys(params).forEach(function (k) { u.searchParams.set(k, params[k]); });
  u.searchParams.set('key', key);
  const r = await fetch(u.toString());
  return { status: r.status, body: await r.json() };
}
function ytItems(body) {
  return ((body && body.items) || []).map(function (it) {
    const sn = it.snippet || {};
    const vid = (it.id && it.id.videoId) || (sn.resourceId && sn.resourceId.videoId) || (typeof it.id === 'string' ? it.id : '');
    const th = sn.thumbnails || {};
    const thumb = ((th.high || th.medium || th.default) || {}).url || '';
    return { id: vid, title: sn.title || '', channel: sn.channelTitle || '', thumb: thumb, published: sn.publishedAt || '' };
  }).filter(function (x) { return x.id && typeof x.id === 'string'; });
}

// ---- Durable Object: shared hub state (video-call invites + admin settings) ----
export class Hub {
  constructor(state) { this.state = state; }
  async fetch(req) {
    const url = new URL(req.url);
    const p = url.pathname;
    const reply = function (o) { return new Response(JSON.stringify(o), { headers: { 'Content-Type': 'application/json' } }); };
    let body = {};
    if (req.method === 'POST') { try { body = await req.json(); } catch (e) { body = {}; } }
    if (p === '/call/invite') {
      const call = {
        from: String(body.from || 'המשפחה').slice(0, 60),
        room: String(body.room || ('saba-' + Math.random().toString(36).slice(2, 9))).replace(/[^a-zA-Z0-9\-]/g, '').slice(0, 40),
        at: Date.now()
      };
      await this.state.storage.put('call', call);
      return reply({ active: true, from: call.from, room: call.room });
    }
    if (p === '/call/active') {
      const call = await this.state.storage.get('call');
      if (call && Date.now() - call.at > 180000) { await this.state.storage.delete('call'); return reply({ active: false }); }
      return reply(call ? { active: true, from: call.from, room: call.room, at: call.at } : { active: false });
    }
    if (p === '/call/end') { await this.state.storage.delete('call'); return reply({ active: false }); }
    if (p === '/metrics/add') {
      const list = (await this.state.storage.get('metrics')) || [];
      list.unshift(Object.assign({ at: Date.now() }, body || {}));
      await this.state.storage.put('metrics', list.slice(0, 100));
      return reply({ ok: true });
    }
    if (p === '/metrics/list') { return reply({ items: (await this.state.storage.get('metrics')) || [] }); }
    if (p === '/settings/get') { return reply((await this.state.storage.get('settings')) || {}); }
    if (p === '/settings/set') {
      const s = (await this.state.storage.get('settings')) || {};
      const next = Object.assign(s, body.settings || {});
      await this.state.storage.put('settings', next);
      return reply(next);
    }
    return new Response('hub do: not found', { status: 404 });
  }
}
// settings are read on every turn: keep them in memory for 30 seconds instead of asking the storage each time
let stMem = null, stAt = 0;
async function getSettings(env) {
  if (stMem && Date.now() - stAt < 30000) return stMem;
  try { stMem = (await hubCall(env, '/settings/get')) || {}; stAt = Date.now(); } catch (e) { }
  return stMem || {};
}
function hubStub(env) { return env.HUB.get(env.HUB.idFromName('saba')); }
async function hubCall(env, path, bodyObj) {
  const r = await hubStub(env).fetch(new Request('https://do' + path, {
    method: bodyObj ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json' },
    body: bodyObj ? JSON.stringify(bodyObj) : undefined
  }));
  return r.json();
}

// ---- cloud voices (real, distinct voices): Gemini TTS -> WAV ----
function pcmToWav(pcm, rate) {
  const h = new ArrayBuffer(44), v = new DataView(h), n = pcm.length;
  const w = function (o, t) { for (let i = 0; i < t.length; i++) v.setUint8(o + i, t.charCodeAt(i)); };
  w(0, 'RIFF'); v.setUint32(4, 36 + n, true); w(8, 'WAVE'); w(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, n, true);
  const out = new Uint8Array(44 + n); out.set(new Uint8Array(h), 0); out.set(pcm, 44); return out;
}
async function geminiTTS(key, text, voice, model) {
  const m = model || 'gemini-3.8-flash-lite-tts';
  const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models/' + m + ':generateContent?key=' + key, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ contents: [{ parts: [{ text: text }] }], generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice || 'Charon' } } } } })
  });
  const j = await r.json();
  const part = j && j.candidates && j.candidates[0] && j.candidates[0].content && j.candidates[0].content.parts && j.candidates[0].content.parts[0];
  const b64 = part && part.inlineData && part.inlineData.data;
  if (!b64) return { error: (j.error && j.error.message) || 'no audio', status: r.status };
  const mime = (part.inlineData.mimeType || ''); const rm = mime.match(/rate=(\d+)/); const rate = rm ? parseInt(rm[1], 10) : 24000;
  const bin = atob(b64); const pcm = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) pcm[i] = bin.charCodeAt(i);
  return { wav: pcmToWav(pcm, rate) };
}

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Max-Age': '86400',
  'Access-Control-Expose-Headers': 'X-Saba-Prep, X-Saba-Up, X-BK-Lane, X-Saba-Model, X-Saba-Fallback, X-BK-TTS-Model'
};
function json(o, status) {
  return new Response(JSON.stringify(o), { status: status || 200, headers: { ...CORS, 'Content-Type': 'application/json' } });
}

export default {
  async fetch(req, env, ectx) {
    if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
    const url = new URL(req.url);

    // ---- real content via YouTube Data API (key is a server secret) ----
    if (url.pathname.startsWith('/yt/')) {
      const cache = caches.default;
      const cacheKey = new Request(url.toString());
      const hit = await cache.match(cacheKey);
      if (hit) return hit;
      // no YouTube key -> use hamchazek.com as the search gateway (returns YouTube videos, Torah content only)
      if (!env.YOUTUBE_API_KEY) {
        let hz = { items: [], error: null };
        try {
          const q = url.searchParams.get('q') || '';
          const off0 = Math.max(0, parseInt(url.searchParams.get('offset') || '0', 10) || 0);
          // titles say "ר' אלי סטפנסקי", so "הרב ..." in the query hides the real lessons: search without honorifics first
          const bare = q.replace(/(^|\s)(הרב|רבי|רב|הגאון|מרן|האדמו"ר|ר'|ר׳)(?=\s)/g, ' ').replace(/שליט"?א/g, ' ').replace(/(שיעורים|שיעוריו|שיעור|הרצאה|הרצאות)\s+של/g, ' ').replace(/\s+/g, ' ').trim();
          const tries = (bare && bare !== q) ? [bare, q] : [q];
          async function pull(query) {
            const out = { items: [], hasMore: false, nextOffset: off0 }; const seen = {}; let off = off0;
            for (let page = 0; page < 3; page++) {   // many results are shorts: read up to 3 pages until there are enough full lessons
              const hr = await fetch('https://hamchazek.com/api/search?sort=date&offset=' + off + '&q=' + encodeURIComponent(query), { headers: { 'Accept': 'application/json', 'User-Agent': 'Mozilla/5.0' } });
              const hj = await hr.json(); const raw = (hj && hj.results) || [];
              raw.forEach(function (x) {
                if (x.kind !== 'video' || x.isLiveNow || (x.durationSeconds || 0) < 120 || seen[x.id]) return;
                seen[x.id] = 1; const th = x.thumbnails || {};
                out.items.push({ id: x.id, title: x.title || '', channel: x.channelTitle || '', thumb: th.high || th.medium || th.default || '', published: x.publishedAt || '', duration: x.durationLabel || '', source: 'hamchazek' });
              });
              off += raw.length || 24; out.hasMore = !!(hj && hj.hasMore) && raw.length > 0; out.nextOffset = off;
              if (!out.hasMore || out.items.length >= 12) break;
            }
            return out;
          }
          let best = null;
          for (let i = 0; i < tries.length; i++) { const r = await pull(tries[i]); if (!best || r.items.length > best.items.length) best = r; if (best.items.length >= 5) break; }
          hz.items = best.items; hz.hasMore = best.hasMore; hz.nextOffset = best.nextOffset;
          // lessons that actually mention the searched name come first; inside each group newest -> oldest
          const toks = bare.split(' ').filter(function (t) { return t.length > 1; });
          hz.items.forEach(function (x) { const hay = x.title + ' ' + x.channel; x._m = toks.length && toks.every(function (t) { return hay.indexOf(t) >= 0; }) ? 1 : 0; });
          hz.items.sort(function (a, b) { return (b._m - a._m) || (a.published < b.published ? 1 : (a.published > b.published ? -1 : 0)); });
          hz.items.forEach(function (x) { delete x._m; });
        } catch (e) { hz.error = String(e); }
        if (!hz.error && hz.items.length) ectx.waitUntil(cache.put(cacheKey, new Response(JSON.stringify(hz), { headers: { ...CORS, 'Content-Type': 'application/json', 'Cache-Control': 'max-age=1800' } })));
        return json(hz);
      }
      let out;
      try {
        if (url.pathname === '/yt/search') {
          const params = { part: 'snippet', type: 'video', maxResults: '24', q: url.searchParams.get('q') || '', relevanceLanguage: 'iw', regionCode: 'IL', safeSearch: 'strict' };
          const ch = url.searchParams.get('channel'); if (ch) { params.channelId = ch; params.order = 'date'; }
          const r = await ytApi('search', params, env.YOUTUBE_API_KEY);
          out = { items: ytItems(r.body), error: r.body.error ? r.body.error.message : null };
        } else if (url.pathname === '/yt/channel') {
          const r = await ytApi('search', { part: 'snippet', type: 'video', channelId: url.searchParams.get('id') || '', order: 'date', maxResults: '24' }, env.YOUTUBE_API_KEY);
          out = { items: ytItems(r.body), error: r.body.error ? r.body.error.message : null };
        } else if (url.pathname === '/yt/video') {
          const r = await ytApi('videos', { part: 'snippet', id: url.searchParams.get('id') || '' }, env.YOUTUBE_API_KEY);
          out = { items: ytItems(r.body), error: r.body.error ? r.body.error.message : null };
        } else { out = { items: [], error: 'unknown route' }; }
      } catch (e) { out = { items: [], error: String(e) }; }
      const resp = json(out);
      if (!out.error && out.items && out.items.length) {
        ectx.waitUntil(cache.put(cacheKey, new Response(JSON.stringify(out), { headers: { ...CORS, 'Content-Type': 'application/json', 'Cache-Control': 'max-age=3600' } })));
      }
      return resp;
    }

    // ---- voices list from the gateway ----
    if (url.pathname === '/tts/voices') {
      if (!(env.GATEWAY_URL && env.GATEWAY_KEY)) return json({ error: 'no_gateway', voices: [] });
      const vr = await fetch(env.GATEWAY_URL.replace(/\/+$/, '') + '/audio/voices', { headers: { 'Authorization': 'Bearer ' + env.GATEWAY_KEY } });
      let vj = {}; try { vj = await vr.json(); } catch (e) { }
      return json(vj, vr.ok ? 200 : 502);
    }

    // ---- cloud voice: GET /tts?text=...&voice=Charon[&model=] -> audio/wav (cached) ----
    if (url.pathname === '/tts') {
      const text = (url.searchParams.get('text') || '').slice(0, 600);
      if (!text) return json({ error: 'missing text' }, 400);
      const cache = caches.default, ck = new Request(url.toString());
      const hit = await cache.match(ck); if (hit) return hit;
      // default engine: bekalut gateway (/audio/speech). engine=gemini keeps the old Gemini voices.
      if (url.searchParams.get('engine') !== 'gemini') {
        if (!(env.GATEWAY_URL && env.GATEWAY_KEY)) return json({ error: 'no_gateway' }, 503);
        const model = url.searchParams.get('model') || 'grok-tts';
        const payload = { model: model, voice: url.searchParams.get('voice') || (model === 'grok-tts' ? 'atlas' : 'onyx'), input: text, response_format: 'mp3' };
        if (model === 'grok-tts') payload.language = 'he';
        const gr = await fetch(env.GATEWAY_URL.replace(/\/+$/, '') + '/audio/speech', {
          method: 'POST', headers: { 'Authorization': 'Bearer ' + env.GATEWAY_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify(payload)
        });
        if (!gr.ok) return json({ error: 'gateway_tts_unavailable', status: gr.status, detail: (await gr.text()).slice(0, 300) }, 502);
        const hdr = { ...CORS, 'Content-Type': gr.headers.get('Content-Type') || 'audio/mpeg', 'X-BK-Lane': gr.headers.get('X-BK-Lane') || '', 'X-BK-TTS-Model': gr.headers.get('X-BK-TTS-Model') || '' };
        const two = gr.body.tee();   // one copy plays right away, the other is kept so a repeated sentence is instant
        ectx.waitUntil(cache.put(ck, new Response(two[1], { headers: { ...hdr, 'Cache-Control': 'max-age=604800' } })).catch(function () { }));
        return new Response(two[0], { headers: { ...hdr, 'Cache-Control': 'no-store' } });
      }
      if (!env.GEMINI_API_KEY) return json({ error: 'no_key' }, 503);
      const t = await geminiTTS(env.GEMINI_API_KEY, text, url.searchParams.get('voice'), url.searchParams.get('model'));
      if (t.error) return json({ error: t.error, status: t.status }, 502);
      const resp = new Response(t.wav, { headers: { ...CORS, 'Content-Type': 'audio/wav', 'Cache-Control': 'max-age=604800' } });
      ectx.waitUntil(cache.put(ck, resp.clone()));
      return resp;
    }

    // ---- video-call invites (family -> grandpa's home screen) ----
    if (url.pathname.startsWith('/call/')) {
      const bodyObj = req.method === 'POST' ? await req.json().catch(function () { return {}; }) : null;
      const data = await hubCall(env, url.pathname, bodyObj);
      return json(data);
    }

    // ---- streaming chat through the bekalut gateway: the stream is passed on at once, never buffered ----
    if (url.pathname === '/chat' && req.method === 'POST') {
      if (!(env.GATEWAY_URL && env.GATEWAY_KEY)) return json({ error: 'no_gateway' }, 503);
      const tIn = Date.now();
      const body = await req.json().catch(function () { return {}; });
      if (body.warm) { await getSettings(env); return new Response(null, { status: 204, headers: CORS }); }   // sent when the mic opens, so the connection is ready before he finishes talking
      let messages = (Array.isArray(body.messages) ? body.messages : []).slice(-12).map(function (m) {
        return { role: m.role === 'assistant' ? 'assistant' : 'user', content: String(m.content || '').slice(0, 500) };
      });
      while (messages.length && messages[messages.length - 1].role !== 'user') messages.pop();
      if (!messages.length) return json({ error: 'no_user_message' }, 400);
      const st = await getSettings(env);
      const DEF = 'gpt-5.4-mini';
      const want = body.model || st.model || DEF;
      const sys = streamPrompt(body.context || {});
      const base = env.GATEWAY_URL.replace(/\/+$/, '');
      const call = function (m) {
        return fetch(base + '/chat/completions', {
          method: 'POST', headers: { 'Authorization': 'Bearer ' + env.GATEWAY_KEY, 'Content-Type': 'application/json' },
          body: JSON.stringify({ model: m, stream: true, max_tokens: 300, messages: [{ role: 'system', content: sys }].concat(messages) })
        });
      };
      const tUp = Date.now();
      let used = want, fb = false, r = await call(want);
      if (!r.ok && want !== DEF) { r = await call(DEF); used = DEF; fb = true; }   // one retry with the default model
      if (!r.ok) return json({ error: 'chat_failed', status: r.status, detail: (await r.text()).slice(0, 300) }, 502);
      return new Response(r.body, { headers: { ...CORS, 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', 'X-BK-Lane': r.headers.get('X-BK-Lane') || '', 'X-Saba-Prep': String(tUp - tIn), 'X-Saba-Up': String(Date.now() - tUp), 'X-Saba-Model': used, 'X-Saba-Fallback': fb ? '1' : '0' } });
    }

    // ---- models list straight from the gateway (never hard-coded) ----
    if (url.pathname === '/gw/models') {
      if (!(env.GATEWAY_URL && env.GATEWAY_KEY)) return json({ error: 'no_gateway', data: [] });
      const mr = await fetch(env.GATEWAY_URL.replace(/\/+$/, '') + '/models', { headers: { 'Authorization': 'Bearer ' + env.GATEWAY_KEY } });
      let mj = {}; try { mj = await mr.json(); } catch (e) { }
      return json(mj, mr.ok ? 200 : 502);
    }

    // ---- measurements: lane, time to first text, time to first sound ----
    if (url.pathname === '/metrics' && req.method === 'POST') {
      const b = await req.json().catch(function () { return {}; });
      const m = {}; ['hdr', 'prep', 'up', 'lane', 'model', 'fallback', 'ttft', 'done', 'ttfa', 'voice', 'ttsModel', 'ttsLane', 'speech', 'screen', 'device', 'chars', 'err'].forEach(function (k) { if (b[k] !== undefined) m[k] = typeof b[k] === 'string' ? b[k].slice(0, 80) : b[k]; });
      return json(await hubCall(env, '/metrics/add', m));
    }
    if (url.pathname === '/metrics') { return json(await hubCall(env, '/metrics/list')); }

    // ---- admin settings (read open; write needs ADMIN_PASSWORD) ----
    if (url.pathname === '/settings/get') { return json(await hubCall(env, '/settings/get')); }
    if (url.pathname === '/settings/set' && req.method === 'POST') {
      const b = await req.json().catch(function () { return {}; });
      if (!env.ADMIN_PASSWORD || b.password !== env.ADMIN_PASSWORD) return json({ error: 'סיסמה שגויה' }, 403);
      return json(await hubCall(env, '/settings/set', { settings: b.settings || {} }));
    }

    if (url.pathname === '/captions') {
      const v = url.searchParams.get('v');
      const lang = url.searchParams.get('lang') || 'iw';
      const tlang = url.searchParams.get('tlang') || '';
      if (!v) return json({ error: 'missing v' }, 400);
      try { return json(await ytCaptions(v, lang, tlang)); }
      catch (e) { return json({ tracks: [], cues: [], error: String(e) }); }
    }

    if (url.pathname === '/models' && env.GEMINI_API_KEY) {
      const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models?key=' + env.GEMINI_API_KEY);
      return json(await r.json());
    }

    // which engines are wired (no secrets leaked) — for the future admin panel and for quick checks
    if (url.pathname === '/config') {
      return json({
        default: env.DEFAULT_MODEL || 'gemini',
        providers: {
          gemini: !!env.GEMINI_API_KEY,
          openai: !!env.OPENAI_API_KEY,
          claude: !!env.ANTHROPIC_API_KEY,
          gateway: !!(env.GATEWAY_URL && env.GATEWAY_KEY)
        },
        gatewayModel: env.GATEWAY_MODEL || null
      });
    }

    if (url.pathname === '/brain' && req.method === 'POST') {
      try {
        const body = await req.json();
        // Accept either a conversation (messages) or a single utterance (text, back-compat).
        let messages = Array.isArray(body.messages) ? body.messages : null;
        if (!messages) messages = [{ role: 'user', content: (body.text || '').slice(0, 500) }];
        // keep it bounded
        messages = messages.slice(-12).map(function (m) {
          return { role: m.role === 'assistant' ? 'assistant' : 'user', content: String(m.content || '').slice(0, 500) };
        });
        const ctx = body.context || {};
        let smodel = null;
        try { const s = await hubCall(env, '/settings/get'); smodel = s && s.model; } catch (e) { }
        const model = body.model || smodel || env.DEFAULT_MODEL || 'gemini';
        const sys = systemPrompt(ctx);
        let res;
        if (model === 'gateway' && env.GATEWAY_URL && env.GATEWAY_KEY) res = await callGateway(env.GATEWAY_URL, env.GATEWAY_KEY, body.gwmodel || env.GATEWAY_MODEL, sys, messages);
        else if (model === 'claude' && env.ANTHROPIC_API_KEY) res = await callAnthropic(env.ANTHROPIC_API_KEY, sys, messages);
        else if (model === 'openai' && env.OPENAI_API_KEY) res = await callOpenAI(env.OPENAI_API_KEY, sys, messages);
        else if (model === 'gemini' && env.GEMINI_API_KEY) res = await callGemini(env.GEMINI_API_KEY, sys, messages, body.gmodel);
        else if (env.GEMINI_API_KEY) res = await callGemini(env.GEMINI_API_KEY, sys, messages, body.gmodel);
        else if (env.GATEWAY_URL && env.GATEWAY_KEY) res = await callGateway(env.GATEWAY_URL, env.GATEWAY_KEY, env.GATEWAY_MODEL, sys, messages);
        else if (env.OPENAI_API_KEY) res = await callOpenAI(env.OPENAI_API_KEY, sys, messages);
        else if (env.ANTHROPIC_API_KEY) res = await callAnthropic(env.ANTHROPIC_API_KEY, sys, messages);
        else return json({ action: null, say: 'המוח לא מוגדר', done: true }, 200);
        // gateway down / bad key / over quota -> fall back to the free Gemini so grandpa is never left without an answer
        if (model === 'gateway' && (!res || res.status !== 200 || !res.text) && env.GEMINI_API_KEY) {
          res = await callGemini(env.GEMINI_API_KEY, sys, messages, body.gmodel);
          res.fellBack = true;
        }
        const out = res && res.text;
        let action;
        try {
          action = JSON.parse(out);
          if (typeof action.done === 'undefined') action.done = true;
          if (typeof action.action === 'undefined') action.action = null;
          if (body.debug) { action._model = model; action._fellBack = !!res.fellBack; }
        } catch (e) {
          action = { action: null, say: 'לא הבנתי, אפשר לחזור על זה?', done: false };
          if (body.debug) { action._status = res && res.status; action._raw = res && res.raw; }
        }
        return json(action);
      } catch (e) {
        return json({ action: null, say: 'שגיאה זמנית, נסו שוב', done: true, error: String(e) });
      }
    }

    return new Response('saba-hub ok', { headers: CORS });
  }
};
