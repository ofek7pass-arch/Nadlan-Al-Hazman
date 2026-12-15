/**
 * פוסטים מקבוצות פייסבוק: חילוץ פרטים מטקסט חופשי ובדיקה מול הקריטריונים.
 *
 * הפוסטים מגיעים מתוסף הכרום (fb-extension), שקורא את מה שמוצג למשתמש
 * על המסך. אין כאן סריקה של פייסבוק. ראה docs/DECISIONS.md.
 *
 * תוצאה אפשרית לכל פוסט:
 *   match - כל הפרטים ידועים ומתאימים
 *   maybe - שום דבר לא סותר, אבל חסר מחיר / חדרים / מיקום
 *   no    - משהו סותר (מחיר, חדרים, עיר מחוץ לרדיוס, למכירה, מחפש דירה...)
 *   skip  - לא נראה כמו מודעת נדל"ן בכלל
 */
const { matchesPropertyType, hasAmenity, PROPERTY_TYPE_KEYWORDS } = require('./filter');
const { PLACES, findPlaces, haversineKm, lookup } = require('./places');

const HEB = 'א-ת';

function normalize(text) {
  return String(text || '')
    .replace(/[״“”]/g, '"')
    .replace(/[׳‘’`]/g, "'")
    .replace(/‏|‎/g, '')
    .replace(/[ \t]+/g, ' ');
}

// "6,500" / "6.500" / "6500" / "6.5" + אלף/K
function toNumber(raw, thousandsWord) {
  let s = raw.trim();
  if (/^\d{1,3}([,.]\d{3})+$/.test(s)) s = s.replace(/[,.]/g, '');
  else s = s.replace(/,/g, '');
  let n = parseFloat(s);
  if (isNaN(n)) return 0;
  if (thousandsWord && n < 1000) n *= 1000;
  return Math.round(n);
}

const NUM = String.raw`(\d{1,3}(?:[,.]\d{3})+|\d+(?:\.\d+)?)`;
const CURRENCY = String.raw`(?:₪|ש"ח|שח(?![${HEB}])|שקלים|שקל|nis)`;
const THOUSANDS = String.raw`(?:\s*(k|K|אלף|א'))?`;

function priceRange(deal) {
  if (deal === 'rent') return [800, 40000];
  if (deal === 'sale') return [100000, 30000000];
  return [800, 30000000];
}

function extractPrice(t, deal) {
  const [lo, hi] = priceRange(deal);
  const ok = n => n >= lo && n <= hi;
  const patterns = [
    new RegExp(`${NUM}${THOUSANDS}\\s*${CURRENCY}`, 'gi'),         // 6,500 ₪ / 6.5 אלף ש"ח
    new RegExp(`${CURRENCY}\\s*${NUM}${THOUSANDS}`, 'gi'),         // ₪6,500
    new RegExp(`(?:מחיר|שכ"ד|שכר דירה|שכירות)[^\\d\\n]{0,15}${NUM}${THOUSANDS}`, 'gi'), // מחיר: 6500
    new RegExp(`${NUM}${THOUSANDS}\\s*(?:ל|ב|כל\\s)?חודש`, 'gi'),   // 6500 לחודש
  ];
  for (const re of patterns) {
    let m;
    while ((m = re.exec(t))) {
      const n = toNumber(m[1], m[2]);
      if (ok(n)) return { price: n, sure: true };
    }
  }
  // גיבוי: מספר שנראה כמו מחיר בלי סימן מטבע ("4 חד' 5,800"). לא טלפון, לא שנה, לא מ"ר.
  const loose = new RegExp(`(^|[^\\d\\-+/])(\\d{1,3}[,.]\\d{3}|\\d{4,5})(?![\\d\\-/]|\\s*(?:מ"ר|מטר|מ'))`, 'g');
  let m;
  while ((m = loose.exec(t))) {
    const raw = m[2];
    const n = toNumber(raw);
    if (/^(19|20)\d\d$/.test(raw)) continue; // שנה
    if (deal !== 'sale' && n >= 1500 && n <= 30000) return { price: n, sure: false };
  }
  return { price: 0, sure: false };
}

const ROOM_WORDS = {
  'שני': 2, 'שניים': 2, 'שתי': 2, 'שלוש': 3, 'שלושה': 3, 'ארבע': 4, 'ארבעה': 4,
  'חמש': 5, 'חמישה': 5, 'שש': 6, 'שישה': 6, 'שבע': 7, 'שבעה': 7,
};

function extractRooms(t) {
  const valid = n => n >= 1 && n <= 12;
  // 4 חדרים / 4.5 חד' / 4 וחצי חדרים / 3 חדרי שינה (= 4 חדרים)
  let m = t.match(new RegExp(`(\\d{1,2}(?:[.,]5)?)\\s*(ו?חצי\\s*)?(?:חד|ח')(רי שינה)?`));
  if (m) {
    let n = parseFloat(m[1].replace(',', '.')) + (m[2] ? 0.5 : 0) + (m[3] ? 1 : 0);
    if (valid(n)) return n;
  }
  m = t.match(/חדרים\s*[:\-]\s*(\d{1,2}(?:[.,]5)?)/);
  if (m) {
    const n = parseFloat(m[1].replace(',', '.'));
    if (valid(n)) return n;
  }
  m = t.match(new RegExp(`(?:^|[^${HEB}])(${Object.keys(ROOM_WORDS).join('|')})\\s*(ו?חצי\\s*)?חדר`));
  if (m) return ROOM_WORDS[m[1]] + (m[2] ? 0.5 : 0);
  return 0;
}

function extractSize(t) {
  const m = t.match(new RegExp(`(\\d{2,4})\\s*(?:מ"ר|מ'ר|מטר|מ'(?![${HEB}])|מר(?![${HEB}]))`));
  if (!m) return 0;
  const n = parseInt(m[1], 10);
  return n >= 20 && n <= 1500 ? n : 0;
}

function extractDeal(t) {
  const rent = /להשכרה|להשכיר|השכרה|לשכירות|שכירות|שכ"ד|סאבלט|לחודש/.test(t);
  const sale = /למכירה|מוכרים|מוכר את|נמכר/.test(t);
  if (rent && !sale) return 'rent';
  if (sale && !rent) return 'sale';
  return '';
}

// "מחפש דירה" / "דרושה דירה" = מי שמחפש, לא מי שמציע. "מחפשים שוכרים" = הצעה.
function isSeeker(t) {
  const head = t.slice(0, 200);
  const m = head.match(new RegExp(`(?:^|[^${HEB}])(מחפש|מחפשת|מחפשים|מחפשות|דרוש|דרושה|דרושים)(?![${HEB}])(.{0,25})`));
  if (!m) return false;
  return !/שוכר|דייר|מחליף|מחליפה|מישהו|מישהי|שותפ|זוג|משפחה/.test(m[2]);
}

// "בית" מופיע גם ב"קרוב לבית ספר" ונספר בטעות כ"בית פרטי". מוחקים צירופים כאלה לפני זיהוי סוג נכס.
function typeText(t) {
  return t.replace(/ה?בית[ -]?ה?(ספר|כנסת|קפה|חולים|מרקחת|אבות|משפט|עלמין)|בי"ס/g, ' ');
}

function detectType(t) {
  const lower = typeText(t).toLowerCase();
  return Object.keys(PROPERTY_TYPE_KEYWORDS).find(type =>
    PROPERTY_TYPE_KEYWORDS[type].some(k => lower.includes(k.toLowerCase()))
  ) || '';
}

function parsePost(text, groupName) {
  const t = normalize(text);
  const deal = extractDeal(t);
  const { price, sure: priceSure } = extractPrice(t, deal);
  const places = findPlaces(t);
  const groupPlaces = places.length ? [] : findPlaces(normalize(groupName));
  return {
    deal,
    price,
    priceSure,
    rooms: extractRooms(t),
    size_sqm: extractSize(t),
    type: detectType(t),
    places: places.length ? places : groupPlaces,
    placeFromGroup: !places.length && groupPlaces.length > 0,
    seeker: isSeeker(t),
  };
}

function checkPost(text, groupName, filters) {
  const p = parsePost(text, groupName);
  const no = [];
  const missing = [];

  const looksLikeListing = p.price || p.rooms || p.size_sqm || p.deal || p.type;
  if (!looksLikeListing) return { verdict: 'skip', no, missing, parsed: p };

  if (p.seeker) no.push('מחפש דירה, לא מציע');

  const wantRent = !['buy', 'sale'].includes(filters.dealType);
  if (p.deal === 'sale' && wantRent) no.push('למכירה');
  if (p.deal === 'rent' && !wantRent) no.push('להשכרה');

  // מיקום: הקרוב ביותר מבין היישובים שהוזכרו
  const baseName = lookup(filters.cityName);
  const base = baseName ? PLACES[baseName] : null;
  let place = null, distance_km = null;
  if (p.places.length && base) {
    const withDist = p.places.map(name => ({
      name, km: Math.round(haversineKm(base.lat, base.lon, PLACES[name].lat, PLACES[name].lon) * 10) / 10,
    })).sort((a, b) => a.km - b.km);
    place = withDist[0].name;
    distance_km = withDist[0].km;
    if (filters.radiusKm > 0 && distance_km > filters.radiusKm) no.push(`${place} (${distance_km} ק"מ)`);
  } else if (p.places.length) {
    place = p.places[0];
  } else {
    missing.push('מיקום');
  }

  if (p.price) {
    if (p.price < filters.price.min || p.price > filters.price.max) {
      // מחיר "מנוחש" (בלי ₪) לא פוסל לבד. רק מחיר מפורש.
      if (p.priceSure) no.push(`מחיר ${p.price.toLocaleString('en-US')}`);
      else missing.push('מחיר');
    }
  } else missing.push('מחיר');

  if (p.rooms) {
    if (p.rooms < filters.rooms.min || p.rooms > filters.rooms.max) no.push(`${p.rooms} חדרים`);
  } else missing.push('חדרים');

  if (p.size_sqm && filters.sizeSqm?.max > 0) {
    if (p.size_sqm < filters.sizeSqm.min || p.size_sqm > filters.sizeSqm.max) no.push(`${p.size_sqm} מ"ר`);
  }

  if (filters.propertyTypes?.length && !matchesPropertyType({ description: typeText(normalize(text)), raw: {} }, filters.propertyTypes)) {
    no.push(p.type || 'סוג נכס');
  }

  const amenities = (filters.amenities || []).filter(a => hasAmenity({ description: normalize(text), raw: {} }, a));

  const verdict = no.length ? 'no' : missing.length ? 'maybe' : 'match';
  return { verdict, no, missing, amenities, place, distance_km, parsed: p };
}

// דירה לשמירה ב-DB, במבנה של שאר המקורות
function toApartment({ id, text, url, group }, filters) {
  const r = checkPost(text, group, filters);
  const coords = r.place ? PLACES[r.place] : null;
  return {
    id,
    source: 'פייסבוק',
    address: r.place || '',
    price: r.parsed.price || 0,
    rooms: r.parsed.rooms || 0,
    size_sqm: r.parsed.size_sqm || 0,
    url: url || '',
    image_url: '',
    description: normalize(text).slice(0, 500),
    raw: { group: group || '', text: String(text).slice(0, 5000), verdict: r.verdict },
    lat: coords ? coords.lat : null,
    lon: coords ? coords.lon : null,
    distance_km: r.distance_km,
  };
}

module.exports = { parsePost, checkPost, toApartment };
