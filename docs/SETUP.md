# הגדרת סביבה — SETUP

_עדכון: 15.11.2026_

המערכת בנויה משני חלקים:

| חלק | איפה רץ | מה עושה |
|-----|---------|---------|
| שרת (`index.js`) | Railway | שמירה, סינון, דשבורד, דיג'סט יומי ב-19:30 (WhatsApp + מייל) |
| סורק מקומי (`local-scraper/`) | המחשב של אופק (IP ישראלי) | סורק יד2 ומדלן כל 30 דקות ושולח ל-`POST /api/ingest` |
| תוסף כרום (`fb-extension/`) | הכרום של אופק, רק כשהוא בקבוצת פייסבוק | מסמן פוסטים מתאימים, "שלח לסוכן" ← `POST /api/fb/save` |

יד2 ומדלן חוסמים את ה-IP האמריקאי של Railway, ולכן הסורק **חייב** לרוץ ממחשב בישראל.

---

## מחשב חדש: הסורק המקומי

**דרישות:** Git, Node 20 (פורטבילי ב-`%USERPROFILE%\tools\node-v20.19.1-win-x64\` או node רגיל ב-PATH), Google Chrome.

```powershell
cd "$env:USERPROFILE\Ofek-GitHub"
git clone https://github.com/ofek7pass-arch/Nadlan-Al-Hazman.git "Nadlan Al Hazman"
cd "Nadlan Al Hazman\local-scraper"
& "$env:USERPROFILE\tools\node-v20.19.1-win-x64\npm.cmd" install   # או: npm install
& "$env:USERPROFILE\tools\node-v20.19.1-win-x64\node.exe" scraper.js  # הרצת בדיקה ידנית
```

- **אין צורך ב-.env לסורק.** כתובת Railway מוגדרת כברירת מחדל בקוד. אפשר לדרוס אותה עם `RAILWAY_URL`.
- **Chrome** מזוהה אוטומטית ב-`%LOCALAPPDATA%\Google\Chrome\Application` או ב-`Program Files`. אם הוא במקום אחר, מגדירים `CHROME_PATH`.
- **הפילטרים** (חדרים, מחיר, מ"ר, רדיוס, עיר) נטענים מ-Railway (`/api/settings`). לא צריך להגדיר אותם מקומית.
- **פרופיל Chrome** (`local-scraper/chrome-profile/`) לא מגובה. הוא נוצר מחדש בהרצה הראשונה, ולא צריך להתחבר לשום אתר.
- `run.bat` משתמש בנתיב יחסי (`%~dp0`) וב-node פורטבילי, ואם הוא לא קיים, ב-node מה-PATH.

### משימה מתוזמנת
```powershell
powershell -ExecutionPolicy Bypass -File "$env:USERPROFILE\.claude\scripts\restore-scheduled-tasks.ps1"
```
יוצר את `NadlanYad2Scraper` כל 30 דקות, ומריץ את `local-scraper\run.bat`. הפלט נכתב ל-`local-scraper\scraper.log`.

### ✅ איך לוודא שזה באמת עובד
**לא לסמוך על `LastTaskResult = 0`.** הוא רק אומר שהסקריפט לא קרס. בנובמבר 2026 הוא היה 0 במשך שבועיים, ולא נכנסה אף דירה.

```powershell
Get-Content "local-scraper\scraper.log" -Tail 12 -Encoding UTF8
```
הרצה תקינה נראית כך:
```
[yad2] אזור 52: 64 מודעות, 2 עמודים
[yad2] מפתחות בפיד: yad2:40, platinum:3, kingOfTheHar:1, trio:3, leadingBroker:3
[yad2] 69 מודעות → 61 ברדיוס
[madlan] סה"כ ארצי: 2054
[madlan] נמצאו 12 שכירות ברדיוס 8 ק"מ מ-גדרה
[scraper] סה"כ 73 מודעות (מקורות שנסרקו: יד2, מדלן)
[scraper] Railway: 0 חדשות, 0 הוסרו
```
- המספר ב-`NN מודעות →` צריך להיות קרוב למספר בשורה הראשונה (עשרות, לא בודדות).
- במדלן `סה"כ ארצי` צריך להיות באלפים.
- ב-`מקורות שנסרקו` צריכים להופיע **שני** המקורות.
- אסור שתופיע שורה עם `⚠️`.
- יד2 ומדלן נסרקים שניהם דרך Chrome. מדלן נמצא מאחורי Cloudflare, ובקשה ישירה מ-Node נחסמת.
- `0 חדשות` בהרצה הראשונה במחשב חדש זה תקין, כי הדירות כבר שמורות ב-Railway.

---

## מחשב חדש: תוסף הכרום לפייסבוק

התוסף לא עובר לבד בין מחשבים, כי הוא לא בחנות של כרום. ההתקנה לוקחת כ-2 דקות:

1. בכרום, לפתוח את `chrome://extensions`
2. להדליק **Developer mode** (מתג בפינה הימנית העליונה)
3. **Load unpacked** ← לבחור את התיקייה `Nadlan Al Hazman\fb-extension`
4. לפתוח קבוצת פייסבוק ולרענן (F5). בפינה השמאלית התחתונה צריכה להופיע בועה כהה: `🏠 X מתאימים · Y אולי`

- אין צורך ב-.env או בהתחברות. כתובת השרת כתובה ב-`fb-extension/background.js`.
- אחרי שינוי בקוד התוסף: `chrome://extensions` ← כפתור הרענון (↻) על התוסף, ואז F5 בפייסבוק.
- בועה אדומה עם ⚠️ = השרת לא ענה. לבדוק שהדשבורד ב-Railway עולה.

---

## השרת (Railway)

Deploy: `git push origin main`. Railway פורס אוטומטית (Dockerfile).

### משתני סביבה ב-Railway (הערכים נמצאים רק ב-Railway → Variables)
| משתנה | תפקיד |
|--------|-------|
| `GREEN_API_INSTANCE_ID` | אינסטנס Green API (10 ספרות) |
| `GREEN_API_TOKEN` | טוקן Green API (50 תווים) |
| `GREEN_API_URL` | host של האינסטנס: `https://{4 ספרות}.api.greenapi.com` |
| `BREVO_API_KEY` | שליחת מייל (Railway חוסם SMTP) |
| `EMAIL_USER` | כתובת השולח (מאומתת ב-Brevo) |
| `EMAIL_PASS` | גיבוי SMTP למקרה שאין `BREVO_API_KEY`. לא עובד מ-Railway (SMTP חסום), רק בהרצה מקומית |
| `PUPPETEER_EXECUTABLE_PATH` | מוגדר בתוך ה-Dockerfile, לא צריך להגדיר אותו ב-Railway |
| `PORT` | מוגדר אוטומטית ע"י Railway |

הנתונים (דירות, הגדרות, נמענים) שמורים ב-Railway Volume ב-`/app/data`, ולא תלויים במחשב המקומי.
