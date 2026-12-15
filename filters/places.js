/**
 * ערים ויישובים לזיהוי מיקום בטקסט חופשי (פוסטים מפייסבוק).
 * קואורדינטות מרכז יישוב, מספיק לסינון רדיוס גס.
 * שמות חלופיים (קיצורים, כתיב חסר) ממופים לשם הקנוני.
 */
const PLACES = {
  'גדרה':        { lat: 31.8136, lon: 34.7780 },
  'יבנה':        { lat: 31.8780, lon: 34.7397 },
  'גן יבנה':     { lat: 31.7869, lon: 34.7058 },
  'בני עיש':     { lat: 31.7880, lon: 34.7590 },
  'גבעת ברנר':   { lat: 31.8640, lon: 34.8030 },
  'קרית עקרון':  { lat: 31.8640, lon: 34.8210 },
  'מזכרת בתיה':  { lat: 31.8540, lon: 34.8420 },
  'רחובות':      { lat: 31.8928, lon: 34.8113 },
  'נס ציונה':    { lat: 31.9293, lon: 34.7986 },
  'באר יעקב':    { lat: 31.9420, lon: 34.8390 },
  'ראשון לציון': { lat: 31.9730, lon: 34.8066 },
  'רמלה':        { lat: 31.9290, lon: 34.8667 },
  'לוד':         { lat: 31.9514, lon: 34.8953 },
  'אשדוד':       { lat: 31.8040, lon: 34.6550 },
  'קרית מלאכי':  { lat: 31.7300, lon: 34.7460 },
  'קרית גת':     { lat: 31.6100, lon: 34.7642 },
  'אשקלון':      { lat: 31.6688, lon: 34.5715 },
  'בית שמש':     { lat: 31.7470, lon: 34.9880 },
  'מודיעין':     { lat: 31.8983, lon: 35.0104 },
  'חולון':       { lat: 32.0158, lon: 34.7874 },
  'בת ים':       { lat: 32.0171, lon: 34.7454 },
  'תל אביב':     { lat: 32.0853, lon: 34.7818 },
  'פתח תקווה':   { lat: 32.0840, lon: 34.8878 },
  'ירושלים':     { lat: 31.7683, lon: 35.2137 },
  'שדרות':       { lat: 31.5250, lon: 34.5960 },
  'באר שבע':     { lat: 31.2518, lon: 34.7913 },
  'נתניה':       { lat: 32.3215, lon: 34.8532 },
  'הרצליה':      { lat: 32.1624, lon: 34.8443 },
  'כפר סבא':     { lat: 32.1750, lon: 34.9070 },
  'רעננה':       { lat: 32.1848, lon: 34.8713 },
  'חיפה':        { lat: 32.7940, lon: 34.9896 },
};

const ALIASES = {
  'ראשל"צ': 'ראשון לציון',
  'ת"א': 'תל אביב',
  'פ"ת': 'פתח תקווה',
  'פתח תקוה': 'פתח תקווה',
  'ב"ש': 'באר שבע',
  'מזכרת': 'מזכרת בתיה',
  'עקרון': 'קרית עקרון',
  'מודיעין מכבים רעות': 'מודיעין',
};

// יישוב לפי שם (כולל שמות חלופיים). מנרמל "קריית" ל"קרית".
function lookup(name) {
  const n = normalizeName(name);
  return PLACES[n] ? n : (ALIASES[n] || null);
}

function normalizeName(s) {
  return String(s || '').replace(/קריית/g, 'קרית').replace(/[״]/g, '"').replace(/[׳]/g, "'").trim();
}

function haversineKm(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const toRad = d => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

const HEB = 'א-ת';
const escapeRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// כל השמות (קנוניים + חלופיים), הארוכים קודם, כדי ש"גן יבנה" ייתפס לפני "יבנה".
const ALL_NAMES = [...Object.keys(PLACES), ...Object.keys(ALIASES)].sort((a, b) => b.length - a.length);
// שם יישוב כמילה שלמה, מותר עם תחיליות ו/ב/ל/מ/ש/כ ("ביבנה", "מגדרה"). לא "הגדרה".
const NAME_RES = ALL_NAMES.map(name => ({
  name,
  re: new RegExp(`(^|[^${HEB}])[ובלמשכ]{0,2}${escapeRe(name)}(?=$|[^${HEB}])`, 'g'),
}));

// מחזיר רשימת יישובים קנוניים שמוזכרים בטקסט, לפי סדר הופעה.
function findPlaces(text) {
  let t = normalizeName(text);
  const found = [];
  for (const { name, re } of NAME_RES) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(t))) {
      found.push({ pos: m.index, place: lookup(name) });
    }
    // מוחקים את מה שנמצא, כדי ש"יבנה" לא ייתפס שוב בתוך "גן יבנה"
    t = t.replace(re, (full) => ' '.repeat(full.length));
  }
  const seen = new Set();
  return found.sort((a, b) => a.pos - b.pos).map(f => f.place).filter(p => p && !seen.has(p) && seen.add(p));
}

module.exports = { PLACES, findPlaces, haversineKm, lookup };
