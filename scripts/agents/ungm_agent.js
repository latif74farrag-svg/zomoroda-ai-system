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
 * سياسة التسعير (لا تُعدَّل هنا): العروض تُحسب في الوكيل بسعر قائمة الهايبرات
 * مع خصم 10% للدفع الكاش، ويتحقق Guardian منها قبل اعتماد الموظف.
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
// TODO: استبدل هذه المحددات بما يطابق حقول بحث بوابة UNGM العامة
const SEARCH_SELECTORS = {
  keyword: 'input[name*="keyword" i], input[placeholder*="keyword" i], input[type="search"]',
  searchButton: 'button:has-text("Search"), button[type="submit"]',
  // جدول النتائج: العنوان | الموعد النهائي | النشر | المنظمة | نوع الفرصة | المرجع | الدولة
  row: 'table tbody tr',
  title: 'td:nth-child(1)',
  deadline: 'td:nth-child(2)',
  reference: 'td:nth-child(6), td:nth-child(5)',
};
// TODO: استبدل هذه المحددات بما يطابق صفحة تقديم العرض في بوابة البائع الفعلية
const SUBMIT_SELECTORS = {
  priceInput: 'input[name="price"], input[name="unit_price"], input[name*="amount" i]',
  cashOption: 'input[value="cash"], label:has-text("Cash"), label:has-text("كاش")',
  submitButton: 'button[type="submit"], button:has-text("Submit"), button:has-text("تقديم")',
  successNotice: '.alert-success, [data-testid="bid-submitted"]',
};

function loadEnvSafe() {
  try { process.loadEnvFile(path.join(ROOT, '.env')); } catch (_) {}
}

async function loadCookies() {
  try { return JSON.parse(fs.readFileSync(COOKIE_PATH, 'utf8')); }
  catch (_) { return []; }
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

// تحليل تاريخ الموعد النهائي من نص الخلية (ISO أو صيغ عرض UNGM الشائعة)
function parseDeadline(text) {
  const raw = String(text || '').trim();
  const ts = Date.parse(raw);
  if (Number.isFinite(ts)) return { deadlineISO: new Date(ts).toISOString(), deadline: raw };
  const m = raw.match(/(\d{1,2})[\/.\s-](\d{1,2})[\/.\s-](\d{2,4})/);
  if (m) {
    const d = new Date(Number(m[3]) < 100 ? 2000 + Number(m[3]) : Number(m[3]), Number(m[2]) - 1, Number(m[1]));
    if (Number.isFinite(d.getTime())) return { deadlineISO: d.toISOString(), deadline: raw };
  }
  return { deadlineISO: null, deadline: raw };
}

// استخراج صفوف الفرص من جدول نتائج البحث العام
async function scrapeTenders(page) {
  const rows = await page.$$(SEARCH_SELECTORS.row);
  const tenders = [];
  for (const row of rows) {
    const title = await row.$eval(SEARCH_SELECTORS.title, el => el.textContent.trim()).catch(() => '');
    const deadlineText = await row.$eval(SEARCH_SELECTORS.deadline, el => el.textContent.trim()).catch(() => '');
    const reference = await row.$eval(SEARCH_SELECTORS.reference, el => el.textContent.trim()).catch(() => '');
    const href = await row.$eval('a[href]', el => el.getAttribute('href') || '').catch(() => '');
    const text = await row.innerText().catch(() => '');
    const id = reference || href.split('/').filter(Boolean).pop() || title.slice(0, 60);
    if (!title || !id) continue;
    const { deadlineISO, deadline } = parseDeadline(deadlineText);
    const unitMatch = text.match(/كرتون|كرتونة|carton|case|box/i);
    tenders.push({
      id, title, deadlineISO, deadline, reference, href,
      unitType: unitMatch ? 'carton' : '', source: SEARCH_URL,
      observedAt: new Date().toISOString(),
    });
  }
  return tenders;
}

// بحث عام بدون تسجيل دخول: لكل كلمة مفتاحية نبحث ونجمع الفرص دون تكرار
async function searchTenders(page, keywords = DEFAULT_KEYWORDS) {
  const found = new Map();
  for (const keyword of keywords) {
    await page.goto(SEARCH_URL);
    await page.waitForSelector(SEARCH_SELECTORS.keyword, { timeout: 15000 }).catch(() => null);
    const box = await page.$(SEARCH_SELECTORS.keyword);
    if (box) {
      await box.fill(keyword);
      await page.click(SEARCH_SELECTORS.searchButton).catch(() => null);
      await page.waitForTimeout(1500);
    }
    const tenders = await scrapeTenders(page).catch(() => []);
    for (const tender of tenders) if (!found.has(tender.id)) found.set(tender.id, tender);
    console.log(`🔎 [UNGM] كلمة "${keyword}": ${tenders.length} فرصة`);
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

// استخراج السعر النهائي (بالجنيه) من سطر عرض معتمد: unit_minor هي بالقرش فعلاً
function linePriceEgp(line) {
  return (Number(line.unit_minor) / 100).toFixed(2);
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

// تقديم عرض واحد عبر بوابة البائع: كتابة السعر بعد خصم الكاش واختيار الدفع الكاش
async function submitBid(page, submission, { dryRun = false } = {}) {
  const url = tenderUrl(submission);
  if (dryRun) {
    const lines = (submission.lines || []).map(line => `${line.name}: ${linePriceEgp(line)} ج.م (من ${Number(line.base_minor) / 100} ج.م، خصم كاش 10%)`).join(' | ');
    console.log(`🧪 [DryRun][Submit] عرض ${submission.tenderId} -> ${url}\n   ${lines}`);
    return { ok: true, dryRun: true, url };
  }
  await page.goto(url);
  const line = (submission.lines || [])[0];
  if (!line) return { ok: false, reason: 'no_lines' };
  await page.waitForSelector(SUBMIT_SELECTORS.priceInput, { timeout: 15000 });
  await page.fill(SUBMIT_SELECTORS.priceInput, linePriceEgp(line));
  await page.click(SUBMIT_SELECTORS.cashOption).catch(() => {}); // اختيار الدفع الكاش إن وُجد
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
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext();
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
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    // Public search needs no login; log in only when credentials are configured so the
    // vendor session (and its saved categories) is available for later submissions.
    if (process.env.UNGM_EMAIL && process.env.UNGM_PASSWORD) await login(page);
    let cookies = await context.cookies();
    fs.mkdirSync(path.dirname(COOKIE_PATH), { recursive: true });
    fs.writeFileSync(COOKIE_PATH, JSON.stringify(cookies, null, 2), 'utf8');
    const tenders = await searchTenders(page);
    console.log(`✅ تم استخراج ${tenders.length} فرصة مطابقة.`);
    if (tenders.length) {
      const { getDatabase } = require('../../lib/storage');
      const database = await getDatabase();
      await database.execute({ sql: 'INSERT INTO system_state(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', args: [STATE_KEY, JSON.stringify(tenders)] });
      console.log('✅ تم حفظ قائمة الفرص في system_state key=ungm_tenders');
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
  if (once || dryRun) {
    runCycle({ dryRun, submit }).then((r) => { console.log('✅ [UNGM Agent] اكتمل:', JSON.stringify(r)); process.exit(0); }).catch((err) => { console.error('❌ فشل:', err.message); process.exit(1); });
  } else {
    console.log('شغّل هذا السكربت بـ --once أو --dry-run (أضف --submit لتنفيذ العروض المعتمدة)');
  }
}
module.exports = { runCycle, submitApproved, submitBid, scrapeTenders, searchTenders, parseDeadline, linePriceEgp, tenderUrl, SEARCH_URL, VENDOR_HOME_URL, DEFAULT_KEYWORDS };


