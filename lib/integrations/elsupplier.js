/**
 * lib/integrations/elsupplier.js
 * وكيل إدارة صفحة المورد على بوابة ElSupplier (AlZumurda-Green - 23015)
 * ------------------------------------------------------------------------
 * 1. قراءة قائمة أسعار الهيبرات المعتمدة (سعر الكرتونة بعد ضريبة 14% + عدد القطع)
 * 2. حساب خطط تحديث الأسعار (+10% لديلفا والمياه المعدنية وباقي الأصناف غير المدرجة)
 * 3. تدوير العروض الخاصة كل أسبوعين (14 يوماً): إلغاء العروض القديمة وتفعيل خصم 10% على 10 منتجات جديدة بالتناوب
 * 4. حصر الأصناف الناقصة من كتالوج الهيبرات وربطها بصورها المحلية لرفعها على المنصة
 * 5. صياغة الردود التجارية على رسائل العملاء وطلبات الأسعار
 */

const fs = require('fs');
const path = require('path');
const XLSX = require('xlsx');

const DEFAULT_API_BASE = 'https://portal.elsupplier.com/backend/public/api/supplier';
const DEFAULT_EXCEL_PATH = path.join(__dirname, '..', '..', 'أسعار_الهيبرات_11-2026.xlsx');
const ASSETS_PRODUCTS_DIR = path.join(__dirname, '..', '..', 'assets', 'store-products');

const BIWEEKLY_MS = 14 * 24 * 60 * 60 * 1000;
const OFFER_BATCH_SIZE = 10;

function round2(value) {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}

function configured(env = process.env) {
  return Boolean(env && (env.ELSUPPLIER_TOKEN || (env.ELSUPPLIER_EMAIL && env.ELSUPPLIER_PASSWORD)));
}

/**
 * قراءة جدول أسعار الهيبرات من ملف الإكسل المعتمد
 */
function loadHypermarketPriceList(excelPath = DEFAULT_EXCEL_PATH) {
  if (!fs.existsSync(excelPath)) {
    throw new Error(`Hypermarket price list not found: ${excelPath}`);
  }
  const wb = XLSX.readFile(excelPath);
  const sheet = wb.Sheets[wb.SheetNames[0]];
  const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' });

  return rows
    .filter((r) => typeof r[0] === 'number' && r[2])
    .map((r) => ({
      index: r[0],
      barcode: String(r[1] || '').trim(),
      name: String(r[2] || '').trim(),
      brand: String(r[3] || '').trim(),
      qtyPerCarton: Number(r[4]) || 0,
      cartonPreVat: round2(r[5]),
      unitPreVat: round2(r[6]),
      cartonPostVat: round2(r[7]),
      unitPostVat: round2(r[8]),
      consumerPrice: round2(r[9]),
    }));
}

/**
 * خريطة الربط الثابتة بين معرفات ElSupplier وباركودات شيت الهيبرات
 */
const ELSUPPLIER_HYPERMARKET_MAP = {
  29746: '6225000249967', // رونزا 120منديل *12
  29832: '6224009893515', // رونزا لافندر 120 *12
  29779: '6225000249950', // رونزا اطفال وكبار 120 *12
  29780: '6223014540995', // رونزا اطفال وكبار 72 *24
  29834: '6224009893225', // رونزا لافندر 72 *24
  29773: '6224009893256', // رونزا حماية اكيدة 40 *36
  29833: '6224009893256', // رونزا حماية اكيدة 40 *36
  29784: '6224009893249', // رونزا حماية 20 *50
  29783: '6223014540537', // رونزا مزيل مكياج 25 *72
  29772: '6224009893409', // رونزا جيب 15 *288
  29770: '6224009893096', // معطر جو رونزا 460 مل *6
  29771: '6223014540353', // معطر ارضيات رونزا 1000 مل *6
  29775: '6223014540377', // معطر ارضيات رونزا 250 مل *12
  29766: '6224009893133', // فوط مطبخ 3 قطع رونزا *24
  29767: '6224009893140', // فوط مطبخ رول رونزا 20 ق *18
  29777: '6223014540933', // يونو 120 *12
  29778: '6223014540971', // يونو 72 *24
  29786: '6223014540964', // يونو اخضر 72 *24
  29781: '6225000300866', // يونو 40 *40
  29785: '6223014540896', // يونو جيب 10 *288
  29835: '6223014540094', // عرض 2 قطعة رونزا 120 *6
  29836: '6223014540100', // عرض 3 قطعه رونزا 72 *8
  36755: '6223014540711', // رونزا حديثى الولاده 54 - 28 بالكرتونة
  36756: '6223014540117', // عرض 3 قطعه رونزا حمايه 40 - 12 بالكرتونة
  36757: '6223014540124', // عرض 3 قطعه رونزا مزيل مكياج 25 - 24 بالكرتونة
  36758: '6223014540254', // عرض 4 قطعه رونزا جيب 15 - 72 بالكرتونة
  36759: '6223014540131', // عرض 2 قطعه رونزا معطر جو مشكل - 3 بالكرتونة
  36760: '6223014540148', // عرض 2 قطعه رونزا فوطه مطبخ - 12 بالكرتونة
  36761: '6223014540162', // عرض (1 قطعه 120 + 1 قطعه 72) يونو - 6 بالكرتونة
  36762: '6223014540186', // عرض التوفير (3 قطعه 20 حمايه) - 16 بالكرتونة
  36763: '6223014540193', // عرض العيله (2 رول مطبخ 20 شيت) - 9 بالكرتونة
  36764: '6223014540179', // رونزا رول قماش تنظيف بدون وبره 20 ق - 20 بالكرتونة
  36765: '6223014540827', // منديل منظف وملمع للأحذية - 500 بالكرتونة
  36766: '6223014540926', // فوطة نعناع منعشة 1*24 للشرنك - 24 بالكرتونة
  36767: '6223014540858', // يونو منظف أطباق ليمون أخضر 650 جم - 12 بالكرتونة
};

/**
 * خريطة الأصناف الناقصة من كتالوج الهيبرات وصورها المحلية المعتمدة
 */
const MISSING_HYPERMARKET_IMAGE_MAP = {
  '6223014540711': 'ronza-newborn-54.jpg',       // رونزا حديثى الولاده 54 - 28 بالكرتونة
  '6223014540117': 'ronza-protection-40.jpg',    // عرض 3 قطعه رونزا حمايه 40 منديل - 12 بالكرتونة
  '6223014540124': 'nov-off-remover-25-x3.jpg',  // عرض 3 قطعه رونزا مزيل مكياج 25 منديل - 24 بالكرتونة
  '6223014540254': 'ronza-pocket-15.jpg',        // عرض 4 قطعه رونزا جيب 15 منديل - 72 بالكرتونة
  '6223014540131': 'nov-off-air-2.jpg',          // عرض 2 قطعه رونزا معطر جو مشكل - 3 بالكرتونة
  '6223014540148': 'ronza-kitchen-towels-3.jpg', // عرض 2 قطعه رونزا فوطه مطبخ - 12 بالكرتونة
  '6223014540162': 'nov-off-noi-120-72.jpg',     // عرض (1 قطعه 120 + 1 قطعه 72) يونو - 6 بالكرتونة
  '6223014540186': 'ronza-protection-20.jpg',    // عرض التوفير (3 قطعه 20 منديل حمايه) - 16 بالكرتونة
  '6223014540193': 'ronza-kitchen-roll-20.jpg',  // عرض العيله (2 رول مطبخ رونزا 20 شيت) - 9 بالكرتونة
  '6223014540179': 'lint-free-cleaning-roll.jpg',// رونزا رول قماش تنظيف بدون وبره 20 قطعه - 20 بالكرتونة
  '6223014540827': 'nov-pocket-shoe.jpg',        // منديل منظف وملمع للأحذية - 500 بالكرتونة
  '6223014540926': 'nov-tools-yellow-20.jpg',    // فوطة نعناع منعشة 1*24 للشرنك - 24 بالكرتونة
  '6223014540858': 'nov-home-dish-650.jpg',      // يونو منظف أطباق ليمون أخضر 650 جم - 12 بالكرتونة
};

/**
 * تجهيز قائمة المنتجات الناقصة من شيت الهيبرات بالصور والأسعار
 */
function buildMissingCatalogProducts(hypermarketItems) {
  const byBarcode = new Map(hypermarketItems.map((i) => [i.barcode, i]));
  const result = [];

  for (const [barcode, imageFile] of Object.entries(MISSING_HYPERMARKET_IMAGE_MAP)) {
    const item = byBarcode.get(barcode);
    if (!item) continue;
    const imagePath = path.join(ASSETS_PRODUCTS_DIR, imageFile);
    result.push({
      barcode,
      name: `${item.name} - ${item.qtyPerCarton} بالكرتونة`.replace(/\s*-\s*(\d+)\s*بالكرتونة\s*-\s*\1\s*بالكرتونة/, ' - $1 بالكرتونة'),
      rawName: item.name,
      brand: item.brand,
      qtyPerCarton: item.qtyPerCarton,
      unitLabel: `${item.qtyPerCarton} x كرتونة`,
      cartonPostVat: item.cartonPostVat,
      imageFile,
      imagePath,
      imageExists: fs.existsSync(imagePath),
      isOffer: /عرض/.test(item.name),
    });
  }
  return result;
}

/**
 * حساب خطة التسعير والعروض لمنتجات ElSupplier:
 * - رونزا ويونو: سعر الكرتونة بعد ضريبة 14% من شيت الهيبرات
 * - باقي الأصناف (ديلفا، المياه المعدنية، لي لي، فوط يونو، المنديل الواحد، جرانت، ليفة...): +10% فوق السعر الحالي
 */
function computePricePlan(portalProducts, hypermarketItems, options = {}) {
  const offerDiscountRate = options.offerDiscountRate ?? 0.10;
  const nonHypermarketMarkupRate = options.nonHypermarketMarkupRate ?? options.delvaWaterMarkupRate ?? 0.10;

  const byBarcode = new Map(hypermarketItems.map((i) => [i.barcode, i]));
  const updates = [];

  for (const product of portalProducts) {
    const id = Number(product.id);
    const name = String(product.name || '');
    const currentPrice = Number(product.price ?? product.base_price ?? product.basePrice ?? 0);
    const barcode = ELSUPPLIER_HYPERMARKET_MAP[id];

    if (barcode && byBarcode.has(barcode)) {
      const sheetItem = byBarcode.get(barcode);
      const newPrice = sheetItem.cartonPostVat;
      const isOffer = /عرض/.test(name) || /عرض/.test(sheetItem.name);
      updates.push({
        id,
        name,
        source: 'hypermarket_vat',
        currentPrice,
        newPrice,
        qtyPerCarton: sheetItem.qtyPerCarton,
        isOffer,
        offerPrice: isOffer ? round2(newPrice * (1 - offerDiscountRate)) : null,
      });
      continue;
    }

    const newPrice = round2(currentPrice * (1 + nonHypermarketMarkupRate));
    const source = /مياه\s*معدني|بيرتي|الصفا/.test(name)
      ? 'mineral_water_plus_10pct'
      : /ديلفا/.test(name)
        ? 'delva_plus_10pct'
        : 'remaining_plus_10pct';

    updates.push({
      id,
      name,
      source,
      currentPrice,
      newPrice,
      qtyPerCarton: null,
      isOffer: false,
      offerPrice: null,
    });
  }

  return updates;
}

/**
 * فحص موعد التدوير النصف شهري للعروض (كل 14 يوماً)
 */
function isOfferRotationDue(state = {}, now = Date.now()) {
  if (!state.lastOfferRotationAt) return true;
  const lastMs = typeof state.lastOfferRotationAt === 'number'
    ? state.lastOfferRotationAt
    : new Date(state.lastOfferRotationAt).getTime();
  if (!Number.isFinite(lastMs)) return true;
  return now - lastMs >= BIWEEKLY_MS;
}

/**
 * اختيار الدفعة التالية من 10 منتجات لتفعيل خصم 10% عليها وإلغاء العروض السابقة
 * يدور على القائمة بالكامل بالتتابع 10 منتجات كل أسبوعين.
 */
function selectBiweeklyOfferBatch(portalProducts, state = {}, options = {}) {
  const batchSize = options.batchSize ?? OFFER_BATCH_SIZE;
  const discountRate = options.discountRate ?? 0.10;
  const sorted = [...portalProducts]
    .filter((p) => Number(p.base_price ?? p.price ?? p.basePrice ?? 0) > 0)
    .sort((a, b) => Number(a.id) - Number(b.id));

  if (sorted.length === 0) {
    return { toRemove: [], toCreate: [], nextCursor: 0 };
  }

  const start = ((Number(state.offerCursor) || 0) % sorted.length + sorted.length) % sorted.length;
  const count = Math.min(batchSize, sorted.length);
  const selected = [];

  for (let i = 0; i < count; i++) {
    selected.push(sorted[(start + i) % sorted.length]);
  }

  const toCreate = selected.map((p) => {
    const basePrice = Number(p.base_price ?? p.price ?? p.basePrice);
    const exactOffer = round2(basePrice * (1 - discountRate));
    return {
      productId: Number(p.id),
      name: String(p.name || ''),
      basePrice,
      offerPrice: exactOffer,
      integerOfferPrice: Math.round(exactOffer),
      minQty: 1,
    };
  });

  const activeOfferIds = Array.isArray(state.activeOfferProducts)
    ? state.activeOfferProducts
    : sorted.filter((p) => p.promotion || p.promotionId).map((p) => ({
        productId: Number(p.id),
        promotionId: p.promotion?.id || p.promotionId || null,
      }));

  return {
    toRemove: activeOfferIds,
    toCreate,
    nextCursor: (start + count) % sorted.length,
  };
}

/**
 * صياغة رد تجاري بشري لرسالة عميل على ElSupplier وفق أسعار الهيبرات
 */
function draftCustomerReply(messageText, { senderName = '', hypermarketItems = [] } = {}) {
  const text = String(messageText || '').trim();
  const greeting = senderName ? `أهلاً بحضرتك أ/ ${senderName}،` : 'أهلاً بحضرتك،';

  if (/باله|بالة|ديلفا|ورقي/.test(text)) {
    return (
      `${greeting} يسعدنا تواصلك مع الزمردة للتجارة والتوريد 🌸\n` +
      `متاح لدينا بالات مناديل ديلفا (550 / 500 / 400 / 300 / 150 سحب ورولات المطبخ والتواليت) بأحدث أسعار التوريد الشاملة لضريبة القيمة المضافة.\n` +
      `ممكن توضح لنا الأصناف والكمية المطلوبة ومكان التسليم لنجهز لحضرتك عرض السعر النهائي فوراً؟`
    );
  }

  if (/كرتون|سعر|عرض|رونزا|يونو|معطر|فوط/.test(text)) {
    const sampleOffer = hypermarketItems.find((i) => i.barcode === '6223014540094');
    const offerNote = sampleOffer
      ? `\nمثال عرض حالي (بخصم 10%): عرض 2 قطعة رونزا 120 منديل (6 عروض/كرتونة) بسعر ${round2(sampleOffer.cartonPostVat * 0.9)} ج.م للكرتونة شاملة الضريبة.`
      : '';
    return (
      `${greeting} شكراً لتواصلك معنا على ElSupplier 🌸\n` +
      `الأسعار المعروضة على صفحتنا محدثة بالكرتونة شاملة الضريبة (14%) وموضح معها عدد القطع بكل كرتونة.${offerNote}\n` +
      `ابعت لنا الأصناف والكمية المطلوبة (أو رقم الواتساب) وهيتم التأكيد والشحن فوراً.`
    );
  }

  return (
    `${greeting} أهلاً بك في الزمردة للتجارة والتوريد 🌸\n` +
    `تحت أمرك في أي استفسار عن المناديل المبللة (رونزا / يونو)، المناديل الورقية (ديلفا)، المعطرات، أو المياه المعدنية.\n` +
    `ما الأصناف والكميات المطلوبة لحضرتك؟`
  );
}

/**
 * استدعاءات REST API لبوابة ElSupplier
 */
async function apiRequest(endpoint, { method = 'GET', body = null, token = process.env.ELSUPPLIER_TOKEN, fetcher = fetch, apiBase = DEFAULT_API_BASE } = {}) {
  if (!token) throw new Error('ELSUPPLIER_TOKEN is not configured');
  const authValue = token.startsWith('Bearer ') ? token : `Bearer ${token}`;
  const headers = {
    Authorization: authValue,
    Accept: 'application/json',
  };
  let payload = undefined;
  if (body && !(typeof FormData !== 'undefined' && body instanceof FormData)) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  } else if (body) {
    payload = body;
  }

  const res = await fetcher(`${apiBase}${endpoint}`, {
    method,
    headers,
    body: payload,
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`ElSupplier API ${endpoint} failed (${res.status}): ${errText.slice(0, 200)}`);
  }
  return await res.json();
}

async function loginWithCredentials(email = process.env.ELSUPPLIER_EMAIL, password = process.env.ELSUPPLIER_PASSWORD, { fetcher = fetch, apiBase = DEFAULT_API_BASE } = {}) {
  if (!email || !password) {
    throw new Error('ELSUPPLIER_EMAIL and ELSUPPLIER_PASSWORD are required for login');
  }
  const fd = new FormData();
  fd.append('email', email);
  fd.append('password', password);

  const res = await fetcher(`${apiBase}/login`, {
    method: 'POST',
    headers: { Accept: 'application/json' },
    body: fd,
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`ElSupplier login failed (${res.status}): ${errText.slice(0, 200)}`);
  }
  const data = await res.json();
  if (data?.code !== 200 || !data?.message) {
    const validationMsg = Array.isArray(data?.validation) && data.validation.length ? data.validation.join(', ') : (data?.message || 'Unknown login error');
    throw new Error(`ElSupplier login rejected: ${validationMsg}`);
  }
  const token = String(data.message).startsWith('Bearer ') ? data.message : `Bearer ${data.message}`;
  const supplier = data?.data?.supplier || null;
  return { token, supplier };
}

async function fetchAllProducts(opts = {}) {
  const all = [];
  for (let page = 1; page <= 15; page++) {
    const res = await apiRequest(`/products/priceList?page=${page}`, { ...opts, method: 'GET' });
    const list = res?.data?.List || res?.data?.list || [];
    if (!Array.isArray(list) || list.length === 0) break;
    all.push(...list);
    if (list.length < 10) break;
  }
  return all;
}

async function fetchProductDetails(productId, opts = {}) {
  return apiRequest(`/products/show?productId=${encodeURIComponent(productId)}`, { ...opts, method: 'GET' });
}

async function addPromotion(productId, offerPrice, minQty = 1, opts = {}) {
  const currentPrice = opts.currentPrice ?? offerPrice;
  return apiRequest('/products/add/promotion', {
    ...opts,
    method: 'POST',
    body: {
      productId: Number(productId),
      price: Number(offerPrice),
      current_price: Number(currentPrice),
      minimum_quantity: Number(minQty),
    },
  });
}

async function removePromotion(promotionId, opts = {}) {
  const fd = new FormData();
  fd.append('promotionId', String(Number(promotionId)));
  return apiRequest('/products/delete/promotion', {
    ...opts,
    method: 'POST',
    body: fd,
  });
}

async function fetchUserChats(supplierUserId = process.env.ELSUPPLIER_SUPPLIER_ID || 23015, opts = {}) {
  const fd = new FormData();
  fd.append('userId', String(supplierUserId));
  return apiRequest('/reports/user-chats', { ...opts, method: 'POST', body: fd });
}

async function fetchUserChatMessages(customerUserId, opts = {}) {
  const fd = new FormData();
  fd.append('userId', String(customerUserId));
  return apiRequest('/reports/user-chat', { ...opts, method: 'POST', body: fd });
}

async function sendChatMessage(customerUserId, message, opts = {}) {
  return apiRequest('/reports/sendMessage', {
    ...opts,
    method: 'POST',
    body: { userId: Number(customerUserId), message },
  });
}

module.exports = {
  DEFAULT_API_BASE,
  BIWEEKLY_MS,
  OFFER_BATCH_SIZE,
  ELSUPPLIER_HYPERMARKET_MAP,
  MISSING_HYPERMARKET_IMAGE_MAP,
  configured,
  round2,
  loadHypermarketPriceList,
  buildMissingCatalogProducts,
  computePricePlan,
  isOfferRotationDue,
  selectBiweeklyOfferBatch,
  draftCustomerReply,
  apiRequest,
  loginWithCredentials,
  fetchAllProducts,
  fetchProductDetails,
  addPromotion,
  removePromotion,
  fetchUserChats,
  fetchUserChatMessages,
  sendChatMessage,
};
