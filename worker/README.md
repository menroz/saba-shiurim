# saba-hub (Cloudflare Worker)

המרכז (hub) של האפליקציה. כרגע: מוח קולי רב‑מודלי. בהמשך: הגדרות + שליטה מרחוק.

## נקודות קצה
- `POST /brain` — גוף: `{messages:[{role,content}], context, model?}` → מחזיר `{say, action|null, ...args, done}`.
  - שיחה רב‑שלבית: שולחים את כל היסטוריית ה‑`messages`. `done:false` = המוח שאל שאלה וממתין להמשך; `done:true` = המשימה הושלמה.
  - `model`: `"gemini"` | `"claude"` | `"openai"` | `"gateway"` (ברירת מחדל: `DEFAULT_MODEL`, כרגע `gemini`).
  - תאימות לאחור: אפשר גם `{text, context}` במקום `messages`.
- `GET /config` — אילו מנועים מחוברים (בלי לחשוף סודות) — לפאנל הניהול העתידי.
- `GET /models` — רשימת מודלים של Gemini.

## מנועים (מתחלפים בקליק / לפי הגדרה)
- **gemini** — חינמי (Google AI Studio). ברירת המחדל כרגע.
- **claude / openai** — מפתח ישיר כסוד.
- **gateway** — שער תואם‑OpenAI אחד (למשל **bekalut.app**): חיבור לכל המודלים ומעקב עלויות במקום מרוכז. סודות: `GATEWAY_URL` (בסיס, למשל `https://bekalut.app/v1`), `GATEWAY_KEY`, `GATEWAY_MODEL`. לאחר הגדרתם שולחים `model:"gateway"` (או קובעים `DEFAULT_MODEL=gateway`).

## פריסה (חד‑פעמי)
1. חשבון Cloudflare (חינם) + API token.
2. `cd worker && npm install`
3. מפתחות כסודות: `wrangler secret put OPENAI_API_KEY` (וכן ANTHROPIC_API_KEY / GEMINI_API_KEY לפי הצורך).
4. `npm run deploy` → מתקבלת כתובת `https://saba-hub.<account>.workers.dev`.
5. מזינים את הכתובת באפליקציה (קבוע `HUB_URL`), ואז הסוכן מדבר עם המוח האמיתי.

מפתחות API לעולם לא נשמרים בקוד — רק כסודות של Cloudflare.
