# יומן שגיאות ידועות — סוכן נדל"ן

## תבנית לרישום שגיאה חדשה
```
### [תאריך] — שם השגיאה
**תיאור:** מה קרה
**סביבה:** local / Railway
**שגיאה מדויקת:**
```
error message here
```
**גורם:** מה גרם לזה
**פתרון:** מה עשינו
**מניעה בעתיד:** איך למנוע
---
```

---

## שגיאות פתורות

### 16.12.2026 — הבנייה ב-Railway נכשלת: חבילות bullseye החזירו 404
**תיאור:** push של תוסף הפייסבוק לא עלה. Railway המשיך להריץ את הגרסה מיולי, בלי שום התראה. הדבר היחיד שנראה מבחוץ היה שה-endpoint החדש מחזיר 404.
**סביבה:** Railway (Dockerfile)
**שגיאה מדויקת:**
```
E: Failed to fetch http://deb.debian.org/debian-security/pool/updates/main/n/nss/libnss3_... 404 Not Found
E: Unable to fetch some archives, maybe run apt-get update or try with --fix-missing?
```
**גורם:** `node:20-bullseye`. התמיכה ב-Debian 11 הסתיימה, והחבילות ירדו מהשרתים. ההתקנה של chromium נפלה.
**פתרון:** מעבר ל-`node:20-bookworm`, והסרת chromium מה-Dockerfile (לא בשימוש בשרת, כי יד2 ומדלן נסרקים מקומית).
**מניעה בעתיד:** אחרי כל push לבדוק שהגרסה החדשה באמת עלתה (endpoint חדש עונה / שינוי נראה בדשבורד), ולא להניח. בנייה כושלת לא מורידה את האתר, ולכן לא שמים לב אליה. הקומיטים הקודמים (נובמבר) נגעו רק ב-`local-scraper/`, ולכן לא נפגעו.

---

### 27.05.2026 — ReferenceError: File is not defined
**תיאור:** האפליקציה קרסה ב-Railway מיד בהפעלה
**סביבה:** Railway (Deploy)
**שגיאה מדויקת:**
```
ReferenceError: File is not defined
at /app/node_modules/undici/lib/web/webidl/index.js:537:48
```
**גורם:** Node.js 18 לא תומך ב-`File` כ-global — axios v1.7+ משתמש ב-undici שדורש Node 20
**פתרון:** הוספת `.node-version` עם ערך `20` + עדכון `engines` ב-package.json ל-`>=20.0.0`
**מניעה בעתיד:** תמיד לציין Node 20+ בפרויקטים חדשים עם axios מודרני

---

---

## שגיאות פתוחות / ידועות

### 27.05.2026 — יד2 מחזירה security challenge מ-Railway
**תיאור:** כל בקשה ל-`www.yad2.co.il` מ-Railway US West מחזירה עמוד "אבטחת אתר"
**סביבה:** Railway (Production)
**גורם:** יד2 חוסמת IP-ים זרים
**סטטוס:** בבדיקה — Puppeteer עם Dockerfile עשוי לעקוף (לא נבדק עד הסוף)
**ראה:** `docs/SCRAPING_STATUS.md` לפירוט מלא

---

### 27.05.2026 — nixpkgs chromium לא תואם puppeteer-core
**תיאור:** nixpacks מתקין `chromium` שיוצר wrapper script ב-`/usr/bin/chromium`, לא binary — puppeteer-core נכשל
**שגיאה:** "Browser was not found at the configured executablePath (/usr/bin/chromium)"
**פתרון:** שימוש ב-Dockerfile עם `node:20-bullseye` + `apt-get install chromium`
**מניעה בעתיד:** לא להשתמש ב-nixpkgs לchromium — תמיד Dockerfile עם Debian

---

### 10.06.2026 — מייל מ-Railway נכשל (ETIMEDOUT)
**שגיאה:** nodemailer/Gmail → `ETIMEDOUT` על `CONN`
**גורם:** Railway חוסם פורטי SMTP יוצאים (25/465/587)
**פתרון:** מעבר ל-**Brevo HTTP API** (`BREVO_API_KEY`, POST ל-api.brevo.com/v3/smtp/email)
**מניעה:** ב-Railway — לעולם לא SMTP. תמיד HTTP email API.

---

### 10.06.2026 — WhatsApp (Green API) נכשל מ-Railway: 403 → 404
**שגיאות לפי הסדר:** `403 nginx` (host ישן `api.green-api.com` חוסם Railway) → תוקן ל-`7107.api.greenapi.com` → `404` (מזהה אינסטנס היה 11 תווים במקום 10!) → תוקן → `authorized`
**גורם משולב:** (א) דומיין ישן חוסם IP של Railway (ב) תו עודף ב-`GREEN_API_INSTANCE_ID`
**פתרון:** host = `https://{prefix}.api.greenapi.com` + `.trim()` על env + לוודא אורך (instance=10, token=50)
**מניעה:** 403=host/IP · 401=טוקן · 404=instance. תמיד trim + בדיקת אורך.

---

### 11.06.2026 — דיג'סט 19:30: מייל הגיע, WhatsApp לא
**תסמין:** הדיג'סט המתוזמן שלח מייל אך לא WhatsApp (למרות שבדיקת `?wa=1` עם מספר קשיח עבדה)
**גורם:** המספר שמור כ-`+9720507226589` (972+**0**+מספר). `toChatId` השאיר את ה-0 → `9720507226589@c.us` שאינו תקין. `checkWhatsapp` החזיר `existsWhatsapp:false`. ההודעה "נשלחה" בשקט בלי להגיע.
**פתרון:** `toChatId` מנרמל: הסר non-digits → הסר `972` → הסר `^0+` → הוסף `972`
**מניעה:** תמיד לנרמל מספרים ל-Green API ולהסיר 0 מוביל. לאמת עם `checkWhatsapp` לפני האשמת הטוקן/host.

---

### 27.06.2026 — קישורי מדלן בסיכום מחזירים 404
**תסמין:** סיכום יומי עם 2 דירות שהקישור שלהן מת (404)
**גורם:** פורמט URL שגוי — בניתי `madlan.co.il/listing/{id}` (יחיד). הנכון: `listings/{id}` (רבים). **כל** קישורי מדלן היו שבורים מההתחלה.
**טעות בתחקיר:** בבדיקה קודמת ראיתי 301 (תוספת `/`) ועצרתי — לא עקבתי עד ה-404 הסופי.
**פתרון:** `/listing/` → `/listings/` + `url=excluded.url` ב-upsert (לתקן קיימות) + **אימות קישורים לפני שליחת סיכום** (checkUrl, סינון 404/410).
**מניעה:** (1) תמיד לעקוב אחרי כל שרשרת ההפניות עד הדף הסופי. (2) לאמת קישורים יוצאים לפני כל התראה. (3) Railway חסום ע"י מדלן (403) — אימות מזהה רק 404 ודאי, לא מפיל 403.

---

### 15.11.2026 — יד2: שבועיים בלי דירות חדשות ("הצלחה שקטה")
**תסמין:** אופק ואשתו לא קיבלו התראות. הדירה החדשה האחרונה נכנסה ב-26.10. המשימה המתוזמנת החזירה `LastTaskResult=0` בכל הרצה.
**סביבה:** local-scraper
**מה היה ביומן:**
```
[yad2] אזור 52: 64 מודעות, 2 עמודים
[yad2] 6 מודעות → 6 ברדיוס
[scraper] Railway: 0 חדשות, 0 הוסרו
```
**גורם:** ב-3.11.2026 יד2 שינו את מבנה `__NEXT_DATA__.props.pageProps.feed`. המפתחות `private` ו-`agency` אוחדו למפתח אחד, `yad2`, ונוספו מקומות פרסום חדשים: `kingOfTheHar`, `trio`, `leadingBroker`. `extractApartments` הכיר רק את המפתחות הישנים, ולכן חולצו רק 3 מודעות `platinum` בכל עמוד. אלה מודעות מקודמות שכבר היו ב-DB.
**מבנה הפיד הנוכחי (15.11.2026):** `yad2:40, platinum:3, kingOfTheHar:1, trio:3, booster:0, leadingBroker:3, lookalike:0, yad1:{...listingsByFullMatch}, pagination:{total,totalPages}`
**פתרון:** רשימת `FEED_KEYS` שכוללת את המפתחות החדשים והישנים, הסרת כפילויות לפי `token`, ושורת לוג `מפתחות בפיד: ...` בכל הרצה.
**מניעה:**
1. נוספה אזהרה בלוג: אם חולצו פחות מ-50% מה-`pagination.total`, מופיעה השורה `⚠️ אזהרה ... כנראה מבנה הפיד השתנה`.
2. כשיש תלונה על "אין התראות", לבדוק את היחס בין "X מודעות" (pagination) לבין "Y מודעות →" (מה שחולץ), ולא את קוד היציאה.
3. היה תקדים: ב-4.10 אותה תופעה ל-יומיים.

---

### 6.10.2026 עד 15.11.2026 — מדלן: GraphQL מחזיר HTML (נפתר ✅ ב-15.11)
**שגיאה:** `[madlan] שגיאת GraphQL: Unexpected token '<', "<!DOCTYPE "... is not valid JSON`
**היסטוריה:** כשלים לסירוגין מ-7.7.2026. הצלחה אחרונה: 6.10.2026. מאז כל ההרצות נכשלו.
**גורם:** מדלן הוסיפו **Cloudflare**. בקשת `https` רגילה מ-Node ל-`/api3` מקבלת `403` עם `server: cloudflare` ודף `<title>Just a moment...</title>` (בדיקת JS). ה-endpoint וה-query עצמם לא השתנו.
**פתרון:** `madlan.js` לא משתמש יותר במודול `https`. הוא מקבל את ה-`browser` של Puppeteer (אותו Chrome של יד2), נכנס ל-`madlan.co.il/`, מחכה שהכותרת תפסיק להיות "Just a moment", ואז שולח את ה-GraphQL עם `fetch('/api3')` מתוך הדף. בדיקה ב-15.11: `total 2054`, ו-12 שכירות ברדיוס.
**באג נלווה שתוקן ("הצלחה שקטה"):** `madlan.scrape` תפס את השגיאה, החזיר `[]`, ו-`scraper.js` הוסיף `'מדלן'` ל-`scannedSources`. ה-ingest ב-Railway מוחק דירות של מקור שסומן "נסרק" ולא הופיעו בו. עכשיו כל כשל (לא JSON, שגיאות GraphQL, Cloudflare שלא משחרר תוך 30 שניות) **זורק** שגיאה, ומדלן לא מסומן כנסרק. בלוג יופיע: `[madlan] ⚠️ הסריקה נכשלה, לא מסמן כנסרק`.
**מניעה:**
1. `Unexpected token '<'` = קיבלנו HTML במקום JSON. קודם בודקים `status` ו-`server` של התשובה: `cloudflare` + `Just a moment` = חסימת בוטים, ולא באג בקוד.
2. אם Cloudflare יחמיר ויחסום גם את Chrome headless, האפשרויות לפי הסדר: `headless:false` (חלון מינימלי), ואז פרופיל Chrome קבוע עם cookie `cf_clearance`. לא להתחיל ב-proxy בתשלום.

---

### 10.06.2026 — markNotified סימן "נשלח" גם בכישלון
**גורם:** `sendDailyDigest` קרא ל-markNotified אחרי Promise.all ללא בדיקת הצלחה
**פתרון:** ה-notifiers מחזירים boolean; מסמנים רק אם ערוץ אחד הצליח

---

## לקחים כלליים

1. **Chromium על Railway** — תמיד Dockerfile (Debian), לא nixpacks
2. **יד2/מדלן/Green API** — חוסמים IP אמריקאי של Railway → להריץ מ-IP ישראלי (מקומי)
3. **מייל ב-Railway** — SMTP חסום → Brevo HTTP API
4. **Green API host** — `{prefix}.api.greenapi.com` (בלי מקף), לא api.green-api.com
5. **env ב-Railway** — תמיד `.trim()` + בדיקת אורך (הדבקה גוררת תווים עודפים)
6. **Madlan** — GraphQL `api3` עובד מכל IP; אין `__NEXT_DATA__` באתר
7. **סיכום מלא חוצה-פרויקטים:** `Ofek-GitHub/CLAUDE.md` → "לקחים חוצה-פרויקטים"
