// מעביר בקשות מהדף של פייסבוק לשרת הסוכן ב-Railway.
// הבקשה יוצאת מכאן ולא מהדף עצמו, כי לתוסף יש הרשאה לשרת (host_permissions) ולדף אין.
const SERVER = 'https://nadlan-al-hazman-production.up.railway.app';
const PATHS = { check: '/api/fb/check', save: '/api/fb/save' };

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  const path = PATHS[msg && msg.type];
  if (!path) return false;

  fetch(SERVER + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(msg.body || {}),
  })
    .then(async (r) => {
      const data = await r.json().catch(() => ({}));
      sendResponse(r.ok ? { ok: true, data } : { ok: false, error: data.error || `HTTP ${r.status}` });
    })
    .catch((e) => sendResponse({ ok: false, error: e.message }));

  return true; // תשובה אסינכרונית
});
