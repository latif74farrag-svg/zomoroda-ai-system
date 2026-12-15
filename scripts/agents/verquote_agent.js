/**
 * scripts/agents/verquote_agent.js
 * وكيل مراقبة صفحة مقارنة الأسعار على verquote.com (vendor-dashboard/supplier/quotes/3226)
 * ------------------------------------------------------------------------
 * يتطلب دخولاً (VERQUOTE_EMAIL / VERQUOTE_PASSWORD). الصفحة محمية، لذا نستخدم Playwright
 * لتسجيل الدخول، حفظ ملف الصلاحيات (cookies)، ثم استخراج قائمة الأسعار ونحفظها
 * في system_state key=verquote_quotes لتمريرها إلى الوكيل agentic (lib/agentic/verquote.js).
 *
 * التشغيل:
 *   node --env-file-if-exists=.env scripts/agents/verquote_agent.js --dry-run
 *   node --env-file-if-exists=.env scripts/agents/verquote_agent.js --once
 *   node --env-file-if-exists=.env scripts/agents/verquote_agent.js --once --submit   (تنفيذ العروض المعتمدة)
 *   node --env-file-if-exists=.env scripts/agents/verquote_agent.js --once --submit --dry-run  (معاينة التقديم بدون إرسال)
 *
 * سياسة التسعير (لا تُعدَّل هنا): العروض تُحسب في الوكيل بسعر قائمة الهايبرات
 * مع خصم 10% للدفع الكاش، ويتحقق Guardian منها قبل اعتماد الموظف.
 */
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const COOKIE_PATH = path.join(ROOT, '.runtime', 'agents', 'verquote_cookies.json');
const STATE_PATH = path.join(ROOT, '.runtime', 'agents', 'verquote_state.json');
const QUOTES_URL = 'https://verquote.com/vendor-dashboard/supplier/quotes/3226';
// TODO: استبدل هذه المحددات بما يطابق صفحة دخول verquote.com الفعلية
const LOGIN_SELECTORS = { email: 'input[name=email]', password: 'input[name=password]', submit: 'button[type=submit]' };
// TODO: استبدل هذه المحددات بما يطابق جدول الأسعار على الصفحة
const QUOTE_SELECTORS = { row: 'table tbody tr', id: 'td:nth-child(1)', title: 'td:nth-child(2)' };
// TODO: استبدل هذه المحددات بما يطابق صفحة تقديم العرض على verquote.com الفعلية
const SUBMIT_SELECTORS = {
  priceInput: 'input[name="price"], input[name="unit_price"]',
  cashOption: 'input[value="cash"], label:has-text("Cash"), label:has-text("كاش")',
  submitButton: 'button[type="submit"], button:has-text("Submit"), button:has-text("تقديم")',
  successNotice: '.alert-success, [data-testid="quote-submitted"]',
};
const PENDING_KEY = 'verquote_pending_submissions'; // system_state key لوكيل الإرسال

// رابط صفحة عرض واحد من رابط لوحة التحكم، أو رابط اللوحة نفسه عند تعذر الاستخراج
function quoteUrl(quote, baseUrl = QUOTES_URL) {
  const path = String(quote?.url || quote?.href || '');
  if (/^https?:\/\//i.test(path)) return path;
  if (/^\//.test(path)) return new URL(path, baseUrl).href;
  return baseUrl;
}

// استخراج السعر النهائي (بالجنيه) من سطر عرض معتمد: unit_minor هي بالقرش فعلاً
function linePriceEgp(line) {
  return (Number(line.unit_minor) / 100).toFixed(2);
}

function loadEnvSafe() {
  try { process.loadEnvFile(path.join(ROOT, '.env')); } catch (_) {}
}

async function loadCookies() {
  try { return JSON.parse(fs.readFileSync(COOKIE_PATH, 'utf8')); }
  catch (_) { return []; }
}

async function login(page) {
  if (!(process.env.VERQUOTE_EMAIL && process.env.VERQUOTE_PASSWORD)) {
    throw new Error('VERQUOTE_EMAIL و VERQUOTE_PASSWORD مطلوبة للدخول إلى verquote.com');
  }
  await page.goto('https://verquote.com/login');
  await page.waitForSelector(LOGIN_SELECTORS.email, { timeout: 15000 });
  await page.fill(LOGIN_SELECTORS.email, process.env.VERQUOTE_EMAIL);
  await page.fill(LOGIN_SELECTORS.password, process.env.VERQUOTE_PASSWORD);
  await Promise.all([
    page.waitForNavigation(),
    page.click(LOGIN_SELECTORS.submit)
  ]);
}

async function scrapeQuotes(page) {
  await page.goto(QUOTES_URL);
  await page.waitForSelector(QUOTE_SELECTORS.row, { timeout: 15000 });
  const rows = await page.$$(QUOTE_SELECTORS.row);
  const quotes = [];
  for (const row of rows) {
    const id = await row.$eval(QUOTE_SELECTORS.id, el => el.textContent.trim()).catch(() => '');
    const title = await row.$eval(QUOTE_SELECTORS.title, el => el.textContent.trim()).catch(() => '');
    const href = await row.$eval('a[href]', el => el.getAttribute('href') || '').catch(() => '');
    const text = await row.innerText().catch(() => '');
    const unitMatch = text.match(/كرتون|كرتونة|carton/i);
    if (id) quotes.push({ id, title: title || text.trim().slice(0, 200), unitType: unitMatch ? 'carton' : '', href, source: QUOTES_URL, observedAt: new Date().toISOString() });
  }
  return quotes;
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

// تقديم عرض واحد على صفحة Verquote: كتابة السعر بعد خصم الكاش واختيار الدفع الكاش
async function submitOffer(page, submission, { dryRun = false } = {}) {
  const url = quoteUrl(submission);
  if (dryRun) {
    const lines = (submission.lines || []).map(line => `${line.name}: ${linePriceEgp(line)} ج.م (من ${Number(line.base_minor) / 100} ج.م، خصم كاش 10%)`).join(' | ');
    console.log(`🧪 [DryRun][Submit] عرض #${submission.quoteId} -> ${url}\n   ${lines}`);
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
    console.log('📭 [Verquote] لا توجد عروض معتمدة منتظرة للإرسال.');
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
      const res = await submitOffer(page, submission, { dryRun });
      if (res.ok) {
        submitted++;
        console.log(`✅ تم تقديم عرض #${submission.quoteId}${dryRun ? ' (معاينة)' : ''}`);
      } else {
        remaining.push(submission);
        console.warn(`⚠️ تعذر تقديم عرض #${submission.quoteId}: ${res.reason}`);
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
  if (dryRun || !(process.env.VERQUOTE_EMAIL && process.env.VERQUOTE_PASSWORD)) {
    console.log('🧪 [DryRun][Verquote] جاهز للعمل على ' + QUOTES_URL + ' (VERQUOTE_EMAIL/PASSWORD مطلوبة للدخول الفعلي)');
    return { mode: 'dry-run' };
  }
  if (submit) return submitApproved({ dryRun });
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    await login(page);
    let cookies = await context.cookies();
    fs.mkdirSync(path.dirname(COOKIE_PATH), { recursive: true });
    fs.writeFileSync(COOKIE_PATH, JSON.stringify(cookies, null, 2), 'utf8');
    const quotes = await scrapeQuotes(page);
    console.log(`✅ تم استخراج ${quotes.length} عرض سعر.`);
    if (quotes.length) {
      const { getDatabase } = require('../../lib/storage');
      const database = await getDatabase();
      await database.execute({ sql: 'INSERT INTO system_state(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', args: ['verquote_quotes', JSON.stringify(quotes)] });
      console.log('✅ تم حفظ قائمة الأسعار في system_state key=verquote_quotes');
    }
  } finally {
    await browser.close();
  }
  return { mode: 'live', quotes };
}

if (require.main === module) {
  const once = process.argv.includes('--once');
  const dryRun = process.argv.includes('--dry-run');
  const submit = process.argv.includes('--submit');
  if (once || dryRun) {
    if (submit && dryRun) {
      // معاينة التقديم: تقرأ العروض المعتمدة وتعرض ما سيُرسَل دون دخول أو إرسال فعلي
      loadPendingSubmissions().then(async (pending) => {
        if (!pending.length) console.log('📭 [Verquote] لا توجد عروض معتمدة منتظرة للإرسال.');
        for (const submission of pending) console.log('🧪 [DryRun][Submit]', JSON.stringify(submission));
        console.log('✅ [Verquote Agent] اكتمل:', JSON.stringify({ mode: 'submit', dryRun: true, pending: pending.length }));
        process.exit(0);
      }).catch((err) => { console.error('❌ فشل:', err.message); process.exit(1); });
    } else {
      runCycle({ dryRun, submit }).then((r) => { console.log('✅ [Verquote Agent] اكتمل:', JSON.stringify(r)); process.exit(0); }).catch((err) => { console.error('❌ فشل:', err.message); process.exit(1); });
    }
  } else {
    console.log('شغّل هذا السكربت بـ --once أو --dry-run (أضف --submit لتنفيذ العروض المعتمدة)');
  }
}
module.exports = { runCycle, submitApproved, submitOffer, linePriceEgp, quoteUrl, QUOTES_URL };
