/**
 * lib/integrations/easyorders.js
 * تكامل ووكيل متجر Zomrda Store على منصة إيزي أوردر (EasyOrders)
 * ------------------------------------------------------------------------
 * - الاتصال الآمن بواجهة EasyOrders Public API (Api-Key header)
 * - قراءة المنتجات والأقسام والطلبات (orders) وتحويل الطلبات للشكل الموحد لقناة 'easy-orders'
 * - فحص جودة الكتالوج (الصور الموحدة/الوهمية، العروض والخصومات، ظهور أقسام البراند في الهيدر، مطابقة الأسعار)
 */

const DEFAULT_API_BASE = 'https://api.easy-orders.net/api/v1/external-apps';
const PLACEHOLDER_THUMB_ID = '1780410297671167757.jpg';
const DEMO_CATEGORY_SLUGS = new Set(['women', 'bags', 'sports-clothes', 'sneakers', 'watches']);
const CORE_BRAND_CATEGORY_IDS = new Set([
  '164a8308-12e2-45d2-b28f-8400181cee54', // رونزا
  'bafb3e6d-bdd1-469b-b006-7308e9d130bc', // يونو
]);

function configured(env = process.env) {
  return Boolean(env && String(env.EASYORDERS_API_KEY || '').trim());
}

async function apiRequest(endpoint, { method = 'GET', body = null, apiKey = process.env.EASYORDERS_API_KEY, baseUrl = DEFAULT_API_BASE, fetcher = fetch } = {}) {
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

  const res = await fetcher(url, init);
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`EasyOrders API (${res.status}): ${errText.slice(0, 200) || res.statusText}`);
  }
  return await res.json();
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
    if (/عرض/.test(String(p.name || '')) && !(Number(p.sale_price) > 0 && Number(p.sale_price) < Number(p.price))) {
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

module.exports = {
  DEFAULT_API_BASE,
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
};
