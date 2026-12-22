// saba-hub — Cloudflare Worker
// The "hub": multi-model voice brain (and, later, settings + remote control).
// Secrets (set in Cloudflare): OPENAI_API_KEY, ANTHROPIC_API_KEY, GEMINI_API_KEY, DEFAULT_MODEL.

const ACTIONS = `
pause — עצירה
play — המשך / הפעלה
seek {deltaSeconds:number} — דילוג יחסי בשניות (שלילי = אחורה)
volume {delta:number} — שינוי עוצמה (חיובי להגברה, שלילי להחלשה, 5–20)
captions {lang:"he"|"es"|"off"} — כתוביות (עברית / ספרדית / בלי)
speed {mode:"slow"|"normal"} — מהירות ניגון
search {query:string} — חיפוש חופשי של שיעור
playRabbi {name:string} — שיעור של רב מסוים
goHome — חזרה למסך הראשי
nextLesson — שיעור אחר
none — לא הובן
`;

function systemPrompt(ctx) {
  return `אתה העוזר הקולי של אפליקציית שיעורי תורה לאדם מבוגר מאוד. המשתמש מדבר עברית חופשית.
תפקידך: להמיר את מה שאמר לפעולה אחת מתוך הרשימה, עם משפט קצר מאוד בעברית להקראה.
הקשר נוכחי: ${JSON.stringify(ctx)}
פעולות אפשריות:${ACTIONS}
החזר אך ורק אובייקט JSON יחיד: {"action":"...", ...ארגומנטים, "say":"..."}. בלי שום טקסט נוסף.
דוגמאות:
"תחזור קצת אחורה" => {"action":"seek","deltaSeconds":-15,"say":"חוזר קצת אחורה"}
"קפוץ דקה קדימה" => {"action":"seek","deltaSeconds":60,"say":"מדלג דקה קדימה"}
"תעלה את הקול" => {"action":"volume","delta":15,"say":"מגביר"}
"עם כתוביות בספרדית" => {"action":"captions","lang":"es","say":"כתוביות בספרדית"}
"אני רוצה את הרב זמיר כהן" => {"action":"playRabbi","name":"הרב זמיר כהן","say":"מחפש את הרב זמיר כהן"}
"תחזור לרשימה" => {"action":"goHome","say":"חוזר למסך הראשי"}
אם לא הבנת: {"action":"none","say":"לא הבנתי, נסו שוב"}`;
}

async function callOpenAI(key, sys, text) {
  const r = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: { 'Authorization': 'Bearer ' + key, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: 'gpt-4o-mini', temperature: 0,
      response_format: { type: 'json_object' },
      messages: [{ role: 'system', content: sys }, { role: 'user', content: text }]
    })
  });
  const j = await r.json();
  return { text: j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content, raw: j, status: r.status };
}

async function callAnthropic(key, sys, text) {
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: 'claude-3-5-haiku-latest', max_tokens: 300, system: sys,
      messages: [{ role: 'user', content: text }]
    })
  });
  const j = await r.json();
  return { text: j.content && j.content[0] && j.content[0].text, raw: j, status: r.status };
}

async function callGemini(key, sys, text, modelOverride) {
  const model = modelOverride || 'gemini-flash-lite-latest';
  const url = 'https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent?key=' + key;
  const body = JSON.stringify({
    systemInstruction: { parts: [{ text: sys }] },
    generationConfig: { temperature: 0, responseMimeType: 'application/json' },
    contents: [{ role: 'user', parts: [{ text: text }] }]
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

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST,OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type'
};
function json(o, status) {
  return new Response(JSON.stringify(o), { status: status || 200, headers: { ...CORS, 'Content-Type': 'application/json' } });
}

export default {
  async fetch(req, env) {
    if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
    const url = new URL(req.url);

    if (url.pathname === '/models' && env.GEMINI_API_KEY) {
      const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models?key=' + env.GEMINI_API_KEY);
      return json(await r.json());
    }

    if (url.pathname === '/brain' && req.method === 'POST') {
      try {
        const body = await req.json();
        const text = (body.text || '').slice(0, 500);
        const ctx = body.context || {};
        const model = body.model || env.DEFAULT_MODEL || 'gpt';
        const sys = systemPrompt(ctx);
        let res;
        if (model === 'claude' && env.ANTHROPIC_API_KEY) res = await callAnthropic(env.ANTHROPIC_API_KEY, sys, text);
        else if (model === 'gemini' && env.GEMINI_API_KEY) res = await callGemini(env.GEMINI_API_KEY, sys, text, body.gmodel);
        else if (env.OPENAI_API_KEY) res = await callOpenAI(env.OPENAI_API_KEY, sys, text);
        else if (env.GEMINI_API_KEY) res = await callGemini(env.GEMINI_API_KEY, sys, text, body.gmodel);
        else if (env.ANTHROPIC_API_KEY) res = await callAnthropic(env.ANTHROPIC_API_KEY, sys, text);
        else return json({ action: 'none', say: 'המוח לא מוגדר' }, 200);
        const out = res && res.text;
        let action;
        try {
          action = JSON.parse(out);
        } catch (e) {
          action = { action: 'none', say: 'לא הבנתי, נסו שוב' };
          if (body.debug) { action._status = res && res.status; action._raw = res && res.raw; }
        }
        return json(action);
      } catch (e) {
        return json({ action: 'none', say: 'שגיאה זמנית', error: String(e) });
      }
    }

    return new Response('saba-hub ok', { headers: CORS });
  }
};
