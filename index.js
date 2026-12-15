require('dotenv').config();
const express = require('express');
const cron    = require('node-cron');
const fs      = require('fs');
const path    = require('path');

const yad2Scraper     = require('./scrapers/yad2');
const madlanScraper   = require('./scrapers/madlan');
const telegramScraper = require('./scrapers/telegram');
const { applyFilters } = require('./filters/filter');
const { isNew, save, getUnnotified, markNotified, getRecent, removeStaleBySources, removeByIds } = require('./db/database');
const whatsapp = require('./notifiers/whatsapp');
const email    = require('./notifiers/email');

const DEFAULT_CONFIG_PATH = path.join(__dirname, 'config.json');
const DATA_DIR = path.join(__dirname, 'data');
const CONFIG_PATH = path.join(DATA_DIR, 'config.json');

function loadConfig() {
  const defaults = JSON.parse(fs.readFileSync(DEFAULT_CONFIG_PATH, 'utf8'));
  if (!fs.existsSync(CONFIG_PATH)) return defaults;

  // ממזגים מעל ברירת המחדל — כך notifications (נמענים) לעולם לא נעלמים
  // גם אם הממשק שמר רק sources+filters.
  const saved = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
  return {
    ...defaults,
    ...saved,
    filters:       { ...defaults.filters, ...(saved.filters || {}) },
    notifications: { ...defaults.notifications, ...(saved.notifications || {}) },
  };
}
function saveConfig(data) {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(data, null, 2));
}

// ── CORE SCAN ────────────────────────────────────────────────
// יד2 ומדלן נסרקים ע"י הסקריפט המקומי (IP ישראלי) ונכנסים דרך /api/ingest.
// כאן רץ רק טלגרם — קל ועובד מ-Railway.
async function runScan() {
  const config = loadConfig();
  const { filters, sources } = config;
  console.log('[scan] מתחיל סריקת טלגרם...');

  let results = [];
  if (sources.telegram) {
    try {
      results = await telegramScraper.scrape(sources);
    } catch (err) {
      console.error('[scan] טלגרם נכשל:', err.message);
    }
  }

  const filtered = applyFilters(results, filters);
  const newOnes  = filtered.filter(apt => isNew(apt.id));

  newOnes.forEach(apt => save(apt));
  console.log(`[scan] טלגרם: ${results.length} תוצאות → ${filtered.length} אחרי פילטר → ${newOnes.length} חדשות`);
  return newOnes;
}

// ── DAILY DIGEST ─────────────────────────────────────────────
async function sendDailyDigest() {
  const config = loadConfig();
  let unnotified = getUnnotified();
  if (!unnotified.length) {
    console.log('[digest] אין דירות חדשות לשליחה');
    return;
  }

  // אימות קישורים לפני שליחה — סינון מודעות מתות (404/410) כדי לא לשלוח תוכן סרק
  // פייסבוק לא נבדק: בלי חשבון מחובר, פוסט בקבוצה סגורה עלול להיראות "לא נמצא" ולהימחק בטעות.
  const checked = await Promise.all(unnotified.map(async a => ({
    a,
    r: /facebook\.com/.test(a.url || '') ? { status: 'skip-fb' } : await checkUrl(a.url),
  })));
  const deadIds = checked.filter(x => x.r.status === 404 || x.r.status === 410).map(x => x.a.id);
  if (deadIds.length) {
    removeByIds(deadIds);           // מוחק מ-DB כדי שלא יופיעו גם בטאב
    markNotified(deadIds);          // ליתר ביטחון — שלא ייכנסו לדיג'סט הבא
    unnotified = checked.filter(x => !(x.r.status === 404 || x.r.status === 410)).map(x => x.a);
    console.warn(`[digest] סוננו ${deadIds.length} קישורים מתים (404). נותרו ${unnotified.length}`);
  }
  if (!unnotified.length) {
    console.log('[digest] אחרי סינון — אין דירות תקפות לשליחה');
    return;
  }

  console.log(`[digest] שולח ${unnotified.length} דירות...`);
  const [waOk, emailOk] = await Promise.all([
    whatsapp.sendDigest(unnotified, config),
    email.sendDigest(unnotified, config)
  ]);
  // מסמנים כנשלח רק אם לפחות ערוץ אחד הצליח — אחרת ננסה שוב בדיג'סט הבא
  if (waOk || emailOk) {
    markNotified(unnotified.map(a => a.id));
    console.log(`[digest] סומן כנשלח (WhatsApp=${waOk}, מייל=${emailOk})`);
  } else {
    console.warn('[digest] שתי השליחות נכשלו — לא מסמן כנשלח, ננסה שוב');
  }
}

// ── EXPRESS SERVER ────────────────────────────────────────────
const app = express();
app.use(express.json({ limit: '15mb' })); // מאות מודעות ברדיוס — חורג מ-100kb ברירת מחדל
app.use(express.static(path.join(__dirname, 'public')));

// GET הגדרות
app.get('/api/settings', (req, res) => {
  res.json(loadConfig());
});

// POST שמירת הגדרות
app.post('/api/settings', (req, res) => {
  try {
    saveConfig(req.body);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET תוצאות אחרונות — כל המודעות הפעילות (ממוין לפי קרבה)
app.get('/api/results', (req, res) => {
  res.json(getRecent(500));
});

// POST סריקה ידנית
app.post('/api/scan', async (req, res) => {
  try {
    const newOnes = await runScan();
    res.json({ found: newOnes.length, apartments: newOnes });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET debug — מה הסריקה מחזירה לפני פילטר
app.get('/api/debug-scan', async (req, res) => {
  try {
    const config = loadConfig();
    const { filters, sources } = config;
    const scrapers = [];
    const wrap = (name, p) => p
      .then(r => ({ source: name, count: r.length, sample: r.slice(0, 2) }))
      .catch(e => ({ source: name, count: 0, error: e.message }));
    if (sources.yad2)     scrapers.push(wrap('יד2',   yad2Scraper.scrape(filters)));
    if (sources.madlan)   scrapers.push(wrap('מדלן',  madlanScraper.scrape(filters)));
    if (sources.telegram) scrapers.push(wrap('טלגרם', telegramScraper.scrape(sources)));
    const results = await Promise.allSettled(scrapers);
    res.json(results.map(r => r.status === 'fulfilled' ? r.value : { error: r.reason?.message }));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST קבלת תוצאות מהסקריפט המקומי (יד2 + מדלן)
// תומך בשני פורמטים: מערך ישן, או { apartments, scannedSources }
app.post('/api/ingest', (req, res) => {
  try {
    const body = req.body;
    const apartments = Array.isArray(body) ? body : (body.apartments || []);
    const scannedSources = Array.isArray(body) ? [] : (body.scannedSources || []);
    if (!Array.isArray(apartments)) return res.status(400).json({ error: 'expected array' });

    const config = loadConfig();
    const { applyFilters } = require('./filters/filter');
    const filtered = applyFilters(apartments, config.filters);

    // ספירת חדשות (לפני ה-upsert) — לדיווח
    const newCount = filtered.filter(apt => isNew(apt.id)).length;

    // upsert — שומר חדשות, מעדכן מחיר/פרטים + last_seen לקיימות
    filtered.forEach(apt => save(apt));

    // תיקוף: ממקורות שנסרקו בהצלחה — מחיקת מודעות שלא נראו בסריקה (נמחקו/יצאו מטווח)
    const seenIds = filtered.map(a => a.id);
    const removed = removeStaleBySources(scannedSources, seenIds);

    console.log(`[ingest] קיבלנו ${apartments.length} → ${filtered.length} פילטר → ${newCount} חדשות, ${removed} הוסרו (מקורות: ${scannedSources.join(',') || '—'})`);
    res.json({ received: apartments.length, filtered: filtered.length, saved: newCount, removed });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── פייסבוק (תוסף הכרום fb-extension) ──────────────────────────
// התוסף קורא את הפוסטים שמוצגים למשתמש בקבוצה, ושולח את הטקסט לבדיקה.
const { checkPost, toApartment } = require('./filters/fbPost');
const FB_ID = /^fb_[A-Za-z0-9_-]{3,64}$/;

// POST בדיקת פוסטים מול הקריטריונים. לא שומר כלום.
// גוף: { group, posts: [{ id, text }] }  →  { results: [{ id, verdict, no, missing, ..., known }] }
app.post('/api/fb/check', (req, res) => {
  try {
    const posts = Array.isArray(req.body?.posts) ? req.body.posts.slice(0, 50) : [];
    const group = String(req.body?.group || '').slice(0, 200);
    const { filters } = loadConfig();
    const results = posts
      .filter(p => p && FB_ID.test(p.id) && typeof p.text === 'string')
      .map(p => {
        const r = checkPost(p.text.slice(0, 5000), group, filters);
        return {
          id: p.id,
          verdict: r.verdict,
          no: r.no,
          missing: r.missing,
          amenities: r.amenities || [],
          place: r.place,
          distance_km: r.distance_km,
          price: r.parsed.price,
          rooms: r.parsed.rooms,
          size_sqm: r.parsed.size_sqm,
          known: !isNew(p.id),
        };
      });
    res.json({ results });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST שמירת פוסט שהמשתמש בחר ("שלח לסוכן"). עוקף את הפילטר, כי המשתמש החליט.
// נכנס לטאב התוצאות ולדיג'סט היומי כמו כל דירה.
app.post('/api/fb/save', (req, res) => {
  try {
    const { id, text, url, group } = req.body || {};
    if (!FB_ID.test(id || '') || typeof text !== 'string' || !text.trim()) {
      return res.status(400).json({ error: 'חסר id או text' });
    }
    // קישור ריק היה מפיל את בדיקת הקישורים בדיג'סט, לכן תמיד יש קישור לפייסבוק
    const cleanUrl = /^https:\/\/(www\.|m\.)?facebook\.com\//.test(url || '') ? url : 'https://www.facebook.com/groups/';
    const apt = toApartment({ id, text, url: cleanUrl, group: String(group || '').slice(0, 200) }, loadConfig().filters);
    const wasNew = isNew(id);
    save(apt);
    console.log(`[fb] ${wasNew ? 'נשמר' : 'עודכן'} ${id}: ${apt.address || '?'} ${apt.price || '?'}₪ ${apt.rooms || '?'} חד'`);
    res.json({ ok: true, new: wasNew });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET בדיקת תצורת התראות — בוליאני בלבד, ללא ערכים, ללא שליחה
app.get('/api/notif-check', async (req, res) => {
  const config = loadConfig();
  const axios = require('axios');

  // בדיקת חיבוריות Green API מ-Railway (HTTP, ללא שליחת הודעה)
  let whatsappState = null;
  const rawIid = process.env.GREEN_API_INSTANCE_ID || '', rawTok = process.env.GREEN_API_TOKEN || '';
  const iid = rawIid.trim(), tok = rawTok.trim();
  if (iid && tok) {
    const host = process.env.GREEN_API_URL || 'https://7107.api.greenapi.com';
    try {
      const r = await axios.get(`${host}/waInstance${iid}/getStateInstance/${tok}`, { timeout: 10000 });
      whatsappState = `${host} → ${r.data?.stateInstance || JSON.stringify(r.data)}`;
    } catch (e) {
      whatsappState = `${host} → ERR ${e.response?.status || e.code} | iidLen=${iid.length}(raw${rawIid.length}) tokLen=${tok.length}(raw${rawTok.length})`;
    }
  }

  res.json({
    version: 'self-test-12',
    env: {
      GREEN_API_INSTANCE_ID: !!iid,
      GREEN_API_TOKEN:       !!tok,
      EMAIL_USER:            !!process.env.EMAIL_USER,
      EMAIL_PASS:            !!process.env.EMAIL_PASS,
    },
    whatsappState,
    recipients: (config.notifications?.recipients || []).map(r => ({ name: r.name, enabled: r.enabled !== false, hasPhone: !!r.phone, hasEmail: !!r.email })),
    unnotifiedCount: getUnnotified().length,
  });
});

// בודק אם URL חי (עוקב הפניות, מחזיר סטטוס סופי). למניעת קישורי סרק בסיכום.
function checkUrl(url) {
  return new Promise((resolve) => {
    const visit = (u, depth) => {
      if (depth > 4) return resolve({ ok: false, status: 'too-many-redirects' });
      const lib = u.startsWith('https') ? require('https') : require('http');
      const req = lib.get(u, { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/124 Safari/537.36', 'Accept-Language': 'he-IL' }, timeout: 10000 }, (res) => {
        if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
          res.destroy();
          const next = res.headers.location.startsWith('http') ? res.headers.location : new URL(res.headers.location, u).href;
          return visit(next, depth + 1);
        }
        res.destroy();
        resolve({ ok: res.statusCode === 200, status: res.statusCode });
      });
      req.on('error', (e) => resolve({ ok: false, status: e.code || 'err' }));
      req.on('timeout', () => { req.destroy(); resolve({ ok: false, status: 'timeout' }); });
    };
    visit(url, 0);
  });
}

// GET בדיקת נגישות מ-Railway לאתרים (לקבוע איפה לאמת קישורים)
app.get('/api/url-check', async (req, res) => {
  const u = req.query.u;
  if (!u) return res.json({ error: 'missing u' });
  res.json({ url: u, ...(await checkUrl(u)) });
});

// POST שליחת דיג'סט ידנית (לבדיקה)
app.post('/api/send-digest', async (req, res) => {
  try {
    // ?dryrun=1 — מריץ את אימות הקישורים בלבד, ללא שליחה (לבדיקה)
    if (req.query.dryrun === '1') {
      const list = getUnnotified();
      const checked = await Promise.all(list.map(async a => ({ id: a.id, source: a.source, url: a.url, ...(await checkUrl(a.url)) })));
      const dead = checked.filter(x => x.status === 404 || x.status === 410);
      return res.json({
        total: list.length,
        dead: dead.length,
        valid: list.length - dead.length,
        deadSample: dead.slice(0, 5),
        statusBreakdown: checked.reduce((m, x) => { m[x.status] = (m[x.status] || 0) + 1; return m; }, {}),
      });
    }
    // ?self=1 — בדיקת Brevo: מייל ל-ofek7pass בלבד, מחזיר שגיאה אמיתית אם יש
    if (req.query.self === '1') {
      const axios = require('axios');
      if (!process.env.BREVO_API_KEY) {
        return res.json({ ok: false, mode: 'self-test', error: 'BREVO_API_KEY חסר ב-Railway' });
      }
      try {
        const r = await axios.post('https://api.brevo.com/v3/smtp/email', {
          sender: { name: 'סוכן נדל"ן', email: process.env.EMAIL_USER || 'ofek7pass@gmail.com' },
          to: [{ email: 'ofek7pass@gmail.com' }],
          subject: '🏠 בדיקת סוכן נדל"ן',
          htmlContent: '<div dir="rtl">אם קיבלת מייל זה — מנגנון המייל (Brevo) עובד ✓</div>',
        }, { headers: { 'api-key': process.env.BREVO_API_KEY, 'content-type': 'application/json' }, timeout: 15000 });
        return res.json({ ok: true, mode: 'self-test', messageId: r.data?.messageId });
      } catch (e) {
        return res.json({ ok: false, mode: 'self-test', status: e.response?.status, error: JSON.stringify(e.response?.data) || e.message });
      }
    }
    // ?wa=1 — בדיקת WhatsApp מ-Railway: שולח לפורמט השמור האמיתי (בוחן את toChatId)
    if (req.query.wa === '1') {
      const ok = await whatsapp.sendMessage('+9720507226589', '🏠 בדיקת סוכן נדל"ן מ-Railway — אם קיבלת, WhatsApp עובד ✓');
      return res.json({ ok, mode: 'wa-self-test', sentTo: '+9720507226589' });
    }
    await sendDailyDigest();
    res.json({ ok: true, mode: 'full' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── SCHEDULER ────────────────────────────────────────────────
// סריקה כל 10 דקות
cron.schedule('*/10 * * * *', () => {
  runScan().catch(err => console.error('[cron scan]', err.message));
});

// דיג'סט יומי ב-19:30
cron.schedule('30 19 * * *', () => {
  sendDailyDigest().catch(err => console.error('[cron digest]', err.message));
}, { timezone: 'Asia/Jerusalem' });

// ── START ─────────────────────────────────────────────────────
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`🏠 סוכן נדל"ן פועל על פורט ${PORT}`);
  console.log(`   ממשק: http://localhost:${PORT}`);
  runScan().catch(console.error);
});
