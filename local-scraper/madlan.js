/**
 * מדלן — חילוץ דרך GraphQL API (api3)
 * רץ מקומית עם IP ישראלי. מחזיר מערך דירות מנורמל.
 *
 * מאוקטובר 2026 מדלן מאחורי Cloudflare: בקשת https רגילה מ-Node מקבלת 403 "Just a moment...".
 * לכן נכנסים לאתר עם Chrome אמיתי (אותו דפדפן של יד2), עוברים את בדיקת Cloudflare,
 * ושולחים את ה-GraphQL מתוך הדף עם fetch.
 */
const { haversineKm, baseCoords } = require('./geo');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

const SEARCH_QUERY = `
query Search($q: SearchBulletinQueryInput!) {
  searchBulletinWithUserPreferences(searchQuery: $q) {
    total
    bulletins {
      id price beds area address dealType buildingType propertyType description
      parking
      locationPoint { lat lng }
      extendedAmenities { name }
      structuredAddress { city streetName streetNumber text }
      images { imageUrl }
    }
  }
}`;

// מיפוי slugs של מדלן ↔ שמות נוחויות בעברית (שתואמים ל-AMENITY_KEYWORDS בפילטר)
const AMENITY_SLUG_HEB = {
  'elevator':      'מעלית',
  'parking':       'חניה',
  'garage':        'חניה',
  'secure-room':   'ממ"ד',
  'mamak':         'ממ"ד',
  'miklat':        'ממ"ד',
  'balcony-areas': 'מרפסת',
  'garden-areas':  'חצר',
  'warehouse-areas': 'מחסן',
};

function buildTags(bulletin) {
  const tags = [];
  if (bulletin.parking) tags.push({ name: 'חניה' });
  (bulletin.extendedAmenities || []).forEach(a => {
    const heb = AMENITY_SLUG_HEB[a.name];
    if (heb && !tags.some(t => t.name === heb)) tags.push({ name: heb });
  });
  return tags;
}

// פותח את מדלן בדפדפן ומחכה שבדיקת Cloudflare תעבור
async function openSession(browser) {
  const page = await browser.newPage();
  await page.setUserAgent(UA);
  await page.goto('https://www.madlan.co.il/', { waitUntil: 'networkidle2', timeout: 45000 });
  for (let i = 0; i < 15 && /just a moment/i.test(await page.title()); i++) {
    await new Promise(r => setTimeout(r, 2000));
  }
  if (/just a moment/i.test(await page.title())) {
    await page.close();
    throw new Error('Cloudflare לא שחרר את הדף אחרי 30 שניות');
  }
  return page;
}

async function gqlPage(page, filters, offset) {
  const variables = {
    q: {
      limit: 200,
      offset,
      userPreferences: {
        location: [],
        attributes: [
          { operator: 'RANGE', field: 'price', intent: 'MUST', value: [filters.price.min, filters.price.max] },
          { operator: 'RANGE', field: 'beds',  intent: 'MUST', value: [filters.rooms.min, filters.rooms.max] },
        ],
      },
    },
  };
  const r = await page.evaluate(async (query, variables) => {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 20000);
    try {
      const res = await fetch('/api3', {
        method: 'POST', signal: ctrl.signal,
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ query, variables }),
      });
      return { status: res.status, text: await res.text() };
    } catch (e) { return { status: 0, text: String(e) }; }
    finally { clearTimeout(t); }
  }, SEARCH_QUERY, variables);

  let json;
  try { json = JSON.parse(r.text); }
  catch { throw new Error(`HTTP ${r.status}, לא JSON: ${r.text.slice(0, 80).replace(/\s+/g, ' ')}`); }
  if (json.errors?.length) throw new Error(`GraphQL errors: ${json.errors.map(e => e.message).join('; ')}`);
  const data = json?.data?.searchBulletinWithUserPreferences;
  if (!data || !Array.isArray(data.bulletins)) throw new Error('תשובה בלי searchBulletinWithUserPreferences');
  return data;
}

function isCity(bulletin, cityName) {
  if (!cityName) return true;
  const addr = bulletin.address || '';
  const city = addr.split(', ').slice(-1)[0] || '';
  return city === cityName || city.startsWith(cityName + ' ');
}

// בתוך הרדיוס סביב עיר הבסיס (אם יש קואורדינטות). אחרת fallback לשם עיר.
function inRadius(bulletin, base, radiusKm) {
  if (!base) return isCity(bulletin, base?.cityName);
  const p = bulletin.locationPoint;
  if (!p || p.lat == null || p.lng == null) return false;
  return haversineKm(base.lat, base.lon, p.lat, p.lng) <= radiusKm;
}

// זורק שגיאה אם הסריקה לא הושלמה, כדי שהקורא לא יסמן את מדלן כ"נסרק".
// סימון כזה גורם ל-Railway למחוק דירות מדלן קיימות כאילו נעלמו.
async function scrape(filters, browser) {
  const cityName = filters.cityName || '';
  const radiusKm = filters.radiusKm || 0;
  const base = baseCoords(cityName);
  const useRadius = base && radiusKm > 0;
  if (!useRadius) console.warn(`[madlan] אין רדיוס (base=${!!base}, radiusKm=${radiusKm}) — סינון לפי שם עיר`);

  let total = null, offset = 0;
  const matched = [];

  const session = await openSession(browser);
  try {
    while (true) {
      if (total !== null && offset >= total) break;

      // שגיאה כאן עוצרת את כל הסריקה. גם תוצאה חלקית לא מסומנת כ"נסרק"
      const page = await gqlPage(session, filters, offset);

      if (total === null) {
        total = page.total;
        console.log(`[madlan] סה"כ ארצי: ${total}`);
      }
      if (!page.bulletins.length) break; // הגנה מלולאה אינסופית

      const hits = page.bulletins.filter(b =>
        b.dealType === 'unitRent' &&
        (useRadius ? inRadius(b, base, radiusKm) : isCity(b, cityName))
      );
      matched.push(...hits);
      offset += 200;
    }
  } finally {
    await session.close();
  }

  console.log(`[madlan] נמצאו ${matched.length} שכירות ${useRadius ? `ברדיוס ${radiusKm} ק"מ מ-${cityName}` : `ב-${cityName}`}`);

  return matched.map(b => ({
    id:          `madlan_${b.id}`,
    source:      'מדלן',
    address:     b.address || '',
    price:       parseInt(b.price) || 0,
    rooms:       parseFloat(b.beds) || 0,
    size_sqm:    parseInt(b.area) || 0,
    url:         `https://www.madlan.co.il/listings/${b.id}`,
    image_url:   b.images?.[0]?.imageUrl || '',
    description: b.description || '',
    lat:         b.locationPoint?.lat,
    lon:         b.locationPoint?.lng,
    raw:         { property_group: b.propertyType || b.buildingType || '', tags: buildTags(b) },
  }));
}

module.exports = { scrape };
