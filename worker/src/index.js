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
  return j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content;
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
  return j.content && j.content[0] && j.content[0].text;
}

async function callGemini(key, sys, text) {
  const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key=' + key, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: sys }] },
      generationConfig: { temperature: 0, responseMimeType: 'application/json' },
      contents: [{ role: 'user', parts: [{ text: text }] }]
    })
  });
  const j = await r.json();
  return j.candidates && j.candidates[0] && j.candidates[0].content && j.candidates[0].content.parts[0].text;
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

    if (url.pathname === '/brain' && req.method === 'POST') {
      try {
        const body = await req.json();
        const text = (body.text || '').slice(0, 500);
        const ctx = body.context || {};
        const model = body.model || env.DEFAULT_MODEL || 'gpt';
        const sys = systemPrompt(ctx);
        let out;
        if (model === 'claude' && env.ANTHROPIC_API_KEY) out = await callAnthropic(env.ANTHROPIC_API_KEY, sys, text);
        else if (model === 'gemini' && env.GEMINI_API_KEY) out = await callGemini(env.GEMINI_API_KEY, sys, text);
        else if (env.OPENAI_API_KEY) out = await callOpenAI(env.OPENAI_API_KEY, sys, text);
        else if (env.GEMINI_API_KEY) out = await callGemini(env.GEMINI_API_KEY, sys, text);
        else if (env.ANTHROPIC_API_KEY) out = await callAnthropic(env.ANTHROPIC_API_KEY, sys, text);
        else return json({ action: 'none', say: 'המוח לא מוגדר' }, 200);
        let action;
        try { action = JSON.parse(out); } catch (e) { action = { action: 'none', say: 'לא הבנתי, נסו שוב' }; }
        return json(action);
      } catch (e) {
        return json({ action: 'none', say: 'שגיאה זמנית', error: String(e) });
      }
    }

    return new Response('saba-hub ok', { headers: CORS });
  }
};
