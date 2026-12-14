/**
 * scripts/agents/easyorders_agent.js
 * وكيل إيزي أوردر المستقل والمخصص (zomoroda-easyorder)
 * ------------------------------------------------------------------------
 * المهام الحصرية:
 * 1. مراقبة متجر Zomrda Store على EasyOrders عبر Public API (Api-Key)
 * 2. جلب الطلبات الجديدة وتحويلها للشكل الموحد ('easy-orders') والتنبيه الفوري عبر تيليجرام
 * 3. فحص صحة الكتالوج (الصور، العروض، أقسام البراند في الهيدر) وحفظ تقرير الحالة
 *
 * التشغيل:
 *   node --env-file-if-exists=.env scripts/agents/easyorders_agent.js --dry-run --once
 *   node --env-file-if-exists=.env scripts/agents/easyorders_agent.js --once
 */

const fs = require('fs');
const path = require('path');
const easyorders = require('../../lib/integrations/easyorders');
const channelAdapter = require('../../lib/integrations/channel-adapter');

const ROOT_DIR = path.join(__dirname, '..', '..');
const RUNTIME_DIR = path.join(ROOT_DIR, '.runtime', 'agents');
const STATE_PATH = path.join(RUNTIME_DIR, 'easyorders_state.json');
const POLL_INTERVAL_MS = 30 * 60 * 1000; // كل 30 دقيقة

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function loadEnvSafe() {
  try {
    const envPath = path.join(ROOT_DIR, '.env');
    if (fs.existsSync(envPath) && typeof process.loadEnvFile === 'function') {
      process.loadEnvFile(envPath);
    }
  } catch (_) {}
}

function loadState(statePath = STATE_PATH) {
  try {
    if (fs.existsSync(statePath)) {
      return JSON.parse(fs.readFileSync(statePath, 'utf8'));
    }
  } catch (_) {}
  return {
    seenOrderIds: [],
    lastCheckedAt: null,
    lastAudit: null,
    totalOrdersObserved: 0,
  };
}

function saveState(state, statePath = STATE_PATH) {
  if (Array.isArray(state.seenOrderIds) && state.seenOrderIds.length > 500) {
    state.seenOrderIds = state.seenOrderIds.slice(-500);
  }
  fs.mkdirSync(path.dirname(statePath), { recursive: true });
  fs.writeFileSync(statePath, JSON.stringify(state, null, 2), 'utf8');
}

async function notifyTelegram(text, fetcher = fetch) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHANNEL_ID;
  if (!token || !chatId) return { skipped: true };
  try {
    const res = await fetcher(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text, parse_mode: 'Markdown' }),
      signal: AbortSignal.timeout(15000),
    });
    return await res.json();
  } catch (err) {
    console.warn('⚠️ [EasyOrders] تعذر إرسال تنبيه تيليجرام:', err.message);
    return { error: err.message };
  }
}

async function runCycle({ dryRun = false, fetcher = fetch, statePath = STATE_PATH, apiKey = process.env.EASYORDERS_API_KEY } = {}) {
  loadEnvSafe();
  const effectiveKey = apiKey || process.env.EASYORDERS_API_KEY;
  const state = loadState(statePath);

  if (dryRun || !effectiveKey) {
    console.log(`🧪 [DryRun][EasyOrders] جاهز للعمل على ${process.env.EASYORDERS_STORE_DOMAIN || 'zomrda-store.myeasyorders.com'} (API Configured: ${Boolean(effectiveKey)})`);
    return { mode: 'dry-run', configured: Boolean(effectiveKey), state };
  }

  const [products, categories, orders] = await Promise.all([
    easyorders.fetchProducts({ apiKey: effectiveKey, fetcher }),
    easyorders.fetchCategories({ apiKey: effectiveKey, fetcher }),
    easyorders.fetchOrders({ apiKey: effectiveKey, fetcher }),
  ]);

  const audit = easyorders.auditCatalogHealth(products, categories);
  const seenSet = new Set(Array.isArray(state.seenOrderIds) ? state.seenOrderIds : []);
  const newOrders = [];

  for (const rawOrder of orders) {
    const id = String(rawOrder.id || rawOrder.order_id || '');
    if (!id || seenSet.has(id)) continue;

    const normalized = easyorders.normalizeOrder(rawOrder);
    let validated = null;
    let validationError = null;
    try {
      validated = channelAdapter.validateOrder('easy-orders', normalized);
    } catch (err) {
      validationError = err.message;
    }

    newOrders.push({ id, raw: rawOrder, normalized, validated, validationError });
    seenSet.add(id);

    await notifyTelegram(
      `🛒 *طلب جديد على EasyOrders (Zomrda Store)*\n` +
      `• رقم الطلب: \`${id}\`\n` +
      `• العميل: ${normalized.customer_name || 'غير محدد'} (${normalized.customer_phone || '-'})\n` +
      `• العنوان: ${normalized.customer_address || '-'}\n` +
      `• الإجمالي: *${rawOrder.total_cost || 0} ج.م* (${normalized.payment.toUpperCase()})\n` +
      `• عدد البنود: ${normalized.lines.length}`,
      fetcher
    );
  }

  state.seenOrderIds = Array.from(seenSet);
  state.lastCheckedAt = new Date().toISOString();
  state.lastAudit = audit;
  state.totalOrdersObserved = orders.length;
  saveState(state, statePath);

  console.log(
    `🛍️ [EasyOrders] منتجات: ${audit.totalProducts} | أقسام: ${audit.totalCategories} | طلبات: ${orders.length} (جديد: ${newOrders.length}) | صور موحدة تحتاج تحديث: ${audit.placeholderThumbCount} | عروض بدون خصم: ${audit.missingSalePriceOfferCount}`
  );

  return { mode: 'live', audit, ordersCount: orders.length, newOrders };
}

async function main() {
  loadEnvSafe();
  const dryRun = process.argv.includes('--dry-run');
  const once = process.argv.includes('--once');
  const syncCatalog = process.argv.includes('--sync-catalog');
  console.log('🛍️ بدء تشغيل وكيل EasyOrders المستقل (zomoroda-easyorder)...');

  if (syncCatalog) {
    const syncRes = await easyorders.syncHypermarketCatalogToEasyOrders({ dryRun });
    console.log('✅ [EasyOrders Sync]', JSON.stringify(syncRes));
    return;
  }

  if (dryRun || once) {
    await runCycle({ dryRun });
    return;
  }

  for (;;) {
    try {
      await runCycle({ dryRun: false });
    } catch (err) {
      console.error('❌ [EasyOrders Agent] خطأ في الدورة:', err.message);
    }
    await sleep(POLL_INTERVAL_MS);
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error('❌ [EasyOrders Agent] فشل الإقلاع:', err.message);
    process.exit(1);
  });
}

module.exports = { loadState, saveState, runCycle };
