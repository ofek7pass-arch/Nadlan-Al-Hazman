// רץ בתוך פייסבוק. בקבוצות בלבד: קורא את הפוסטים שכבר מוצגים על המסך,
// שולח את הטקסט לבדיקה בשרת הסוכן, ומסמן כל פוסט בהתאם.
// לא גולל, לא פותח דפים ולא נכנס לשום מקום בעצמו. רק לוחץ "ראה עוד" כדי לקרוא פוסט שלם.
(() => {
  const SEE_MORE = ['ראה עוד', 'ראו עוד', 'הצג עוד', 'See more'];
  const results = new Map();   // hash → תוצאה מהשרת
  const pending = new Set();   // hash שנשלח לבדיקה ועוד לא חזר
  const saved = new Set();     // hash שנשלח לסוכן בסשן הזה
  let serverError = '';
  let timer = null;

  const isGroupPage = () => location.pathname.startsWith('/groups/');
  const groupName = () => document.title.replace(/^\(\d+\)\s*/, '').replace(/\s*[|·-]\s*Facebook\s*$/i, '').trim();

  // ── איתור פוסטים ────────────────────────────────────────────
  function postUnits() {
    const set = new Set();
    document.querySelectorAll('div[role="feed"] > div').forEach((el) => set.add(el));
    document.querySelectorAll('div[role="article"]').forEach((el) => {
      if (!el.parentElement || !el.parentElement.closest('[role="article"]')) set.add(el); // לא תגובות
    });
    const all = [...set];
    return all.filter((el) => !all.some((o) => o !== el && o.contains(el)));
  }

  function messageEl(unit) {
    return unit.querySelector('[data-ad-preview="message"], [data-ad-comet-preview="message"]');
  }

  function postText(unit) {
    const msg = messageEl(unit);
    const own = msg ? msg.innerText.trim() : '';
    if (own.length >= 20 && /\d/.test(own)) return own;
    // גיבוי: כל הפוסט בלי תגובות, כפתורים והתווית שלנו (מחיר ועיר לפעמים מופיעים מחוץ לגוף ההודעה)
    const clone = unit.cloneNode(true);
    clone.querySelectorAll('[role="article"], [role="button"], form, .nadlan-badge').forEach((n) => n.remove());
    // קישורים קצרים = שם המפרסם והשעה ("לפני 3 שעות"). השעה משתנה, ואז הפוסט היה נראה כמו פוסט חדש.
    clone.querySelectorAll('a').forEach((a) => { if ((a.textContent || '').length < 40) a.remove(); });
    const all = (clone.textContent || '').replace(/\s+/g, ' ').trim();
    return all.length > own.length ? all : own;
  }

  // "ראה עוד": פותחים פעם אחת, כדי שהבדיקה תרוץ על הפוסט המלא. מחזיר true אם נלחץ.
  function expand(unit) {
    if (unit.dataset.nadlanExpanded) return false;
    const scope = messageEl(unit) || unit;
    const btn = [...scope.querySelectorAll('[role="button"]')].find((b) => SEE_MORE.includes(b.innerText.trim()));
    unit.dataset.nadlanExpanded = '1';
    if (!btn) return false;
    btn.click();
    return true;
  }

  function hash(s) {
    let h = 5381;
    for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
    return (h >>> 0).toString(36);
  }

  function postUrl(unit) {
    for (const a of unit.querySelectorAll('a[href]')) {
      const m = a.href.match(/facebook\.com\/groups\/([^/?#]+)\/(?:posts|permalink)\/(\d+)/);
      if (m) return `https://www.facebook.com/groups/${m[1]}/posts/${m[2]}/`;
    }
    const g = location.pathname.match(/^\/groups\/([^/]+)/);
    return g ? `https://www.facebook.com/groups/${g[1]}/` : location.href.split('?')[0];
  }

  // ── שרת ──────────────────────────────────────────────────────
  function ask(type, body) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage({ type, body }, (res) => {
          if (chrome.runtime.lastError) resolve({ ok: false, error: 'התוסף עודכן. רענן את הדף (F5)' });
          else resolve(res || { ok: false, error: 'אין תשובה' });
        });
      } catch (e) {
        resolve({ ok: false, error: 'התוסף עודכן. רענן את הדף (F5)' });
      }
    });
  }

  async function checkBatch(items) {
    items.forEach((it) => pending.add(it.h));
    const res = await ask('check', { group: groupName(), posts: items.map((it) => ({ id: 'fb_' + it.h, text: it.text })) });
    items.forEach((it) => pending.delete(it.h));
    if (!res.ok) {
      serverError = res.error;
      render();
      return;
    }
    serverError = '';
    for (const r of res.data.results || []) {
      const h = r.id.slice(3);
      results.set(h, r);
      if (r.known) saved.add(h);
    }
    render();
  }

  // ── תצוגה ────────────────────────────────────────────────────
  const fmt = (n) => Number(n).toLocaleString('he-IL');

  function factsLine(r) {
    const parts = [];
    if (r.price) parts.push(fmt(r.price) + ' ₪');
    if (r.rooms) parts.push(r.rooms + " חד'");
    if (r.size_sqm) parts.push(r.size_sqm + ' מ"ר');
    if (r.place) parts.push(r.place + (r.distance_km ? ` (${r.distance_km} ק"מ)` : ''));
    if (r.amenities && r.amenities.length) parts.push(r.amenities.join(', '));
    return parts.join(' · ');
  }

  function buildBadge(unit, h, r) {
    const badge = document.createElement('div');
    badge.className = 'nadlan-badge nadlan-' + r.verdict;
    badge.dataset.h = h;

    const label = document.createElement('span');
    const facts = document.createElement('span');
    facts.className = 'nadlan-facts';
    if (r.verdict === 'match') {
      label.textContent = '✅ מתאים';
      facts.textContent = factsLine(r);
    } else if (r.verdict === 'maybe') {
      label.textContent = '🟡 אולי';
      facts.textContent = [factsLine(r), 'חסר: ' + r.missing.join(', ')].filter(Boolean).join(' · ');
    } else {
      label.textContent = '✖ לא מתאים: ' + r.no.join(', ');
    }

    const btn = document.createElement('button');
    btn.type = 'button';
    const setDone = () => { btn.textContent = '✓ אצל הסוכן'; btn.disabled = true; btn.classList.add('nadlan-done'); };
    btn.textContent = r.verdict === 'no' ? 'שלח בכל זאת' : 'שלח לסוכן';
    if (saved.has(h)) setDone();
    btn.addEventListener('click', async (e) => {
      e.preventDefault();
      e.stopPropagation();
      btn.disabled = true;
      btn.textContent = 'שולח...';
      const res = await ask('save', { id: 'fb_' + h, text: postText(unit), url: postUrl(unit), group: groupName() });
      if (res.ok) {
        saved.add(h);
        setDone();
      } else {
        btn.disabled = false;
        btn.textContent = 'נכשל, נסה שוב';
        btn.title = res.error || '';
      }
    });

    badge.append(label);
    if (facts.textContent) badge.append(facts);
    badge.append(btn);
    return badge;
  }

  function render() {
    let match = 0, maybe = 0;
    for (const unit of postUnits()) {
      const h = unit.dataset.nadlanH;
      const r = h && results.get(h);
      if (!r || r.verdict === 'skip') continue;
      if (r.verdict === 'match') match++;
      if (r.verdict === 'maybe') maybe++;
      if (unit.dataset.nadlanVerdict !== r.verdict) unit.dataset.nadlanVerdict = r.verdict;
      const existing = unit.querySelector(':scope > .nadlan-badge');
      if (existing && existing.dataset.h === h) continue;
      if (existing) existing.remove();
      unit.prepend(buildBadge(unit, h, r));
    }
    renderPill(match, maybe);
  }

  function renderPill(match, maybe) {
    let pill = document.querySelector('.nadlan-pill');
    if (!isGroupPage()) { if (pill) pill.remove(); return; }
    if (!pill) {
      pill = document.createElement('div');
      pill.className = 'nadlan-pill';
      pill.title = 'לחיצה: מעבר לפוסט המתאים הבא';
      pill.addEventListener('click', jumpToNext);
      document.body.append(pill);
    }
    pill.classList.toggle('nadlan-error', !!serverError);
    pill.textContent = serverError
      ? '🏠 ⚠️ ' + serverError
      : `🏠 ${match} מתאימים · ${maybe} אולי`;
  }

  let jumpIndex = -1;
  function jumpToNext() {
    const hits = [...document.querySelectorAll('[data-nadlan-verdict="match"], [data-nadlan-verdict="maybe"]')];
    if (!hits.length) return;
    jumpIndex = (jumpIndex + 1) % hits.length;
    hits[jumpIndex].scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  // ── לולאה ────────────────────────────────────────────────────
  function scan() {
    if (!isGroupPage()) { renderPill(0, 0); return; }
    const todo = [];
    let expanded = false;
    for (const unit of postUnits()) {
      if (expand(unit)) { expanded = true; continue; } // נבדוק בסיבוב הבא, אחרי שהטקסט נפתח
      const text = postText(unit);
      if (text.length < 15) continue;
      const h = hash(text.slice(0, 1500));
      if (unit.dataset.nadlanH !== h) unit.dataset.nadlanH = h;
      if (!results.has(h) && !pending.has(h)) todo.push({ h, text });
    }
    for (let i = 0; i < todo.length; i += 25) checkBatch(todo.slice(i, i + 25));
    render();
    if (expanded) schedule(600);
  }

  function schedule(ms) {
    clearTimeout(timer);
    timer = setTimeout(scan, ms);
  }

  new MutationObserver((muts) => {
    // מתעלמים משינויים שהתוסף עצמו עשה
    if (muts.every((m) => [...m.addedNodes].every((n) => n.nodeType === 1 && n.classList && (n.classList.contains('nadlan-badge') || n.classList.contains('nadlan-pill'))))) return;
    schedule(700);
  }).observe(document.body, { childList: true, subtree: true });

  setInterval(() => schedule(0), 4000); // ניווט בתוך פייסבוק בלי טעינת דף
  schedule(500);
})();
