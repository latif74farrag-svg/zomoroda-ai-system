/**
 * scripts/agents/ungm_agent.js
 * وكيل البحث والتقديم على بوابة الأمم المتحدة للمشتريات UNGM (www.ungm.org)
 * ------------------------------------------------------------------------
 * البحث العام في الفرص لا يحتاج دخولاً، أما تقديم العروض من بوابة البائع
 * (Vendor/Home) فيحتاج حساباً مسجلاً (UNGM_EMAIL / UNGM_PASSWORD). لذا نستخدم
 * Playwright للبحث، حفظ ملف الصلاحيات (cookies)، ثم استخراج قائمة الفرص ونحفظها
 * في system_state key=ungm_tenders لتمريرها إلى الوكيل agentic (lib/agentic/ungm.js).
 * العروض المعتمدة من الموظف تُنفَّذ بـ --submit عبر نفس الجلسة المسجلة.
 *
 * التشغيل:
 *   node --env-file-if-exists=.env scripts/agents/ungm_agent.js --dry-run
 *   node --env-file-if-exists=.env scripts/agents/ungm_agent.js --once
 *   node --env-file-if-exists=.env scripts/agents/ungm_agent.js --once --submit   (تنفيذ العروض المعتمدة)
 *   node --env-file-if-exists=.env scripts/agents/ungm_agent.js --once --submit --dry-run  (معاينة التقديم)
 *
 * سياسة التسعير (قرار الموظفين 2026-12-15): مصر فقط، سعر قائمة الهايبرات الكامل
 * بدون أي خصم، ويُحوَّل للدولار عند الحاجة (سعر الصرف يُحفظ مع العرض)، وأي كمية مقبولة.
 * ويتحقق Guardian من ذلك قبل اعتماد الموظف.
 *
 * وضع تفاعلي مرئي (للمعاينة/المعايرة اليدوية):
 *   node --env-file-if-exists=.env scripts/agents/ungm_agent.js --open [--login]
 * يفتح المتصفح على صفحة بحث UNGM (ويسجل الدخول اختيارياً بـ --login) ويترك الصفحة
 * مفتوحة أمام الموظف لاستكمال العمل فيها يدوياً.
 */
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const COOKIE_PATH = path.join(ROOT, '.runtime', 'agents', 'ungm_cookies.json');
const SEARCH_URL = 'https://www.ungm.org/Public/Notice';
const VENDOR_HOME_URL = 'https://www.ungm.org/Vendor/Home';
const STATE_KEY = 'ungm_tenders'; // system_state key لوكيل الـ agentic
const PENDING_KEY = 'ungm_pending_submissions'; // العروض المعتمدة المنتظرة للإرسال

// كلمات البحث الافتراضية لخطوط إنتاج الزمردة (مناديل، معطرات، فوط، نظافة)
const DEFAULT_KEYWORDS = ['wet wipes', 'tissues', 'hygiene', 'sanitation', 'cleaning', 'towels', 'napkins', 'disposable'];

// TODO: استبدل هذه المحددات بما يطابق صفحة دخول البائع الفعلية في UNGM
const LOGIN_SELECTORS = { email: 'input[name=username], input[name=email]', password: 'input[name=password]', submit: 'button[type=submit], input[type=submit]' };
// محددات حقيقية من صفحة البحث الفعلية (معايرة 2026-12-15): العنوان #txtNoticeFilterTitle،
// الدولة #selNoticeCountry (مصر = 2353)، والنتائج تصل عبر API داخلي POST /Public/Notice/Search
// على شكل صفوف <div data-noticeid> داخل #notices — لا يوجد جدول <table> للنتائج.
const SEARCH_SELECTORS = {
  keyword: '#txtNoticeFilterTitle',
  country: '#selNoticeCountry',
  searchButton: 'button[type="submit"]',
  token: 'input[name="__RequestVerificationToken"]',
  resultsBox: '#notices',
  // صفوف النتائج الفعلية القادمة من API البحث الداخلي
  row: '[data-noticeid]',
  title: 'a[href*="/Public/Notice/"]',
  deadline: '[role="cell"]',
  reference: '[data-noticeid]',
  countryText: '[role="cell"]',
};
const SEARCH_API_URL = 'https://www.ungm.org/Public/Notice/Search';
const EGYPT_COUNTRY_ID = 2353; // قيمة مصر في قائمة #selNoticeCountry (معايرة حقيقية)
// TODO: استبدل هذه المحددات بما يطابق صفحة تقديم العرض في بوابة البائع الفعلية
const SUBMIT_SELECTORS = {
  priceInput: 'input[name="price"], input[name="unit_price"], input[name*="amount" i]',
  submitButton: 'button[type="submit"], button:has-text("Submit"), button:has-text("تقديم")',
  successNotice: '.alert-success, [data-testid="bid-submitted"]',
};

// مصر فقط (قرار الموظفين): فرصة بدولة صريحة غير مصر تُستبعد من نتائج البحث
const EGYPT_RE = /egypt|مصر/i;
function isEgyptScope(country) { return !country || EGYPT_RE.test(country); }

function loadEnvSafe() {
  try { process.loadEnvFile(path.join(ROOT, '.env')); } catch (_) {}
}

async function loadCookies() {
  try { return JSON.parse(fs.readFileSync(COOKIE_PATH, 'utf8')); }
  catch (_) { return []; }
}

// UNGM يعرض 403 على المتصفح الآلي الافتراضي، لذا نطلق متصفحاً بهوية حقيقية
// (UA عادي + إخفاء webdriver). افتراضياً مرئياً محلياً؛ ضع UNGM_AGENT_HEADLESS=1 على الخادم.
const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
function launchUngm({ headed } = {}) {
  const isHeaded = headed !== undefined ? headed : process.env.UNGM_AGENT_HEADLESS !== '1';
  return chromium.launch({ headless: !isHeaded, args: ['--disable-blink-features=AutomationControlled', '--no-first-run', '--no-default-browser-check'] });
}
async function newUngmContext(browser, { headless = false, savedCookies = [] } = {}) {
  const opts = { userAgent: BROWSER_UA, locale: 'en-US' };
  if (!headless) opts.viewport = null;
  if (savedCookies.length) opts.storageState = { cookies: savedCookies, origins: [] };
  const context = await browser.newContext(opts);
  await context.addInitScript(() => { Object.defineProperty(navigator, 'webdriver', { get: () => undefined }); });
  return context;
}

async function login(page) {
  if (!(process.env.UNGM_EMAIL && process.env.UNGM_PASSWORD)) {
    throw new Error('UNGM_EMAIL و UNGM_PASSWORD مطلوبة للدخول إلى بوابة البائع في UNGM');
  }
  await page.goto(VENDOR_HOME_URL);
  await page.waitForSelector(LOGIN_SELECTORS.email, { timeout: 15000 });
  await page.fill(LOGIN_SELECTORS.email, process.env.UNGM_EMAIL);
  await page.fill(LOGIN_SELECTORS.password, process.env.UNGM_PASSWORD);
  await Promise.all([
    page.waitForNavigation(),
    page.click(LOGIN_SELECTORS.submit)
  ]);
}

// تحليل تاريخ الموعد النهائي من نص الخلية: ISO، رقمي DD/MM/YYYY، أو عربي "17-ديسمبر-2026 23:59"
const AR_MONTHS = { 'يناير': 0, 'فبراير': 1, 'مارس': 2, 'أبريل': 3, 'مايو': 4, 'يونيو': 5, 'يوليو': 6, 'أغسطس': 7, 'سبتمبر': 8, 'أكتوبر': 9, 'نوفمبر': 10, 'ديسمبر': 11 };
function parseDeadline(text) {
  const raw = String(text || '').trim();
  const ts = Date.parse(raw);
  if (Number.isFinite(ts)) return { deadlineISO: new Date(ts).toISOString(), deadline: raw };
  const ar = raw.match(/(\d{1,2})\s*-\s*([^\s\-]+)\s*-\s*(\d{4})(?:\s+(\d{1,2}):(\d{2}))?/);
  if (ar && AR_MONTHS[ar[2]] !== undefined) {
    const d = new Date(Number(ar[3]), AR_MONTHS[ar[2]], Number(ar[1]), Number(ar[4] || 0), Number(ar[5] || 0));
    if (Number.isFinite(d.getTime())) return { deadlineISO: d.toISOString(), deadline: raw };
  }
  const m = raw.match(/(\d{1,2})[\/.\s-](\d{1,2})[\/.\s-](\d{2,4})/);
  if (m) {
    const d = new Date(Number(m[3]) < 100 ? 2000 + Number(m[3]) : Number(m[3]), Number(m[2]) - 1, Number(m[1]));
    if (Number.isFinite(d.getTime())) return { deadlineISO: d.toISOString(), deadline: raw };
  }
  return { deadlineISO: null, deadline: raw };
}

// استخراج صفوف الفرص من نتائج البحث (صفوف div[data-noticeid] القادمة من الـ API الداخلي)
async function scrapeTenders(page) {
  const rows = await page.$$(SEARCH_SELECTORS.row);
  const tenders = [];
  for (const row of rows) {
    const id = await row.getAttribute('data-noticeid').catch(() => null);
    if (!id) continue;
    const title = await row.$eval(SEARCH_SELECTORS.title, el => (el.innerText || el.textContent || '').trim()).catch(() => '');
    const cells = await row.$$eval('[role="cell"]', els => els.map(el => (el.innerText || el.textContent || '').trim().replace(/\s+/g, ' '))).catch(() => []);
    const text = cells.join(' | ');
    // نص الخلية الذي يطابق دولة صريحة (يُستخدم في فلتر مصر داخل الوكيل)
    const country = cells.find(c => /egypt|مصر|\b(Sudan|Kenya|Ethiopia|Nigeria|Ghana|Libya|Tunisia|Algeria|Morocco|Jordan|Liberia|Yemen|Somalia|South Sudan)\b/i.test(c)) || '';
    // أول نص خلية يشبه تاريخاً (الموعد النهائي)
    const deadlineText = cells.find(c => /\d{1,2}[\/.\s-]\d{1,2}[\/.\s-]\d{2,4}|\d{4}-\d{2}-\d{2}/.test(c)) || (cells[1] || '');
    const href = `/Public/Notice/${id}`;
    if (!title && !cells.length) continue;
    const { deadlineISO, deadline } = parseDeadline(deadlineText);
    const unitMatch = text.match(/كرتون|كرتونة|carton|case|box/i);
    // عملة الفرصة: USD إن ذُكرت الدولارات/اليورو** (الأمم المتحدة غالباً USD)، وإلا EGP
    const currency = /\bUSD\b|دولار|\$/i.test(text) ? 'USD' : 'EGP';
    tenders.push({
      id, title: title || text.slice(0, 120), deadlineISO, deadline, reference: id, href, country, currency,
      cells, rawText: text.slice(0, 600),
      unitType: unitMatch ? 'carton' : '', source: SEARCH_API_URL,
      observedAt: new Date().toISOString(),
    });
  }
  return tenders;
}

// تحليل HTML صفوف الـ API إلى فرص منظمة (صفوف [data-noticeid] مع روابطها وخلاياها)
function parseNoticeRows(html) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  return [...doc.querySelectorAll('[data-noticeid]')].map(row => {
    const id = row.getAttribute('data-noticeid');
    const cells = [...row.querySelectorAll('[role="cell"]')].map(c => (c.innerText || c.textContent || '').trim().replace(/\s+/g, ' '));
    const link = row.querySelector('a[href*="/Public/Notice/"]');
    const title = link ? (link.innerText || link.textContent || '').trim() : '';
    const country = cells.find(c => /egypt|مصر/i.test(c)) || '';
    const deadlineText = cells.find(c => /\d{1,2}[\/.\s-]\d{1,2}[\/.\s-]\d{2,4}|\d{4}-\d{2}-\d{2}/.test(c)) || (cells[1] || '');
    const { deadlineISO, deadline } = parseDeadline(deadlineText);
    const text = cells.join(' | ');
    return {
      id, title: title || text.slice(0, 120), deadlineISO, deadline, reference: id,
      href: `/Public/Notice/${id}`, country,
      currency: /\bUSD\b|دولار|\$/i.test(text) ? 'USD' : 'EGP',
      cells, rawText: text.slice(0, 600),
      unitType: /كرتون|كرتونة|carton|case|box/i.test(text) ? 'carton' : '',
      source: SEARCH_API_URL, observedAt: new Date().toISOString(),
    };
  }).filter(t => t.id);
}

// بحث عبر الـ API الداخلي الحقيقي (POST /Public/Notice/Search) داخل جلسة المتصفح المسجلة.
// يحتاج توكن __RequestVerificationToken من الصفحة. النتائج تُستخرج مباشرة من HTML الـ API
// (DOM الصفحة لا يعرض الصفوف دائماً لاعتماده على سكربت داخلي).
// مصر فقط: Countries=[2353] من الخادم + فلتر isEgyptScope محلياً كخط دفاع ثانٍ.
async function searchViaApi(page, { title = '', pageIndex = 0, pageSize = 15 } = {}) {
  const result = await page.evaluate(async ({ title: t, pageIndex: pi, pageSize: ps, egyptId }) => {
    const token = document.querySelector('input[name="__RequestVerificationToken"]')?.value || '';
    const body = {
      PageIndex: pi, PageSize: ps, Title: t, Description: '', Reference: '',
      PublishedFrom: '', PublishedTo: '', DeadlineFrom: '', DeadlineTo: '',
      Countries: [egyptId], Agencies: [], UNSPSCs: [], NoticeTypes: [],
      SortField: 'Deadline', SortAscending: true, isPicker: false, IsSustainable: false,
      IsActive: true, NoticeDisplayType: null, TypeOfCompetitions: []
    };
    const res = await fetch('/Public/Notice/Search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', RequestVerificationToken: token },
      credentials: 'include',
      body: JSON.stringify(body)
    });
    const html = await res.text();
    const box = document.querySelector('#notices'); // إبقاء الصفحة مرئية للمراجعة اليدوية
    if (box) box.innerHTML = html;
    // الاستخراج داخل المتصفح (DOMParser غير متاح في Node): كل فرصة تظهر مرتين
    // (صف مخفي + صف مرئي) فنأخذ الأولى لكل id.
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const seen = new Set();
    const tenders = [...doc.querySelectorAll('[data-noticeid]')].filter(r => {
      const id = r.getAttribute('data-noticeid');
      if (seen.has(id)) return false;
      seen.add(id);
      return true;
    }).map(row => {
      const cells = [...row.querySelectorAll('[role="cell"]')].map(c => (c.innerText || c.textContent || '').trim().replace(/\s+/g, ' '));
      return { id: row.getAttribute('data-noticeid'), cells };
    });
    return { status: res.status, tenders, len: html.length, title: t };
  }, { title, pageIndex, pageSize, egyptId: EGYPT_COUNTRY_ID }).catch(err => ({ error: err.message, tenders: [] }));
  if (result.status !== 200) {
    console.warn(`⚠️ [UNGM] API "${title}": HTTP ${result.status || result.error || '?'} —`);
    return [];
  }
  const tenders = (result.tenders || []).map(raw => {
    const text = (raw.cells || []).join(' | ');
    // بنية خلايا الصف الحقيقية (معايرة 2026-12-15): [0]=أزرار/ملاحظات، [1]=العنوان،
    // [2]=الموعد النهائي (نص عربي مثل "17-ديسمبر-2026 23:59")، [3]=النشر، [4]=المنظمة،
    // [5]=النوع، [6]=المرجع، [7]=الدولة (قد تكون "Egypt" أو "خيارات متعددة").
    const cells = raw.cells || [];
    const country = /egypt|مصر/i.test(cells[7] || '') ? 'Egypt' : (cells.find(c => /egypt|مصر/i.test(c)) || '');
    const deadlineText = cells[2] || '';
    const { deadlineISO, deadline } = parseDeadline(deadlineText);
    const title = (cells[1] || '').replace(/\s*Open in a new window\s*$/i, '').trim();
    return {
      id: raw.id, title: title || text.slice(0, 120), deadlineISO, deadline, reference: cells[6] || raw.id,
      href: `/Public/Notice/${raw.id}`, country,
      currency: /\bUSD\b|دولار|\$/i.test(text) ? 'USD' : 'EGP',
      cells: raw.cells, rawText: text.slice(0, 600),
      unitType: /كرتون|كرتونة|carton|case|box/i.test(text) ? 'carton' : '',
      source: SEARCH_API_URL, observedAt: new Date().toISOString(),
    };
  });
  console.log(`   ↳ API "${title || 'كل مصر'}": HTTP ${result.status}، ${tenders.length} صفاً (${result.len} حرفاً)`);
  return tenders;
}

// بحث مصر فقط عبر الـ API الداخلي: لكل كلمة مفتاحية نبحث (Countries=[2353]) ونجمع دون تكرار.
// بحث فارغ العنوان مرة واحدة أيضاً لالتقاط كل فرص مصر النشطة ثم فلترتها بالكلمات محلياً.
async function searchTenders(page, keywords = DEFAULT_KEYWORDS) {
  await page.goto(SEARCH_URL, { waitUntil: 'load', timeout: 60000 }).catch(() => null);
  await page.waitForTimeout(3000);
  const found = new Map();
  const collect = (list, label) => {
    // مصر فقط: الـ API مفلتر أصلاً على مصر (Countries=[2353])، والفلتر المحلي خط دفاع ثانٍ.
    // ملحوظة: خلايا الصفوف قد لا تحتوي نص "Egypt" ظاهراً لأن الفلتر خادمي، لذا لا نستبعد
    // نتيجة الـ API أبداً بناءً على غياب النص — فقط نستبعد دولة صريحة غير مصر.
    const egypt = list.filter(tender => isEgyptScope(tender.country));
    for (const tender of egypt) if (!found.has(tender.id)) found.set(tender.id, tender);
    console.log(`🔎 [UNGM] ${label}: ${egypt.length} فرصة مصر (من ${list.length} إجمالاً)`);
    return egypt;
  };
  // الحد الفعال في الـ API هو PageSize=15 (قيم أكبر تُرجع 400) — نرقّم الصفحات حتى نستنفد النتائج.
  const fetchAllPages = async (title, maxPages = 5) => {
    const all = [];
    for (let pi = 0; pi < maxPages; pi++) {
      const batch = await searchViaApi(page, { title, pageIndex: pi, pageSize: 15 }).catch(() => []);
      if (!batch.length) break;
      all.push(...batch);
      if (batch.length < 30) break; // أقل من صفحة كاملة (الصفوف مكررة x2 في الـ HTML)
    }
    return all;
  };
  // 1) كل فرص مصر النشطة (عنوان فارغ)
  collect(await fetchAllPages(''), 'كل فرص مصر النشطة');
  // 2) بحث مخصص لكل كلمة من كلمات منتجاتنا (قد يلتقط فرصاً خارج أول صفحات البحث العام)
  for (const keyword of keywords) {
    collect(await fetchAllPages(keyword), `كلمة "${keyword}"`);
  }
  return [...found.values()];
}

// رابط صفحة فرصة واحدة من رابط بوابة البائع، أو صفحة البحث عند تعذر الاستخراج
function tenderUrl(tender, baseUrl = SEARCH_URL) {
  const path = String(tender?.tenderUrl || tender?.href || tender?.url || '');
  if (/^https?:\/\//i.test(path)) return path;
  if (/^\//.test(path)) return new URL(path, baseUrl).href;
  return baseUrl;
}

// استخراج السعر النهائي من سطر عرض معتمد: unit_minor بوحدة العملة (قرش/سنت)
function linePriceEgp(line) {
  return (Number(line.unit_minor) / 100).toFixed(2);
}
function lineCurrencyLabel(submission) {
  return String(submission.currency || 'EGP').toUpperCase() === 'USD' ? 'USD' : 'ج.م';
}

// قراءة قائمة العروض المعتمدة والمنتظرة للإرسال من قاعدة البيانات
async function loadPendingSubmissions() {
  const { getDatabase } = require('../../lib/storage');
  const database = await getDatabase();
  const row = (await database.execute({ sql: 'SELECT value FROM system_state WHERE key = ?', args: [PENDING_KEY] })).rows[0];
  return row ? JSON.parse(row.value) : [];
}

// حفظ قائمة الانتظار بعد حذف المُرسَل
async function savePendingSubmissions(queue) {
  const { getDatabase } = require('../../lib/storage');
  const database = await getDatabase();
  await database.execute({ sql: 'INSERT INTO system_state(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', args: [PENDING_KEY, JSON.stringify(queue)] });
}

// تقديم عرض واحد عبر بوابة البائع: كتابة سعر الهايبر الكامل بعملة العرض (EGP أو USD)
async function submitBid(page, submission, { dryRun = false } = {}) {
  const url = tenderUrl(submission);
  if (dryRun) {
    const cur = lineCurrencyLabel(submission);
    const fxNote = submission.fxRate ? ` (سعر الصرف 1 USD = ${submission.fxRate} EGP)` : '';
    const lines = (submission.lines || []).map(line => `${line.name}: ${linePriceEgp(line)} ${cur} (سعر الهايبر الكامل ${Number(line.base_minor) / 100} ج.م، بدون خصم)${fxNote}`).join(' | ');
    console.log(`🧪 [DryRun][Submit] عرض ${submission.tenderId} -> ${url}\n   ${lines}`);
    return { ok: true, dryRun: true, url };
  }
  await page.goto(url);
  const line = (submission.lines || [])[0];
  if (!line) return { ok: false, reason: 'no_lines' };
  await page.waitForSelector(SUBMIT_SELECTORS.priceInput, { timeout: 15000 });
  await page.fill(SUBMIT_SELECTORS.priceInput, linePriceEgp(line));
  await Promise.all([
    page.waitForNavigation({ timeout: 15000 }).catch(() => null),
    page.click(SUBMIT_SELECTORS.submitButton),
  ]);
  const success = await page.waitForSelector(SUBMIT_SELECTORS.successNotice, { timeout: 10000 }).then(() => true).catch(() => false);
  return success ? { ok: true } : { ok: false, reason: 'no_success_notice' };
}

// تنفيذ كل العروض المعتمدة المنتظرة وتفريغ القائمة من المُرسَل بنجاح
async function submitApproved({ dryRun = false } = {}) {
  let pending = await loadPendingSubmissions();
  if (!pending.length) {
    console.log('📭 [UNGM] لا توجد عروض معتمدة منتظرة للإرسال.');
    return { mode: 'submit', submitted: 0, dryRun };
  }
  const browser = await launchUngm();
  try {
    const context = await newUngmContext(browser, { savedCookies: await loadCookies() });
    const page = await context.newPage();
    if (!dryRun) await login(page);
    let submitted = 0;
    const remaining = [];
    for (const submission of pending) {
      const res = await submitBid(page, submission, { dryRun });
      if (res.ok) {
        submitted++;
        console.log(`✅ تم تقديم عرض ${submission.tenderId}${dryRun ? ' (معاينة)' : ''}`);
      } else {
        remaining.push(submission);
        console.warn(`⚠️ تعذر تقديم عرض ${submission.tenderId}: ${res.reason}`);
      }
    }
    if (!dryRun) await savePendingSubmissions(remaining);
    return { mode: 'submit', submitted, remaining: remaining.length, dryRun };
  } finally {
    await browser.close();
  }
}

// وضع تفاعلي: يفتح متصفحاً مرئياً على صفحة بحث UNGM (وتسجيل دخول اختياري) ويتركه
// مفتوحاً حتى يُغلق يدوياً — لاستكمال العمل/معايرة المحددات بنفسك على الجهاز.
async function openInteractive({ loginFirst = false } = {}) {
  loadEnvSafe();
  const browser = await launchUngm({ headed: true });
  try {
    const context = await newUngmContext(browser, { savedCookies: await loadCookies() });
    const page = await context.newPage();
    if (loginFirst) {
      try { await login(page); console.log('🔐 [UNGM] تم تسجيل الدخول إلى بوابة البائع.'); }
      catch (err) { console.warn('⚠️ [UNGM] تعذر تسجيل الدخول التلقائي (' + err.message + ') — أكمل يدوياً في الصفحة.'); }
    } else {
      await page.goto(SEARCH_URL);
    }
    console.log('🌐 [UNGM] المتصفح مفتوح الآن — أكمل عملك في الصفحة، وأغلق المتصفح عندما تنتهي.');
    await page.waitForEvent('close', { timeout: 0 }).catch(() => null);
    // حفظ الجلسة/الكوكيز بعد إغلاق الصفحة إن أمكن، لتُستخدم في تشغيلات لاحقة
    try {
      const cookies = await context.cookies();
      fs.mkdirSync(path.dirname(COOKIE_PATH), { recursive: true });
      fs.writeFileSync(COOKIE_PATH, JSON.stringify(cookies, null, 2), 'utf8');
    } catch (_) {}
    return { mode: 'open' };
  } finally {
    await browser.close().catch(() => null);
  }
}

async function runCycle({ dryRun = false, submit = false } = {}) {
  loadEnvSafe();
  if (submit && dryRun) {
    let pending;
    try {
      pending = await loadPendingSubmissions();
    } catch (err) {
      console.log('🧪 [DryRun][UNGM] تعذر قراءة قاعدة البيانات للمعاينة (' + err.message + ') — شغّل بدون NODE_ENV=production أو وصّل Turso.');
      return { mode: 'submit', dryRun: true, pending: 0, skipped: 'db_unavailable' };
    }
    if (!pending.length) console.log('📭 [UNGM] لا توجد عروض معتمدة منتظرة للإرسال.');
    for (const submission of pending) console.log('🧪 [DryRun][Submit]', JSON.stringify(submission));
    return { mode: 'submit', dryRun: true, pending: pending.length };
  }
  if (dryRun) {
    console.log('🧪 [DryRun][UNGM] جاهز للبحث على ' + SEARCH_URL + ' (UNGM_EMAIL/PASSWORD مطلوبة للتقديم الفعلي فقط)');
    return { mode: 'dry-run' };
  }
  if (submit) return submitApproved({ dryRun: false });
  const browser = await launchUngm();
  let tenders = [];
  try {
    const savedCookies = await loadCookies();
    const context = await newUngmContext(browser, { savedCookies });
    const page = await context.newPage();
    // UNGM blocks headless/default automation (403) and its internal search API needs the
    // logged-in session + __RequestVerificationToken from the real page. So: load the search
    // page first (restores the saved session when present); log in only if still anonymous,
    // and never let a failed login block the Egypt search.
    const searchResp = await page.goto(SEARCH_URL, { waitUntil: 'load', timeout: 60000 }).catch(() => null);
    await page.waitForTimeout(3000);
    const loggedIn = await page.evaluate(() => /UNGM #\d+/.test(document.body ? document.body.innerText : '')).catch(() => false);
    console.log(`🌐 [UNGM] صفحة البحث: HTTP ${searchResp ? searchResp.status() : '?'} — مسجل دخول: ${loggedIn ? 'نعم' : 'لا'}`);
    if (!loggedIn && process.env.UNGM_EMAIL && process.env.UNGM_PASSWORD) {
      try { await login(page); console.log('🔐 [UNGM] تم تسجيل الدخول إلى بوابة البائع.'); }
      catch (err) { console.warn('⚠️ [UNGM] تعذر الدخول التلقائي (' + err.message + ') — متابعة بالبحث العام (مصر فقط).'); }
      await page.goto(SEARCH_URL, { waitUntil: 'load', timeout: 60000 }).catch(() => null);
      await page.waitForTimeout(3000);
    }
    let cookies = await context.cookies();
    fs.mkdirSync(path.dirname(COOKIE_PATH), { recursive: true });
    fs.writeFileSync(COOKIE_PATH, JSON.stringify(cookies, null, 2), 'utf8');
    tenders = await searchTenders(page);
    console.log(`✅ تم استخراج ${tenders.length} فرصة مطابقة (مصر فقط).`);
    // Always print the Egypt results so staff can review them even if the local DB is unavailable.
    for (const t of tenders) console.log(`   • [${t.id}] ${String(t.title).split('\n')[0].slice(0, 90)} | دولة: ${t.country || '(غير ملتقطة)'} | منظمة: ${t.cells && t.cells[4] ? t.cells[4] : '—'} | موعد: ${t.deadline || '—'}`);
    if (tenders.length) {
      try {
        const { getDatabase } = require('../../lib/storage');
        const database = await getDatabase();
        await database.execute({ sql: 'INSERT INTO system_state(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', args: [STATE_KEY, JSON.stringify(tenders)] });
        console.log('✅ تم حفظ قائمة الفرص في system_state key=ungm_tenders');
      } catch (err) {
        console.warn('⚠️ [UNGM] تعذر حفظ الفرص في قاعدة البيانات (' + err.message + ') — النتائج مطبوعة أعلاه. شغّل بـ NODE_ENV=development محلياً للحفظ.');
      }
    }
  } finally {
    await browser.close();
  }
  return { mode: 'live', tenders };
}

if (require.main === module) {
  const once = process.argv.includes('--once');
  const dryRun = process.argv.includes('--dry-run');
  const submit = process.argv.includes('--submit');
  const open = process.argv.includes('--open');
  const loginFirst = process.argv.includes('--login');
  if (open) {
    openInteractive({ loginFirst }).then((r) => { console.log('✅ [UNGM Agent] اكتمل:', JSON.stringify(r)); process.exit(0); }).catch((err) => { console.error('❌ فشل:', err.message); process.exit(1); });
  } else if (once || dryRun) {
    runCycle({ dryRun, submit }).then((r) => { console.log('✅ [UNGM Agent] اكتمل:', JSON.stringify(r)); process.exit(0); }).catch((err) => { console.error('❌ فشل:', err.message); process.exit(1); });
  } else {
    console.log('شغّل هذا السكربت بـ --once أو --dry-run (أضف --submit لتنفيذ العروض المعتمدة) أو --open [--login] لفتح الصفحة مرئياً');
  }
}
module.exports = { runCycle, openInteractive, submitApproved, submitBid, scrapeTenders, parseNoticeRows, searchTenders, searchViaApi, launchUngm, newUngmContext, parseDeadline, linePriceEgp, lineCurrencyLabel, isEgyptScope, tenderUrl, SEARCH_URL, SEARCH_API_URL, EGYPT_COUNTRY_ID, VENDOR_HOME_URL, DEFAULT_KEYWORDS };


