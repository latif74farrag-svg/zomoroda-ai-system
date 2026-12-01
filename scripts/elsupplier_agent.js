/**
 * scripts/elsupplier_agent.js
 * وكيل إدارة صفحة ElSupplier المخصص والمستقل (AlZumurda-Green - 23015)
 * ------------------------------------------------------------------------
 * المهام الحصرية لهذا الوكيل:
 * 1. تدوير العروض الخاصة كل أسبوعين (14 يوماً):
 *    - يلغي العروض القديمة تلقائياً
 *    - يختار 10 منتجات جديدة بالتناوب من القائمة ويُفعّل عليها خصم 10%
 * 2. متابعة رسائل العملاء وطلبات الأسعار والرد وفق قائمة أسعار الهيبرات (+ تنبيه تيليجرام)
 * 3. عرض خطة الأصناف الناقصة من كتالوج الهيبرات وصورها المحلية الجاهزة للرفع
 *
 * التشغيل:
 *   node --env-file-if-exists=.env scripts/elsupplier_agent.js          (تشغيل مستمر كل 6 ساعات)
 *   node --env-file-if-exists=.env scripts/elsupplier_agent.js --once   (دورة واحدة فورية)
 *   node --env-file-if-exists=.env scripts/elsupplier_agent.js --plan   (معاينة الخطة بدون API)
 */

const fs = require('fs');
const path = require('path');
const elsupplier = require('../lib/integrations/elsupplier');

const STATE_FILE = path.join(__dirname, '..', 'elsupplier_state.json');
const POLL_INTERVAL_MS = 6 * 60 * 60 * 1000; // كل 6 ساعات
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function loadState() {
  try {
    if (fs.existsSync(STATE_FILE)) {
      return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
    }
  } catch (e) {
    console.warn('⚠️ تعذر قراءة elsupplier_state.json:', e.message);
  }
  return {
    offerCursor: 0,
    lastOfferRotationAt: null,
    activeOfferProducts: [],
    repliedChatIds: [],
    lastCheckedAt: null,
  };
}

function saveState(state) {
  fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2), 'utf8');
}

async function notifyTelegram(text) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHANNEL_ID;
  if (!token || !chatId) return { skipped: true };
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text, parse_mode: 'Markdown' }),
      signal: AbortSignal.timeout(15000),
    });
    return await res.json();
  } catch (err) {
    console.warn('⚠️ فشل إرسال تنبيه تيليجرام:', err.message);
    return { error: err.message };
  }
}

/**
 * تنفيذ دورة التدوير النصف شهرية للعروض (10 منتجات بخصم 10% كل 14 يوماً)
 */
async function rotateBiweeklyOffers(products, state, { dryRun = false } = {}) {
  if (!elsupplier.isOfferRotationDue(state)) {
    const nextDate = new Date(new Date(state.lastOfferRotationAt).getTime() + elsupplier.BIWEEKLY_MS);
    console.log(`⏳ التدوير القادم للعروض (10 منتجات -10%) مجدول في: ${nextDate.toISOString()}`);
    return { rotated: false, nextRotationAt: nextDate.toISOString() };
  }

  const batch = elsupplier.selectBiweeklyOfferBatch(products, state, {
    batchSize: elsupplier.OFFER_BATCH_SIZE,
    discountRate: 0.10,
  });

  console.log(`🔄 بدء تدوير العروض (10 منتجات بخصم 10%): إلغاء ${batch.toRemove.length} عرض قديم وتفعيل ${batch.toCreate.length} عرض جديد...`);

  if (dryRun) {
    return { rotated: false, dryRun: true, batch };
  }

  const removed = [];
  for (const oldOffer of batch.toRemove) {
    if (!oldOffer.promotionId) continue;
    try {
      await elsupplier.removePromotion(oldOffer.promotionId);
      removed.push(oldOffer.productId);
    } catch (err) {
      console.warn(`⚠️ تعذر إلغاء العرض ${oldOffer.promotionId} للمنتج ${oldOffer.productId}: ${err.message}`);
    }
  }

  const created = [];
  for (const item of batch.toCreate) {
    try {
      const res = await elsupplier.addPromotion(item.productId, item.offerPrice, item.minQty, {
        currentPrice: item.basePrice,
      });
      const promoId = res?.data?.id || res?.data?.promotionId || null;
      created.push({
        productId: item.productId,
        promotionId: promoId,
        name: item.name,
        basePrice: item.basePrice,
        offerPrice: item.offerPrice,
      });
      console.log(`✅ [عرض -10%] ${item.name} (${item.productId}): ${item.basePrice} -> ${item.offerPrice}`);
    } catch (err) {
      console.warn(`⚠️ تعذر تفعيل العرض للمنتج ${item.productId}: ${err.message}`);
    }
  }

  state.offerCursor = batch.nextCursor;
  state.lastOfferRotationAt = new Date().toISOString();
  state.activeOfferProducts = created.map((c) => ({ productId: c.productId, promotionId: c.promotionId }));
  saveState(state);

  await notifyTelegram(
    `🏷️ *تدوير عروض ElSupplier (كل أسبوعين)*\n` +
    `• تم إلغاء: ${removed.length} عرض سابق\n` +
    `• تم تفعيل خصم 10% على ${created.length} منتجات جديدة:\n` +
    created.map((c) => `  - ${c.name}: *${c.offerPrice} ج.م* (بدلاً من ${c.basePrice})`).join('\n')
  );

  return { rotated: true, removed, created, nextCursor: state.offerCursor };
}

async function ensureAuthenticated() {
  if (process.env.ELSUPPLIER_TOKEN) {
    try {
      await elsupplier.fetchAllProducts({ token: process.env.ELSUPPLIER_TOKEN });
      return {
        token: process.env.ELSUPPLIER_TOKEN,
        supplierId: Number(process.env.ELSUPPLIER_SUPPLIER_ID || 23015),
      };
    } catch (err) {
      if (!String(err.message).includes('(401)')) throw err;
      console.warn('⚠️ توكن ELSUPPLIER_TOKEN الحالي غير صالح أو منتهي الصلاحية (401).');
    }
  }

  if (process.env.ELSUPPLIER_EMAIL && process.env.ELSUPPLIER_PASSWORD) {
    const auth = await elsupplier.loginWithCredentials(
      process.env.ELSUPPLIER_EMAIL,
      process.env.ELSUPPLIER_PASSWORD
    );
    process.env.ELSUPPLIER_TOKEN = auth.token;
    if (auth.supplier?.id) {
      process.env.ELSUPPLIER_SUPPLIER_ID = String(auth.supplier.id);
    }
    console.log(`🔑 تم تسجيل الدخول بنجاح لحساب ElSupplier (${auth.supplier?.company_name || auth.supplier?.id || 'supplier'})`);
    return {
      token: auth.token,
      supplierId: Number(auth.supplier?.id || process.env.ELSUPPLIER_SUPPLIER_ID || 23015),
    };
  }

  throw new Error('ELSUPPLIER_TOKEN منتهي أو غير مكتمل (401 Unauthenticated)، ولم يتم ضبط ELSUPPLIER_EMAIL / ELSUPPLIER_PASSWORD');
}

/**
 * فحص رسائل العملاء على ElSupplier والرد أو التنبيه
 */
async function handleInboundChats(hypermarketItems, state, { dryRun = false, supplierId = 23015 } = {}) {
  const chatsRes = await elsupplier.fetchUserChats(supplierId);
  const chats = chatsRes?.data?.user_chats || chatsRes?.data?.List || chatsRes?.data?.chats || [];
  if (!Array.isArray(chats) || chats.length === 0) {
    console.log('💬 لا توجد محادثات عملاء جديدة على ElSupplier.');
    return { checked: 0, replied: 0 };
  }

  if (!Array.isArray(state.repliedChatIds)) state.repliedChatIds = [];
  let replied = 0;

  for (const chat of chats) {
    const customerId = chat.user?.id || chat.user_id || chat.id;
    const senderName = chat.user?.user_name || chat.user?.companyName || chat.user?.company_name || chat.user_name || chat.name || '';
    const msgText = chat.lastMessageToShow || chat.last_message || chat.message || '';
    const msgDate = chat.date || '';
    const dedupeKey = `${customerId}:${msgDate}:${msgText.slice(0, 40)}`;
    if (!customerId || !msgText) continue;

    // التحقق من آخر رسالة في المحادثة للتأكد أنها من العميل وليست من المورد
    let lastFromUser = chat.unseenMessagesCheck !== 1;
    try {
      const threadRes = await elsupplier.fetchUserChatMessages(customerId);
      const msgs = threadRes?.data?.user_chat;
      if (Array.isArray(msgs) && msgs.length > 0) {
        const latest = msgs[msgs.length - 1];
        lastFromUser = latest.from === 'User';
      }
    } catch {
      // Fallback to unseenMessagesCheck if thread fetch fails
    }

    if (!lastFromUser) continue;
    if (state.repliedChatIds.includes(dedupeKey)) continue;

    const reply = elsupplier.draftCustomerReply(msgText, { senderName, hypermarketItems });
    if (process.env.ELSUPPLIER_AUTO_REPLY === 'true' && !dryRun) {
      await elsupplier.sendChatMessage(customerId, reply);
      state.repliedChatIds.push(dedupeKey);
      replied++;
      console.log(`💬 تم الرد التلقائي على العميل (${senderName || customerId})`);
    } else {
      console.log(`📩 رسالة بانتظار المراجعة من (${senderName || customerId}): "${msgText.slice(0, 60)}"`);
      await notifyTelegram(
        `📩 *رسالة جديدة على ElSupplier*\nالعميل: ${senderName || customerId}\nالرسالة: ${msgText}\n\n*الرد المقترح:*\n${reply}`
      );
      state.repliedChatIds.push(dedupeKey);
    }
  }
  return { checked: chats.length, replied };
}

async function runCycle({ dryRun = false } = {}) {
  const hypermarketItems = elsupplier.loadHypermarketPriceList();
  const missingCatalog = elsupplier.buildMissingCatalogProducts(hypermarketItems);
  const state = loadState();

  console.log('======================================================');
  console.log('🛒 وكيل ElSupplier المخصص (AlZumurda-Green - 23015)');
  console.log(`📋 أصناف شيت الهيبرات: ${hypermarketItems.length} | أصناف ناقصة مجهزة بالصور: ${missingCatalog.length}`);
  console.log('======================================================');

  if (dryRun || !elsupplier.configured()) {
    console.log('ℹ️ وضع المعاينة (أضف ELSUPPLIER_TOKEN في .env للتشغيل المباشر على API المنصة).');
    console.log('\n📦 الأصناف الناقصة الجاهزة للرفع بالصور والأسعار:');
    missingCatalog.forEach((m, i) => {
      console.log(`  ${i + 1}. ${m.name} | ${m.cartonPostVat} ج.م | صورة: ${m.imageFile} (${m.imageExists ? 'متوفرة' : 'مفقودة'})`);
    });
    return { mode: 'plan', missingCount: missingCatalog.length };
  }

  const { supplierId } = await ensureAuthenticated();
  const products = await elsupplier.fetchAllProducts();
  console.log(`📦 إجمالي المنتجات الحالية على المنصة: ${products.length}`);

  const offerResult = await rotateBiweeklyOffers(products, state, { dryRun });
  const chatResult = await handleInboundChats(hypermarketItems, state, { dryRun, supplierId });

  state.lastCheckedAt = new Date().toISOString();
  saveState(state);

  return { mode: 'live', productsCount: products.length, offerResult, chatResult };
}

async function main() {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--plan') || args.includes('--dry-run');
  const once = args.includes('--once') || dryRun;

  if (once) {
    await runCycle({ dryRun });
    return;
  }

  for (;;) {
    try {
      await runCycle({ dryRun: false });
    } catch (err) {
      console.error('❌ خطأ في دورة وكيل ElSupplier:', err.message);
    }
    await sleep(POLL_INTERVAL_MS);
  }
}

if (require.main === module) {
  try {
    const envPath = path.join(__dirname, '..', '.env');
    if (fs.existsSync(envPath) && typeof process.loadEnvFile === 'function') {
      process.loadEnvFile(envPath);
    }
  } catch (err) {
    console.warn('⚠️ تعذر تحميل .env تلقائياً:', err.message);
  }
  main().catch((err) => {
    console.error('❌ فشل تشغيل وكيل ElSupplier:', err.message);
    process.exit(1);
  });
}

module.exports = {
  loadState,
  saveState,
  rotateBiweeklyOffers,
  handleInboundChats,
  runCycle,
};
