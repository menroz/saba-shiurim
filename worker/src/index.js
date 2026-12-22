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

כלל חשוב: לפני החלפת שיעור, מעבר לרב אחר, חיפוש חדש או חזרה למסך הראשי — שאל קודם אישור קצר (action:null, done:false), ובצע רק אחרי שהוא מאשר. אם התחרט — אל תבצע.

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

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type'
};
function json(o, status) {
  return new Response(JSON.stringify(o), { status: status || 200, headers: { ...CORS, 'Content-Type': 'application/json' } });
}

export default {
  async fetch(req, env) {
    if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
    const url = new URL(req.url);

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
        const model = body.model || env.DEFAULT_MODEL || 'gemini';
        const sys = systemPrompt(ctx);
        let res;
        if (model === 'gateway' && env.GATEWAY_URL && env.GATEWAY_KEY) res = await callGateway(env.GATEWAY_URL, env.GATEWAY_KEY, env.GATEWAY_MODEL, sys, messages);
        else if (model === 'claude' && env.ANTHROPIC_API_KEY) res = await callAnthropic(env.ANTHROPIC_API_KEY, sys, messages);
        else if (model === 'openai' && env.OPENAI_API_KEY) res = await callOpenAI(env.OPENAI_API_KEY, sys, messages);
        else if (model === 'gemini' && env.GEMINI_API_KEY) res = await callGemini(env.GEMINI_API_KEY, sys, messages, body.gmodel);
        else if (env.GEMINI_API_KEY) res = await callGemini(env.GEMINI_API_KEY, sys, messages, body.gmodel);
        else if (env.GATEWAY_URL && env.GATEWAY_KEY) res = await callGateway(env.GATEWAY_URL, env.GATEWAY_KEY, env.GATEWAY_MODEL, sys, messages);
        else if (env.OPENAI_API_KEY) res = await callOpenAI(env.OPENAI_API_KEY, sys, messages);
        else if (env.ANTHROPIC_API_KEY) res = await callAnthropic(env.ANTHROPIC_API_KEY, sys, messages);
        else return json({ action: null, say: 'המוח לא מוגדר', done: true }, 200);
        const out = res && res.text;
        let action;
        try {
          action = JSON.parse(out);
          if (typeof action.done === 'undefined') action.done = true;
          if (typeof action.action === 'undefined') action.action = null;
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
