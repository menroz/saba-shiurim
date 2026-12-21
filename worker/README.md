# saba-hub (Cloudflare Worker)

המרכז (hub) של האפליקציה. כרגע: מוח קולי רב‑מודלי. בהמשך: הגדרות + שליטה מרחוק.

## נקודות קצה
- `POST /brain` — גוף: `{text, context, model?}` → מחזיר `{action, ...args, say}`.
  - `model`: `"gpt"` | `"claude"` | `"gemini"` (ברירת מחדל: `DEFAULT_MODEL`).

## פריסה (חד‑פעמי)
1. חשבון Cloudflare (חינם) + API token.
2. `cd worker && npm install`
3. מפתחות כסודות: `wrangler secret put OPENAI_API_KEY` (וכן ANTHROPIC_API_KEY / GEMINI_API_KEY לפי הצורך).
4. `npm run deploy` → מתקבלת כתובת `https://saba-hub.<account>.workers.dev`.
5. מזינים את הכתובת באפליקציה (קבוע `HUB_URL`), ואז הסוכן מדבר עם המוח האמיתי.

מפתחות API לעולם לא נשמרים בקוד — רק כסודות של Cloudflare.
