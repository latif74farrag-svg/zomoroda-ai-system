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
    if (id) quotes.push({ id, title, source: QUOTES_URL, observedAt: new Date().toISOString() });
  }
  return quotes;
}

async function runCycle({ dryRun = false } = {}) {
  loadEnvSafe();
  if (dryRun || !(process.env.VERQUOTE_EMAIL && process.env.VERQUOTE_PASSWORD)) {
    console.log('🧪 [DryRun][Verquote] جاهز للعمل على ' + QUOTES_URL + ' (VERQUOTE_EMAIL/PASSWORD مطلوبة للدخول الفعلي)');
    return { mode: 'dry-run' };
  }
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
  if (once || dryRun) {
    runCycle({ dryRun }).then((r) => { console.log('✅ [Verquote Agent] اكتمل:', JSON.stringify(r)); process.exit(0); }).catch((err) => { console.error('❌ فشل:', err.message); process.exit(1); });
  } else {
    console.log('شغّل هذا السكربت بـ --once أو --dry-run');
  }
}
module.exports = { runCycle, QUOTES_URL };
