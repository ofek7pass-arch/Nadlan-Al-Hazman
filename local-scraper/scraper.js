/**
 * סקריפט מקומי — יד2 גדרה
 * רץ על המחשב עם Chrome ישראלי, שולח תוצאות ל-Railway
 *
 * הרצה: node scraper.js
 * הגדר RAILWAY_URL בקובץ .env
 */

const puppeteer = require('puppeteer-core');
const https     = require('https');
const path      = require('path');
const fs        = require('fs');
const madlan    = require('./madlan');
const { haversineKm, baseCoords } = require('./geo');

// ── הגדרות ──────────────────────────────────────────────────────
// Chrome: CHROME_PATH אם הוגדר, אחרת המיקום הראשון שקיים (התקנה למשתמש או לכל המחשב)
const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Google\\Chrome\\Application\\chrome.exe'),
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
].filter(Boolean);
const CHROME = CHROME_CANDIDATES.find(p => fs.existsSync(p));
if (!CHROME) {
  console.error(`[scraper] Chrome לא נמצא. נבדקו: ${CHROME_CANDIDATES.join(' | ')}. הגדר CHROME_PATH`);
  process.exit(1);
}
const RAILWAY_URL  = (process.env.RAILWAY_URL || 'https://nadlan-al-hazman-production.up.railway.app').replace(/\/$/, '');

// תתי-אזורים ביד2 לסריקה (ניתן להרחיב). 52 = אזור גדרה-יבנה (כולל גן יבנה).
// כל אזור: { slug: region-slug ל-URL, area: קוד תת-אזור }
const YAD2_AREAS = [
  { slug: 'south', area: '52' }, // גדרה, יבנה, גן יבנה, בני עי"ש והסביבה
];

// ── fetch settings מ-Railway ────────────────────────────────────
function fetchSettings() {
  return new Promise((resolve, reject) => {
    https.get(`${RAILWAY_URL}/api/settings`, { headers: { Accept: 'application/json' } }, (res) => {
      let d = ''; res.on('data', c => d += c);
      res.on('end', () => { try { resolve(JSON.parse(d)); } catch(e) { reject(e); } });
    }).on('error', reject);
  });
}

// ── שליחת תוצאות ל-Railway ──────────────────────────────────────
function sendToRailway(payload) {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify(payload);
    const u = new URL(`${RAILWAY_URL}/api/ingest`);
    const req = https.request({
      hostname: u.hostname, path: u.pathname, method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) }
    }, (res) => {
      let d = ''; res.on('data', c => d += c);
      res.on('end', () => resolve(JSON.parse(d)));
    });
    req.on('error', reject);
    req.write(body); req.end();
  });
}

// ── סריקת דף יד2 ────────────────────────────────────────────────
function buildUrl(areaDef, filters, page = 1) {
  const p = new URLSearchParams({
    area:     areaDef.area,
    minRooms: filters.rooms?.min ?? 2,
    maxRooms: filters.rooms?.max ?? 7,
    minPrice: filters.price?.min ?? 3000,
    maxPrice: filters.price?.max ?? 10000,
    page,
  });
  if (filters.sizeSqm?.min > 0) p.set('minSquareMeter', filters.sizeSqm.min);
  if (filters.sizeSqm?.max > 0) p.set('maxSquareMeter', filters.sizeSqm.max);
  return `https://www.yad2.co.il/realestate/rent/${areaDef.slug}?${p}`;
}

// מפתחות הפיד של יד2. ב-11/2026 יד2 איחדו את private+agency למפתח אחד בשם yad2
// והוסיפו מקומות פרסום חדשים. נשארים גם המפתחות הישנים למקרה שיחזרו.
const FEED_KEYS = ['yad2', 'private', 'agency', 'platinum', 'booster', 'kingOfTheHar', 'trio', 'leadingBroker'];

function extractApartments(feed) {
  const raw = [
    ...FEED_KEYS.flatMap(k => Array.isArray(feed[k]) ? feed[k] : []),
    ...((feed.yad1?.listingsByTiersMatch) || []),
    ...((feed.yad1?.listingsByFullMatch) || []),
  ];
  // אותה מודעה יכולה להופיע גם כמקודמת וגם ברשימה הרגילה
  const seen = new Set();
  const items = raw.filter(a => {
    const key = a?.token || a?.orderId;
    if (!key || seen.has(key)) return false;
    seen.add(key); return true;
  });
  return items.map(a => {
    const c = a.address?.coords || {};
    return {
      id:          `yad2_${a.token || a.orderId}`,
      source:      'יד2',
      address:     [a.address?.street?.text, a.address?.house?.number, a.address?.city?.text].filter(Boolean).join(' '),
      price:       parseInt(a.price) || 0,
      rooms:       parseFloat(a.additionalDetails?.roomsCount) || 0,
      size_sqm:    parseInt(a.additionalDetails?.squareMeter) || 0,
      url:         `https://www.yad2.co.il/item/${a.token || a.orderId}`,
      image_url:   a.metaData?.coverImage || '',
      description: a.additionalDetails?.property?.text || '',
      lat:         c.lat,
      lon:         c.lon,
      raw:         { property_group: a.additionalDetails?.property?.text, tags: a.tags || [] },
    };
  });
}

// טוען עמוד יד2 בודד; מנסה שוב אם ShieldSquare חוסם (אין __NEXT_DATA__)
async function loadPage(browser, url, attempts = 3) {
  for (let i = 1; i <= attempts; i++) {
    const page = await browser.newPage();
    await page.setUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36');
    try {
      await page.goto(url, { waitUntil: 'networkidle2', timeout: 30000 });
      const result = await page.evaluate(() => {
        const nd = document.getElementById('__NEXT_DATA__');
        if (!nd) return null;
        const d = JSON.parse(nd.textContent);
        const pp = d?.props?.pageProps || {};
        return { feed: pp.feed || {}, pagination: pp.feed?.pagination };
      });
      if (result) return result;
      console.warn(`[yad2] ניסיון ${i}/${attempts}: ShieldSquare challenge, מנסה שוב...`);
    } catch (e) {
      console.warn(`[yad2] ניסיון ${i}/${attempts} נכשל: ${e.message}`);
    } finally {
      await page.close();
    }
    await new Promise(r => setTimeout(r, 2000));
  }
  return null;
}

async function scrapeArea(browser, areaDef, filters) {
  const areaApts = [];
  let totalPages = 1;
  let reportedTotal = 0;

  for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
    const url = buildUrl(areaDef, filters, pageNum);
    const result = await loadPage(browser, url);
    if (!result) {
      console.warn(`[yad2] אזור ${areaDef.area} עמוד ${pageNum}: נכשל`);
      if (pageNum === 1) return null; // האזור כולו נכשל
      break;
    }
    if (pageNum === 1 && result.pagination?.totalPages) {
      totalPages = Math.min(result.pagination.totalPages, 10);
      if (totalPages === result.pagination.totalPages) reportedTotal = result.pagination.total || 0;
      console.log(`[yad2] אזור ${areaDef.area}: ${result.pagination.total} מודעות, ${totalPages} עמודים`);
    }
    areaApts.push(...extractApartments(result.feed));
    if (pageNum === 1) {
      const arrays = Object.entries(result.feed).filter(([, v]) => Array.isArray(v) && v.length).map(([k, v]) => `${k}:${v.length}`);
      console.log(`[yad2] מפתחות בפיד: ${arrays.join(', ')}`);
    }
  }
  // הגנה מ"הצלחה שקטה": אם יד2 משנים שוב את מבנה הפיד, נראה את זה בלוג
  if (reportedTotal && areaApts.length < reportedTotal * 0.5) {
    console.warn(`[yad2] ⚠️ אזהרה: יד2 מדווחים ${reportedTotal} מודעות אבל חולצו רק ${areaApts.length}. כנראה מבנה הפיד השתנה`);
  }
  return areaApts;
}

// סורק את כל האזורים. מחזיר { apts, ok } — ok=false אם אף אזור לא נסרק
async function scrapeYad2(browser, filters) {
  const all = [];
  let anyOk = false;
  for (const areaDef of YAD2_AREAS) {
    const apts = await scrapeArea(browser, areaDef, filters);
    if (apts !== null) { anyOk = true; all.push(...apts); }
  }
  return { apts: all, ok: anyOk };
}

// ── main ─────────────────────────────────────────────────────────
async function main() {
  console.log(`[scraper] מתחיל סריקה — ${new Date().toLocaleString('he-IL')}`);

  // טען הגדרות מ-Railway
  let settings;
  try {
    settings = await fetchSettings();
    console.log('[scraper] הגדרות נטענו מ-Railway');
  } catch (e) {
    console.error('[scraper] לא הצלחתי לטעון הגדרות:', e.message);
    process.exit(1);
  }

  const filters = settings.filters;
  const radiusKm = filters.radiusKm || 0;
  const base = baseCoords(filters.cityName);

  // סינון רדיוס: מודעה בתוך radiusKm מעיר הבסיס (אם יש קואורדינטות לשתיהן)
  function withinRadius(apt) {
    if (!base || !radiusKm) return true;          // אין רדיוס מוגדר → לא מסננים
    if (apt.lat == null || apt.lon == null) return true; // אין קואורדינטות → לא מסננים החוצה
    return haversineKm(base.lat, base.lon, apt.lat, apt.lon) <= radiusKm;
  }

  const apartments = [];
  const scannedSources = [];

  // ── יד2 (Puppeteer + Chrome) ──
  const browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: 'new',
    userDataDir: path.join(__dirname, 'chrome-profile'),
    args: ['--no-sandbox', '--disable-blink-features=AutomationControlled'],
  });
  try {
    const { apts, ok } = await scrapeYad2(browser, filters);
    if (ok) {
      const inRadius = apts.filter(withinRadius);
      apartments.push(...inRadius);
      scannedSources.push('יד2');
      console.log(`[yad2] ${apts.length} מודעות → ${inRadius.length} ברדיוס`);
    } else {
      console.warn('[yad2] כל האזורים נכשלו — לא מסמן כנסרק (לא נמחק מ-DB)');
    }
  } catch (e) {
    console.error('[yad2] שגיאה:', e.message);
  }

  // ── מדלן (GraphQL דרך Chrome בגלל Cloudflare) — כבר מסונן לרדיוס בתוך madlan.scrape ──
  // רק אם הסריקה הושלמה מסמנים 'מדלן' כנסרק. אחרת Railway היה מוחק דירות מדלן קיימות
  try {
    const madlanApts = await madlan.scrape(filters, browser);
    apartments.push(...madlanApts);
    scannedSources.push('מדלן');
  } catch (e) {
    console.error('[madlan] ⚠️ הסריקה נכשלה, לא מסמן כנסרק (לא נמחק מ-DB):', e.message);
  } finally {
    await browser.close();
  }

  // העשרת כל מודעה במרחק מעיר הבסיס (למיון בטאב — הקרובות קודם)
  if (base) {
    apartments.forEach(a => {
      if (a.lat != null && a.lon != null) {
        a.distance_km = Math.round(haversineKm(base.lat, base.lon, a.lat, a.lon) * 10) / 10;
      }
    });
  }

  console.log(`[scraper] סה"כ ${apartments.length} מודעות (מקורות שנסרקו: ${scannedSources.join(', ') || '—'})`);

  // שלח ל-Railway (כולל אילו מקורות נסרקו — לתיקוף/מחיקת שנעלמו)
  try {
    const result = await sendToRailway({ apartments, scannedSources });
    console.log(`[scraper] Railway: ${result.saved} חדשות, ${result.removed} הוסרו`);
  } catch (e) {
    console.error('[scraper] שגיאה בשליחה ל-Railway:', e.message);
  }
}

main().catch(err => { console.error('[scraper] שגיאה:', err.message); process.exit(1); });
