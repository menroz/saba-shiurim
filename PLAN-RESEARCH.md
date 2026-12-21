# אפליקציית הטאבלט של סבא — מחקר והחלטות (v1)

עודכן: 2026-12-21. מסמך עבודה פנימי לבנייה. התוכנית הרשמית: https://claude.ai/artifact/DhFMMkAtzNqyVqJLrybPBF

## החלטות שנסגרו עם המשתמש
1. סבא/סבתא — שני כפתורים לאותו תוכן (הבדל בעיקר בכתוביות).
2. תוצר ראשון — אתר שנפתח בדפדפן (בטלפון עכשיו, טאבלט בהמשך).
3. שיחה קולית דו-כיוונית = ליבה; הקלדה = גיבוי; כל כפתור גם פקודה קולית.
4. נגן = מינימום כפתורים, השאר בקול, וידאו גדול.
5. קול הלשון — בלי תמלול כרגע; מנוע עדיפות מעדיף יוטיוב כשיש.
6. ספרדית — אין תרגום ⇒ אין כפתור כתוביות ספרדית לאותו שיעור.
7. הידברות — רלוונטי רק לסרטונים עם כתוביות.
8. "המחזק" — חלון חיפוש/אוצרות קל ל-v1; YouTube Data API בהמשך.
9. סינון מכשיר — אין כרגע (הגן הנעול עצמו הוא הסינון).
10. פרסומות — יוטיוב חינמי עכשיו ← פרימיום בסוף; בלי חוסם פרסומות משלנו.

## מסקנות ארכיטקטורה (קריטי)
- **ה-artifact של קלוד חוסם מיקרופון והטמעת iframe** → האפליקציה האמיתית לא יכולה לחיות שם. היא תתארח ב-**GitHub Pages** (HTTPS), ובהמשך במעטפת אנדרואיד.
- **מעטפת האנדרואיד = TWA (Trusted Web Activity), לא WebView רגיל.** WebView רגיל לא מריץ Web Speech API (זיהוי דיבור). TWA רץ במנוע כרום האמיתי ⇒ קול, מיקרופון וכתוביות עובדים כמו בכרום.

## מחקר 1 — תוכן בלי מפתח API
- **RSS לכל ערוץ:** `https://www.youtube.com/feeds/videos.xml?channel_id=UC...` → 15 שיעורים אחרונים, Atom XML, בלי מפתח/מכסה. שדות: `yt:videoId`, `title`, `published`, `media:thumbnail`, author.
- **CORS:** הדפדפן חוסם fetch ישיר לפיד. פתרונות: פרוקסי Cloudflare Worker משלנו (production), פרוקסי ציבורי (allorigins/codetabs) לפרוטוטייפ, או fetch נייטיבי במעטפת. אידיאלי: Worker/cron שמושך את כל הערוצים לקובץ JSON סטטי אחד אצלנו.
- **סינון שורטס:** החלפת `UC`→`UULF` בתחילת המזהה (כ-`playlist_id`) = רק סרטונים ארוכים, בלי שורטס. לבדוק פר-ערוץ.
- **תמונות ממוזערות:** `https://i.ytimg.com/vi/VIDEO_ID/hqdefault.jpg` (ידידותי ל-CORS, בלי פיד).
- **זיהוי כתוביות:** דרך הנגן עצמו — `player.getOption('captions','tracklist')` מחזיר אילו שפות קיימות ⇒ מציגים כפתור עברית/ספרדית רק כשיש (בדיוק כלל #6).

## מחקר 2 — קול (Web Speech API)
- עובד בכרום (דסקטופ + אנדרואיד) חינם. עברית `he-IL` אונליין (אודיו לשרתי גוגל, דורש רשת). HTTPS חובה.
- מילת מפתח: **fuzzy-match** של הטקסט המזוהה מול קטלוג השמות שלנו, לא אמון עיוור ⇒ לולאת "התכוונת ל…?" היא הפתרון הנכון.
- TTS עברית באנדרואיד שביר (לפעמים נופל לאנגלית). פתרון: למשפטי האישור הקבועים להשתמש בהקלטות קול מוכנות/מטמון cloud-TTS (Google/Azure `he-IL-HilaNeural`).
- **WebView רגיל לא תומך בזיהוי דיבור → חובה TWA.** גיבוי אם צריך: cloud STT (Google ~$0.024/דקה) מאחורי דגל.
- לא להבטיח זיהוי עברית אופליין בטאבלט (לא קיים כרגע באנדרואיד).

## מחקר 3 — נגן יוטיוב נעול
- ה-embed הוא iframe חוצה-מקור ⇒ אי אפשר לגעת ב-DOM שלו. הטריקים של CSS על `.ytp-*` לא רלוונטיים.
- **נעילה = שכבת DIV שקופה מעל ה-iframe** עם `pointer-events:auto` שבולעת כל נגיעה (כותרת/לוגו/הצעות). השליטה (play/pause/seek/volume) דרך ה-JS API מתחת. ב-iOS צריך `touchstart {passive:false}` + `touch-action:none`.
- **הסתרת מסך סיום:** `rel`/`modestbranding` כבר לא עובדים. במקום — poll כל 250ms, וכש-`currentTime >= duration-1.5s` לעצור ולהציג מסך סיום משלנו.
- פרמטרים: `enablejsapi=1`, `origin`, host `youtube-nocookie.com`, `controls=0`, `disablekb=1`, `fs=0`, `iv_load_policy=3`, `playsinline=1`, `cc_load_policy=1`, `cc_lang_pref=he`.
- API אמין: `playVideo/pauseVideo/seekTo(t,true)/setVolume/getCurrentTime/getDuration/setPlaybackRate` (אחרון = כפתור "יותר לאט").
- **ספרדית auto-translate** = לא מתועד ושביר. בהתאם לכלל #6: להפעיל ספרדית רק כשיש טראק אמיתי, או בהמשך להגיש קובץ כתוביות מתורגם משלנו בשכבה עצמאית.

## מחקר 4 — רשימת ערוצים

### 10 הרבנים מהפורטרט (מאומת)
| רב | UC channel ID | ביטחון | הערה |
|---|---|---|---|
| הרב זמיר כהן | UCQDDeGFnMl4Wj7QogO_5Gvg | גבוה | ערוץ רשמי |
| הרב ברוך רוזנבלום | UCXelmODBiq4H37IAPUr1Ekw | גבוה | עיקרי (@RabbiBaruchRosenbl); ישן: UCJ3fCI2FnNMEeU2y-TcdU4Q |
| הרב יגאל כהן | UCJj9rLYpGAVZm8ZJHB46Tmw | בינוני | לאמת מול handle; "יביע אומר" UC-eZEXm3fT7OlHNWd83vB-A |
| הרב אבנר קוואס | UCXEacuMAwTclSIJKTx97vhQ | גבוה | בעיקר זוגיות/חינוך |
| הרב מיכאל לסרי | ⚠ UC לא נפתר | בינוני | handle @rabbi_michael_lasri; לפתור דרך API |
| הרב סטפנסקי (MDY) | UCKwQa5DB_VR98ac_r-Wyl-g | גבוה | Mercaz Daf Yomi, ר' אלי סטפנסקי |
| הרב יצחק זילברשטיין | UCBMytCaycIcqzUYp6nzBsLg | בינוני-נמוך | "4K" (עוקבים), אין רשמי ודאי |
| הרב אשר וייס | ⚠ אין ערוץ רשמי יחיד | נמוך | דרך "קול הלשון" UCW5LJeI9RWx0sRQ_9QyFlUw |
| הרב ליאור גלזר | UCPN5dUxxNyashiA9YTg-d-A | גבוה | @glazerland |
| הרב פייבלזון | UC09WBIadlym--dnak7fSA6Q | גבוה | מוסדות "פתחי עולם" |

לא ברשימת hamchazek (להוסיף ידנית): קוואס, לסרי, גלזר, אשר וייס, סטפנסקי/MDY.

### מאגר בסיס — 168 ערוצי "שיעורי תורה" מ-hamchazek.com/channels
כל ה-UC ids מקישורי /channel/ של hamchazek (ביטחון גבוה ל-ID; המקור אוצר על-ידם). מומלץ אימות batch מול YouTube Data API לפני העלאה.

ערוץ 2000=UCKr9g-BH20G_4dapgbCVsug | זמיר כהן=UCQDDeGFnMl4Wj7QogO_5Gvg | מאיר אליהו=UCLlBotitx4zAGffm_Wdh7Bg | שניר גואטה=UCXoovWO8gIYhYh3hCKiZmIg | יוסף מזרחי=UCY_RXl0nXVp4w3VpEwsNhUg | ותן חלקנו=UCbQja0pMzbmsdEsMvYPqb3Q | להתענג באהבתך=UClePlkjQLd7p-B6qk8LhapQ | מלאה הארץ דעה=UC3Kr93MBtpTJ0T-SIT7YM1g | אהרן לוי=UCZsfOFgG1AePi0dxOygb8Ng | מתוק מדבש=UCIGLyVKzUvrQSu13xg26E-Q | קול הלשון=UCW5LJeI9RWx0sRQ_9QyFlUw | מכון מאיר=UCEAZVyOtukIOH4BJ3gHKdng | יוסף בן פורת=UCeNNZ1262dVNZgErdDk4RUg | מוסאיוף=UCzfDH06s9l74j37DvqMUycg | הינוקא=UCoxP5ArZByHddo6JQ186BLQ | ברסלב ישראל=UCiT3ZG3I4jMx9EVI6Gp5jFg | בניהו שמואלי=UCPHQSBcq2pIl_wiW0VTlCSg | חגי לונדין=UCTZDTOM7lJQia5sqZOZ4tZg | אורי שרקי=UCp_YIYD7Ol3DXp6iR8A0ppg | רביד נגר=UCtpHS8xlCgBhT2LZ8JdstWQ | אליהו מויאל=UCMSN4UwZXeXTMLiBjacrEcQ | אור התורה=UCu0yFN2aUUSt1wO3Doz41Ag | דרך הבעשט=UCd2VNreNPY-lg2f0lC-x12Q | מרדכי אליהו=UCooOhQgv466gRsia_vrRYYw | אליהו עמר=UCgZq8-7qvN9BgUm16CcELZw | שקד בוהדנה=UCe92nHwIIU62qoo2JLY3s5A | יוסף מזרחי(2)=UCAxsXS0jvKqsixtCoH9ZLjQ | ברוך גזהיי=UCAYi-3eZXoDAzejzBjsY5FA | שומר ישראל=UCcDlUcI1bgG_SgnZ9Nz3a2A | דורשי=UC8sthzqfMmk-NxQs1nDEpAA | ברוך רוזנבלום(עיקרי)=UCXelmODBiq4H37IAPUr1Ekw | אמנון יצחק=UCWhpaPTM8butPDcahewZ-1w | יעקב מאור=UCnaapyP8M0CylpO33wb7kaw | נוה קדשך=UCqLWwZdH5J35xKAgPew99jQ | רפאל רובין=UCxKCjUWar--iBqFPHY5cXKQ | נעם יעקובסון=UC4i84gDx3Pw4inyyyS7n8gQ | מאיר אבוחצירא=UC7ENUB5fJwOfraFqLi4oEJA | מנחם אדרי=UC7wgA_SPwvflHjZeFhpKJFw | דניאל עשור=UCw28WFte2HLnG2bxWh5sMCw | מאיר שלמה=UCrxj7fcW_aZJOnW513ofn_Q | אזמרה=UC7OrAnBbRs4x3XLsaggKLrg | אור החיים=UCOAadJ9oU_GNK9BImoxLbNA | מנשה אמון=UCP--7_DzD3uDneXeWGkQY7A | גל עיני=UCKadAPtEb8TTfPrQY3qwKpQ | כסא רחמים/מאזוז=UCnynksYqx9Vpf7zxGKEwBfA | אלון עטיה=UC4vnedD82QivjDMCcdYTYbA | שי רובין=UC-pv1aoDIgg46n4N4Wmbgnw | חזון עובדיה=UCn2y_95ph3aCIQ87Fp7Z_0w | ערכים=UCzcBbfqNUNyC3Vd0SGBTi_Q | יאשיהו פינטו=UCstU9IN5RB984LPVBaaKYlg | יוסף שני=UCCyhr7TQY5noUJDGblrCAWg | משיבת נפש=UCxNV8w1wpKGCJhEpor_JkhA | נחמנסון=UCe8nwUJnAhbe81cxqOyX42w | בזווית אחרת=UCNOivsD14fITHeduq9m9D9Q | ש"י דהן=UCq-bK0UKEmONG_66wLMyHrQ | נויגרשל=UCcozVJcaq1HStJSDhSQVA0Q | החיזוק היומי=UC9ByEBIWxcnjZ2w6DUOluYg | יגאל כהן/יביע אומר=UC-eZEXm3fT7OlHNWd83vB-A | קצר וקולע=UCutWuCb8ZbPJ81Wn5Mz5btw | שיעורי תורה=UCCxmqsqU-ZdXoV3C7VYpirA | סרטונים קצרצרים=UCQ6bfGONm4-ip9PE5G-RlQg | איתן בגדדי=UC1w3mBPXf-wdt3OYxKK1mEg | אבישי שוע=UClWAMhVHCPx5fsGT4giwquA | יזדים=UCYMidCDBQg14YcteshX9rJQ | חיים דינוביץ=UCCrXAYjeB8rTmlwVd8v5s_Q | מרכז הרב=UCcKX015N25dMHsLWLl5-8uA | מוסאיוף רשמי=UCNkaIriazvsyrLvJO52yR_Q | נתנאל בוחניק=UCoAAhgki9B_3bYauU8qwLhQ | איתי בן אהרון=UCwkcG8B9ElAinmvPPvjks1Q | רפאל אביטן=UCb4cp6-9jMECpCG12_uiWBg | יאשיהו פינטו HD=UC2AoJwj5kGdhrXjAJxsJzPA | יוסף ביטון=UCMra2iMU-USl3HcknXZzNNQ | נצח ישראל=UCbRxulHP1WD6b_1YqNYCCpA | הרב זל"א=UCC46CzpgSoR1Ud1rg1PifKw | המאורות=UC48INCr3utAWKJD6005aWBw | בנימין יעקובוב=UCzdSKqHr-1gtPHA9yqynlMg | אליהו עובדיה=UC0RgPSibxqPNEhvzZ7IMqfw | אדיר עמרוצי=UCHX_NkQ3A5Eu5qpNPAIldBg | זיכוי הרבים=UC7rYo5fvrYp5SFtcK2QixVw | שצמן=UC8zV9ymhvrBIzTanw_W9oJQ | מאיר מאזוז=UCInvFXypWmt-Ac0owK8z60A | יניב מלכה=UCE37Sz98B9kSf-aKRVGZDpw | ציון אלגרבלי=UCas3O_f_7cbVsraOF-15s0A | יהדות בבדיקה=UC3cP3ouDxnYt6r9mTimVfWw | מדרשה הגאולה=UCnSxUDYLvmMf_KCM6fnNQpA | ארז כהן=UCG4kE6JbLR5EkIXkDeVYiWg | יוסף חיים גבאי=UChDH71iUH27SAoCCFs8iihg | אברהם זנו=UC2KFrO1g0IO7hoTkUsjH3ww | עץ חיים=UClPf5c_-ophF86xih2vZ9nQ | עופר ארז=UC9awt6yUih0RXJ3zIq088uQ | ברק כהן=UCDkkOxCfpnxUYbIasrkUxMg | ארז רמתי=UChr76rLmgW7cwuR7cJNNEbA | יגאל כהן/ענפים=UCtiLKAo3a80wpkEnzMQ_tTQ | עודד שרבי=UCdTpnLS1VggIuphhyDnVbCw | יורם סרי=UCB1QV9915djzHv0VbI6dnVA | תורת החיים=UCaLEuauVwXYGg_xZPSPmLSA | מדרשת פסגות=UCBrJj_1PAH3yB5NihjttHRg | קדושים תהיו=UCbgdCDAoOoMTgY4nofDRsMQ | פתחי עולם/פייבלזון=UC09WBIadlym--dnak7fSA6Q | יצחק מודיאנו=UCQNTWDNSynjkO9CQpKD7_hQ | ניסים יגן=UCBKvgyvDS9YtXotWGlSAz6g | יצחק פרץ=UCCJZWgOY5tWA5ghm-uwERWg | הלל חיימוב=UCM7p246yAFlu6DXHVEA-IPA | קצרצרים=UCacWa6dX7f1KQh8-ytkozEg | מיכאל רביע=UC3EQautznUo7kMl7UTiQVzg | שלמה לוינשטיין=UCUVtA1Z1fGNbjWpRuRuvuDA | אדיר אלעזר=UCmCRaNdVqzZug9KmE1Y-jvg | רונן אהרון=UCgU3amnDH1pPkQtx22OoFZQ | ברומו של עולם=UC3I7UZBeY_FjoW6R_his6zA | ווכטר=UCEtDOee11d-WSfH4z2G1vhA | יקיר בוטה=UCuWYGfrfiBhhAdIJbvUnmjg | אלמוג לוי=UC56J_vTCHTVy-XjThY8P37A | הרצל חודר=UCScpWOKe7PLlIRIMX4VE5vA | ישראל תמאייב=UCzV9D94mvBj8FISfvyYobjg | גבריאל חיון=UCO1G2W9qlPYXOI1xy9IhsZg | דביר לוי=UCAGJjHxeAAAHksiVqJnvTIQ | יהודה יצחקי=UCuXGhm-XGSBNHuYQyKz6g_Q | בזווית אחרת Z=UCLvtQzxSkSkYl7dVZmFY4ig | ישראל לוי=UCfDajS357a-upAVqHohBYeA | דוד הכהן=UCvzN7g70I-mUmWAm2jHVKCg | מיכאל שושן=UC5BA7D9VqtNOKD-TG-l9-aQ | יצחק חייקה=UCEUNH7hpp-QDmr8eTldwlBA | ראובן גולן=UCXGTjiL6sPTsoesFelh2OCg | שמעון מאמו=UCYsOTav8-wFSOIPhckkRdSQ | גיא נג'ר=UCC2BWMye8Ya8-4M5FB0MCFw | מנחם וולף=UCJiG-6L6yc5vA4YZaeQkk8Q | בניהו שמואלי/דף=UClVSvqv247l1hgaZ3jecbMQ | אברהם בן חמו=UCtU9_u8vZFlwH-KSOcMY4xA | יעקב גלעדי=UCpjKlRRS24zwAIDT_GwWT8Q | שמעון כהן=UCTTrjX79TFjwtwipojOg1Nw | אברהם בן חמו(2)=UCmTNLW57vepFa4IcUp8uTRA | עידו סממה=UCzFOxmOzIuoresg4oVU8bqw | אהבת הרשב"י=UCGo3v-N5EYKNUygzWy-xKpQ | גאולה ברחמים=UCO_56NEiubJvSvH-BLptA4Q | דוד חבושה=UCU4cI4gco4zol8KKWpplhXg | אייל עמרמי=UCODuiISei1pVzOrPypgwK8A | בית אל=UCbo8mGyJcI6y9X8QqLUExxg | אושרי אביכזר=UCEOXKlgPrlctbpG9C-QWyNA | אברהם יצחק=UCI8Q_brLuouy8KYOQVAVN0g | זילברשטיין 4K=UCBMytCaycIcqzUYp6nzBsLg | הרצאות ושיעורים=UCiu9mJVcGr6-e5_839_NkIg | שמעון זרביב=UCBRcgYG9BudOf0-N4MrjiJw | נחמנסון(2)=UCtE3RAfV8sZu6oKaHcD95bg | שלמה אזולאי=UCy8b_I3unz-ts0MfbLLMgrQ | להתענג(גיבוי)=UCsy38FEE_f02aEyZUqyxBmQ | עמית שטרית=UCD3fh295-VKtsJubpdyZGSw | ליאור שמחי=UC7gfGwYD-WHSkoie8F5f-7g | יעקב זיסהולץ=UCf0vafHzgaXTpWBTYxY7DVQ | יוסף מזרחי/קטעים=UCByeeoFX_maOzMSyv7FM0Lg | גאולה ברחמים(2)=UCzbxoWzuaGWBa5HxDrbr2NQ | שמעון כהן(2)=UC1Ti3ohal-u2Jm2nCSRncVw | זוהר הרקיע כולל=UC_PES-CMZd-Vyot2qhmYD5w | אליהו דקל=UChZs2psP7AYrBIKQzDvK5Zg | תומר דוד=UCEIw7ymuGU-z437T-TLrFYQ | עמוס חדד=UCBqlSp7WfbEtEtpmdBO9EfQ | משה נתניאן=UCwEZ3WP7gcMIp9gHEduGNfg | רונן שם טוב=UCau56ZA1ezVzNUTbeftjSMA | אמנון יצחק/קטעים=UC8fkO5cBb4wfQ8Nj7qX6EgQ | יצחק הדר=UC-3PKQnVUoy0P9mRpajTmQA | אהרן ירחי=UCBDxu077Vlzg04XWxtJ-bGg

### הערות לתכנון "כפתורים קבועים"
- ערוצים לא-עבריים (לתייג/לסנן): יוסף מזרחי (אנגלית+עברית), Yaron Reuven, YY Jacobson, Chabad.org (אנגלית), רב חיימוב רוסית. רב-לשוני: TorahAnytime.
- ערוצי "קטעים קצרים/חיזוק" (אולי כפתור "קצר" נפרד): קצר וקולע, קצרצרים, סרטונים קצרצרים, דוד חבושה, קטעים.
- ערוצי אוסף (מערבבים דרשנים — טובים כמאגר, לא ככפתור רב בודד): קול הלשון, TorahAnytime, ערכים, "שיעורי תורה", "הרצאות ושיעורי תורה".
- כפילויות שם לאיחוד: שמעון כהן, אברהם בן חמו, ישראל תמאייב, גאולה ברחמים, בזווית אחרת, נחמנסון, להתענג באהבתך.
