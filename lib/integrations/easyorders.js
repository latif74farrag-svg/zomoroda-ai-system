/**
 * lib/integrations/easyorders.js
 * تكامل ووكيل متجر Zomrda Store على منصة إيزي أوردر (EasyOrders)
 * ------------------------------------------------------------------------
 * - الاتصال الآمن بواجهة EasyOrders Public API (Api-Key header)
 * - قراءة المنتجات والأقسام والطلبات (orders) وتحويل الطلبات للشكل الموحد لقناة 'easy-orders'
 * - فحص جودة الكتالوج (الصور الموحدة/الوهمية، العروض والخصومات، ظهور أقسام البراند في الهيدر، مطابقة الأسعار)
 */

const path = require('path');
const fs = require('fs');
const elsupplier = require('./elsupplier');

const DEFAULT_API_BASE = 'https://api.easy-orders.net/api/v1/external-apps';
const RAW_ASSETS_BASE = 'https://raw.githubusercontent.com/latif74farrag-svg/zomoroda-ai-system/main/assets/store-products';
const PLACEHOLDER_THUMB_ID = '1780410297671167757.jpg';
const DEMO_CATEGORY_SLUGS = new Set(['women', 'bags', 'sports-clothes', 'sneakers', 'watches']);
const RONZA_CATEGORY_ID = '164a8308-12e2-45d2-b28f-8400181cee54';
const YONO_CATEGORY_ID = 'bafb3e6d-bdd1-469b-b006-7308e9d130bc';
const CORE_BRAND_CATEGORY_IDS = new Set([RONZA_CATEGORY_ID, YONO_CATEGORY_ID]);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const round2 = (v) => Math.round((Number(v) + Number.EPSILON) * 100) / 100;

function configured(env = process.env) {
  return Boolean(env && String(env.EASYORDERS_API_KEY || '').trim());
}

async function apiRequest(endpoint, { method = 'GET', body = null, apiKey = process.env.EASYORDERS_API_KEY, baseUrl = DEFAULT_API_BASE, fetcher = fetch, retries = 5 } = {}) {
  const key = String(apiKey || '').trim();
  if (!key) {
    throw new Error('EASYORDERS_API_KEY غير مضبوط في متغيرات البيئة');
  }

  const url = `${baseUrl.replace(/\/$/, '')}${endpoint.startsWith('/') ? endpoint : `/${endpoint}`}`;
  const headers = {
    'Api-Key': key,
    Accept: 'application/json',
  };
  const init = {
    method,
    headers,
    signal: AbortSignal.timeout(20000),
  };
  if (body !== null && body !== undefined) {
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }

  for (let attempt = 0; attempt <= retries; attempt++) {
    const res = await fetcher(url, init);
    if (res.status === 429 && attempt < retries) {
      const retryAfterSec = Number(res.headers?.get?.('retry-after') || 0);
      const waitMs = Math.max(retryAfterSec * 1000, 15000 * (attempt + 1));
      await sleep(waitMs);
      continue;
    }
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`EasyOrders API (${res.status}): ${errText.slice(0, 200) || res.statusText}`);
    }
    return await res.json();
  }
}

function unwrapListResponse(payload) {
  if (Array.isArray(payload)) return payload;
  if (Array.isArray(payload?.data)) return payload.data;
  if (Array.isArray(payload?.products)) return payload.products;
  if (Array.isArray(payload?.orders)) return payload.orders;
  if (Array.isArray(payload?.categories)) return payload.categories;
  return [];
}

async function fetchProducts(options = {}) {
  const page = options.page || 1;
  const limit = options.limit || 100;
  const data = await apiRequest(`/products?page=${page}&limit=${limit}`, options);
  return unwrapListResponse(data);
}

async function fetchCategories(options = {}) {
  const data = await apiRequest('/categories?limit=100', options);
  return unwrapListResponse(data);
}

async function fetchOrders(options = {}) {
  const page = options.page || 1;
  const limit = options.limit || 50;
  try {
    const data = await apiRequest(`/orders?page=${page}&limit=${limit}`, options);
    return unwrapListResponse(data);
  } catch (err) {
    // EasyOrders External Apps API exposes GET /orders/:id and webhooks, not always GET /orders list
    if (/404|Not Found/i.test(err.message)) {
      return [];
    }
    throw err;
  }
}

async function fetchOrderById(orderId, options = {}) {
  if (!orderId) throw new Error('orderId مطلوب');
  return await apiRequest(`/orders/${encodeURIComponent(orderId)}`, options);
}

async function updateOrderStatus(orderId, status, options = {}) {
  if (!orderId || !status) throw new Error('orderId و status مطلوبان');
  return await apiRequest(`/orders/${encodeURIComponent(orderId)}/status`, {
    ...options,
    method: 'PATCH',
    body: { status },
  });
}

async function updateProduct(productId, payload, options = {}) {
  if (!productId) throw new Error('productId مطلوب لتحديث المنتج');
  return await apiRequest(`/products/${encodeURIComponent(productId)}`, {
    ...options,
    method: 'PATCH',
    body: payload,
  });
}

async function createProduct(payload, options = {}) {
  return await apiRequest('/products', {
    ...options,
    method: 'POST',
    body: payload,
  });
}

/**
 * تحويل طلب EasyOrders إلى التنسيق الموحد لـ channel-adapter.js ('easy-orders')
 */
function normalizeOrder(rawOrder = {}) {
  const paymentRaw = String(rawOrder.payment_method || 'cod').toLowerCase();
  const isCod = /cod|cash/.test(paymentRaw);
  const address = [rawOrder.government, rawOrder.address].filter(Boolean).join(' - ').trim();
  const items = Array.isArray(rawOrder.cart_items) ? rawOrder.cart_items : [];

  return {
    external_id: String(rawOrder.id || rawOrder.order_id || ''),
    customer_name: String(rawOrder.full_name || rawOrder.customer_name || '').trim(),
    customer_phone: String(rawOrder.phone || rawOrder.customer_phone || '').trim(),
    customer_address: address,
    payment: isCod ? 'cod' : 'prepaid',
    placed_at: rawOrder.created_at || rawOrder.updated_at || new Date().toISOString(),
    lines: items.map((item) => ({
      sku: String(
        item.product?.sku ||
        item.variant?.taager_code ||
        item.sku ||
        item.product_id ||
        item.id ||
        ''
      ).trim(),
      qty: Number(item.quantity || 1),
      unit_price: Number(item.price ?? item.product?.price ?? 0),
    })),
  };
}

/**
 * فحص جودة الكتالوج الحالي على المتجر (الصور المكررة، العروض، ظهور الأقسام، الأسعار)
 */
function auditCatalogHealth(products = [], categories = []) {
  const placeholderThumbProducts = [];
  const missingSalePriceOffers = [];
  const untrackedStockProducts = [];

  for (const p of products) {
    const thumb = String(p.thumb || '');
    if (!thumb || thumb.includes(PLACEHOLDER_THUMB_ID)) {
      placeholderThumbProducts.push({ id: p.id, name: p.name, sku: p.sku });
    }
    if (/عرض/.test(String(p.name || '')) && 'sale_price' in p && !(Number(p.sale_price) > 0 && Number(p.sale_price) < Number(p.price))) {
      missingSalePriceOffers.push({ id: p.id, name: p.name, sku: p.sku, price: p.price });
    }
    if (p.track_stock === false) {
      untrackedStockProducts.push(p.id);
    }
  }

  const hiddenCoreCategories = categories
    .filter((c) => CORE_BRAND_CATEGORY_IDS.has(c.id) && c.show_in_header === false)
    .map((c) => ({ id: c.id, name: c.name, slug: c.slug }));

  const demoHeaderCategories = categories
    .filter((c) => DEMO_CATEGORY_SLUGS.has(String(c.slug || '').toLowerCase()) && c.show_in_header === true)
    .map((c) => ({ id: c.id, name: c.name, slug: c.slug }));

  return {
    totalProducts: products.length,
    totalCategories: categories.length,
    placeholderThumbCount: placeholderThumbProducts.length,
    missingSalePriceOfferCount: missingSalePriceOffers.length,
    untrackedStockCount: untrackedStockProducts.length,
    hiddenCoreCategories,
    demoHeaderCategories,
    sampleMissingOffers: missingSalePriceOffers.slice(0, 5),
  };
}

// مطابقة باركودات EasyOrders القديمة بأصناف شيت الهيبرات الحالي
const LEGACY_SKU_ALIAS = {
  '6224009893430': '6223014540896', // يونو جيب 10
  '6225000300859': '6223014540971', // يونو أطفال 72
  '6224009893621': '6223014540933', // يونو أطفال 120
  '6225000249929': '6223014540995', // رونزا ولد-بنت 72
  '6224009893614': '6223014540957', // يونو أخضر 120
  '6225000349981': '6225000249998', // يونو ورد أسود 120
  '6225000300897': '6223014540520', // رونزا مزيل مكياج ألوفيرا 25
  '6225000300804': '6223014540537', // رونزا مزيل مكياج ماء ورد 25
};

function resolveImageFileForProduct(name = '', sku = '') {
  const n = String(name || '');
  const s = String(sku || '');

  if (s === '6223014540162' || (/عرض/.test(n) && /120/.test(n) && /72/.test(n))) return 'nov-off-noi-120-72.jpg';
  if (s === '6223014540124' || (/عرض/.test(n) && /مزيل مكياج/.test(n))) return 'nov-off-remover-25-x3.jpg';
  if (s === '6223014540131' || (/عرض/.test(n) && /معطر جو/.test(n))) return 'nov-off-air-2.jpg';
  if (s === '6223014540193' || (/عرض/.test(n) && /رول مطبخ/.test(n))) return 'ronza-kitchen-roll-20.jpg';
  if (s === '6223014540148' || (/عرض/.test(n) && /فوط/.test(n))) return 'ronza-kitchen-towels-3.jpg';
  if (s === '6223014540179' || /بدون وبر/.test(n)) return 'lint-free-cleaning-roll.jpg';
  if (s === '6223014540858' || /أطباق|اطباق/.test(n)) return 'nov-home-dish-650.jpg';
  if (s === '6223014540827' || /أحذية|احذية/.test(n)) return 'nov-pocket-shoe.jpg';
  if (s === '6223014540926' || s === '6223014540810' || /نعناع/.test(n)) return 'nov-tools-yellow-20.jpg';
  if (s === '6223014540711' || /54/.test(n)) return 'ronza-newborn-54.jpg';

  if (/أرضيات|ارضيات/.test(n)) {
    return /250/.test(n) ? 'nov-home-floor-250.jpg' : 'nov-home-floor-1000.jpg';
  }
  if (/معطر جو/.test(n)) return 'nov-home-air-460.jpg';
  if (/فوط مطبخ|فوطه مطبخ/.test(n)) return 'ronza-kitchen-towels-3.jpg';
  if (/رول مطبخ/.test(n)) return 'ronza-kitchen-roll-20.jpg';
  if (/مزيل مكياج/.test(n)) return /ماء الورد/.test(n) ? 'nov-care-rose-25.jpg' : 'nov-care-aloe-25.jpg';
  if (/جيب/.test(n) && /15/.test(n)) return 'ronza-pocket-15.jpg';
  if (/حمايه|حماية/.test(n)) return /20/.test(n) ? 'ronza-protection-20.jpg' : 'ronza-protection-40.jpg';

  if (/يونو/.test(n) || /عائلة ورد اسود عدد 72/.test(n)) {
    if (/40/.test(n)) return 'yono-lemon-40.jpg';
    if (/10/.test(n)) return 'yono-lemon-40.jpg';
    if (/72/.test(n)) return 'nov-baby-noi-72.jpg';
    return 'nov-baby-noi-120.jpg';
  }

  if (/72/.test(n)) return /لافندر/.test(n) ? 'ronza-72-lavender.jpg' : 'ronza-72-blue.jpg';
  if (/120/.test(n)) {
    if (/بنت/.test(n)) return 'ronza-120-girl.jpg';
    if (/لافندر/.test(n)) return 'ronza-120-lavender.jpg';
    return 'ronza-120-boy.jpg';
  }

  return 'ronza-120-boy.jpg';
}

function resolveProductImageUrl(name, sku, rawAssetsBase = RAW_ASSETS_BASE) {
  const file = resolveImageFileForProduct(name, sku);
  const abs = path.join(__dirname, '..', '..', 'assets', 'store-products', file);
  const safeFile = fs.existsSync(abs) ? file : 'ronza-120-boy.jpg';
  return `${rawAssetsBase.replace(/\/$/, '')}/${safeFile}`;
}

function toSlug(name, sku) {
  const cleanSku = String(sku || Date.now()).replace(/[^a-zA-Z0-9-]/g, '');
  return `zomoroda-${cleanSku || Date.now()}`.toLowerCase();
}

function computeHypermarketRetailPrices(sheetItem) {
  // استخدام سعر المستهلك المعتمد من شيت الهيبرات + خصم 10% على العروض الخاصة
  const basePrice = round2(sheetItem.consumerPrice || sheetItem.unitPostVat);
  const isOffer = /عرض/.test(String(sheetItem.name || ''));
  return {
    price: basePrice,
    salePrice: isOffer ? round2(basePrice * 0.90) : null,
    isOffer,
  };
}

function matchHypermarketItemForProduct(product, hypermarketItems) {
  const byBarcode = new Map(hypermarketItems.map((i) => [String(i.barcode).trim(), i]));
  const byName = new Map(hypermarketItems.map((i) => [String(i.name).trim(), i]));
  const sku = String(product.sku || '').trim();
  const aliased = LEGACY_SKU_ALIAS[sku] || sku;
  if (byBarcode.has(sku)) return byBarcode.get(sku);
  if (byBarcode.has(aliased)) return byBarcode.get(aliased);

  const name = String(product.name || '').trim();
  if (byName.has(name)) return byName.get(name);

  // مطابقة الأسماء البديلة في المتجر مع كتالوج الهيبرات
  if (/رونزا/.test(name) && /54/.test(name)) return byBarcode.get('6223014540711') || null;
  if (/رونزا/.test(name) && /ولد/.test(name) && /بنت/.test(name) && /72/.test(name)) return byBarcode.get('6223014540995') || null;
  if (/رونزا/.test(name) && /120/.test(name) && /لافندر/.test(name)) return byBarcode.get('6224009893515') || null;
  if (/يونو/.test(name) && /120/.test(name) && /اطفال|أطفال/.test(name)) return byBarcode.get('6223014540933') || null;
  if (/يونو/.test(name) && /72/.test(name) && /اطفال|أطفال/.test(name)) return byBarcode.get('6223014540971') || null;
  if (/يونو/.test(name) && /10/.test(name) && /جيب/.test(name)) return byBarcode.get('6223014540896') || null;
  if (/مزيل مكياج/.test(name) && /الوفيرا/.test(name)) return byBarcode.get('6223014540520') || null;
  if (/مزيل مكياج/.test(name) && /ماء الورد/.test(name)) return byBarcode.get('6223014540537') || null;
  if (/يونو/.test(name) && /اخضر/.test(name) && /120/.test(name)) return byBarcode.get('6223014540957') || null;
  if (/يونو/.test(name) && /ورد اسود/.test(name) && /120/.test(name)) return byBarcode.get('6225000249998') || null;

  return null;
}

/**
 * مزامنة الأسعار والصور والعروض من كتالوج الهيبرات (أسعار_الهيبرات_11-2026.xlsx) إلى EasyOrders
 */
async function syncHypermarketCatalogToEasyOrders({
  dryRun = false,
  createMissing = true,
  apiKey = process.env.EASYORDERS_API_KEY,
  fetcher = fetch,
  pacingMs = 2200,
} = {}) {
  const hypermarketItems = elsupplier.loadHypermarketPriceList();
  const listProducts = await fetchProducts({ limit: 100, apiKey, fetcher });

  const updates = [];
  const skippedSynced = [];
  const coveredBarcodes = new Set();

  for (const listProd of listProducts) {
    const preMatched = matchHypermarketItemForProduct(listProd, hypermarketItems);
    const expectedImage = resolveProductImageUrl(listProd.name, preMatched?.barcode || '');
    const expectedPrice = preMatched ? computeHypermarketRetailPrices(preMatched).price : round2(listProd.price);
    const alreadySynced =
      String(listProd.thumb || '').startsWith(RAW_ASSETS_BASE) &&
      Math.abs(Number(listProd.price) - expectedPrice) < 0.02 &&
      (!preMatched || !/عرض/.test(listProd.name) || Number(listProd.sale_price) > 0);

    if (preMatched) {
      coveredBarcodes.add(preMatched.barcode);
    }

    if (alreadySynced) {
      skippedSynced.push(listProd.id);
      continue;
    }

    let detail = listProd;
    if (!dryRun) {
      detail = await apiRequest(`/products/${encodeURIComponent(listProd.id)}`, { apiKey, fetcher });
      if (pacingMs > 0) await sleep(pacingMs);
    }

    const sku = String(detail.sku || '').trim();
    const sheetItem = matchHypermarketItemForProduct(detail, hypermarketItems) || preMatched;
    const pricing = sheetItem
      ? computeHypermarketRetailPrices(sheetItem)
      : { price: round2(detail.price), salePrice: detail.sale_price || null, isOffer: false };
    const imageUrl = resolveProductImageUrl(detail.name, sku || sheetItem?.barcode || '');

    if (sheetItem) coveredBarcodes.add(sheetItem.barcode);
    if (LEGACY_SKU_ALIAS[sku]) coveredBarcodes.add(LEGACY_SKU_ALIAS[sku]);
    if (sku) coveredBarcodes.add(sku);

    const payload = {
      name: detail.name,
      slug: detail.slug || toSlug(detail.name, sku || detail.id),
      sku: sku || (sheetItem ? sheetItem.barcode : undefined),
      price: pricing.price,
      thumb: imageUrl,
      images: [imageUrl],
      categories: Array.isArray(detail.categories) ? detail.categories : [],
    };
    if (pricing.salePrice !== null && pricing.salePrice < pricing.price) {
      payload.sale_price = pricing.salePrice;
    }

    updates.push({ id: detail.id, sku: payload.sku || '', name: detail.name, payload, matchedSheet: Boolean(sheetItem) });
  }

  // المنتجات الحقيقية المفقودة من شيت الهيبرات (استبعاد التكرارات لمسارات متعددة الألوان)
  const SKIP_VARIANT_BARCODES = new Set([
    '6223014540995', '6223014541008', // ممثلة في 6225000249929 رونزا ولد-بنت 72
    '6223014540933', '6223014540940', // ممثلة في 6224009893621 يونو أطفال 120
    '6223014540971', '6223014540988', '6223014540964', // ممثلة في 6225000300859 يونو أطفال 72
    '6223014540896', // ممثلة في 6224009893430 يونو جيب 10
  ]);

  const toCreate = [];
  if (createMissing) {
    for (const h of hypermarketItems) {
      if (coveredBarcodes.has(h.barcode) || SKIP_VARIANT_BARCODES.has(h.barcode)) continue;
      const pricing = computeHypermarketRetailPrices(h);
      const imageUrl = resolveProductImageUrl(h.name, h.barcode);
      const catId = /يونو/.test(h.name) ? YONO_CATEGORY_ID : RONZA_CATEGORY_ID;
      const payload = {
        name: h.name,
        slug: toSlug(h.name, h.barcode),
        sku: h.barcode,
        price: pricing.price,
        thumb: imageUrl,
        images: [imageUrl],
        description: `${h.name} — عدد القطع بالكرتونة: ${h.qtyPerCarton} | العلامة التجارية: ${h.brand || 'Zomoroda Cosmetics'}`,
        categories: [{ id: catId }],
        hidden: false,
        track_stock: false,
      };
      if (pricing.salePrice !== null && pricing.salePrice < pricing.price) {
        payload.sale_price = pricing.salePrice;
      }
      toCreate.push({ barcode: h.barcode, name: h.name, payload });
    }
  }

  if (dryRun) {
    return {
      dryRun: true,
      alreadySyncedCount: skippedSynced.length,
      toUpdateCount: updates.length,
      toCreateCount: toCreate.length,
      sampleUpdate: updates[0],
      sampleCreate: toCreate[0],
    };
  }

  let updatedCount = 0;
  let createdCount = 0;
  const errors = [];

  for (const u of updates) {
    try {
      await updateProduct(u.id, u.payload, { apiKey, fetcher });
      updatedCount++;
      console.log(`✅ [EO Update ${updatedCount}/${updates.length}] ${u.name} -> ${u.payload.price} ج.م${u.payload.sale_price ? ` (عرض ${u.payload.sale_price})` : ''}`);
    } catch (err) {
      errors.push({ action: 'update', id: u.id, name: u.name, error: err.message });
    }
    if (pacingMs > 0) await sleep(pacingMs);
  }

  for (const c of toCreate) {
    try {
      await createProduct(c.payload, { apiKey, fetcher });
      createdCount++;
      console.log(`🆕 [EO Create ${createdCount}/${toCreate.length}] ${c.name} -> ${c.payload.price} ج.م${c.payload.sale_price ? ` (عرض ${c.payload.sale_price})` : ''}`);
    } catch (err) {
      errors.push({ action: 'create', barcode: c.barcode, name: c.name, error: err.message });
    }
    if (pacingMs > 0) await sleep(pacingMs);
  }

  return {
    dryRun: false,
    alreadySyncedCount: skippedSynced.length,
    updatedCount,
    createdCount,
    totalSynced: updatedCount + createdCount,
    errors,
  };
}

module.exports = {
  DEFAULT_API_BASE,
  RAW_ASSETS_BASE,
  PLACEHOLDER_THUMB_ID,
  CORE_BRAND_CATEGORY_IDS,
  configured,
  apiRequest,
  fetchProducts,
  fetchCategories,
  fetchOrders,
  fetchOrderById,
  updateOrderStatus,
  updateProduct,
  createProduct,
  normalizeOrder,
  auditCatalogHealth,
  resolveImageFileForProduct,
  resolveProductImageUrl,
  computeHypermarketRetailPrices,
  matchHypermarketItemForProduct,
  syncHypermarketCatalogToEasyOrders,
};
