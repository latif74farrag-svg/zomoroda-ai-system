// Easy Orders integration (app.easy-orders.net merchant dashboard).
// Free path now: staff export orders as CSV/JSON from the dashboard and import them here;
// rows then flow through Order Aggregator (#13) + Guardian (#20) like every other channel.
// Live path (optional, off by default): when EASY_ORDERS_API_URL + EASY_ORDERS_API_TOKEN are set,
// fetchOrders polls the merchant public API (same pattern as shopify.js). It never invents
// prices, contacts or order ids — unrecognized rows are rejected by channel-adapter validation.
const { fail } = require('../commerce');
const { splitCsv } = require('./file-channel');

function configured(env = process.env) {
    return Boolean(env.EASY_ORDERS_API_URL && env.EASY_ORDERS_API_TOKEN);
}
const pick = (obj, keys) => {
    for (const key of keys) {
        const value = obj?.[key];
        if (value !== undefined && value !== null && String(value).trim() !== '') return value;
    }
    return undefined;
};
const normHeader = value => String(value || '').trim().replace(/\s+/g, ' ').toLowerCase();
// Header aliases typical of Easy Orders dashboard exports (Arabic labels vary) plus canonical names.
const ALIASES = {
    external_id: ['external_id', 'order_id', 'order_number', 'id', 'رقم الطلب', 'كود الطلب'],
    customer_name: ['customer_name', 'name', 'customer', 'اسم العميل', 'اسم المشتري', 'الاسم', 'العميل'],
    customer_phone: ['customer_phone', 'phone', 'mobile', 'رقم الهاتف', 'الهاتف', 'رقم الموبايل', 'الموبايل', 'جوال'],
    customer_address: ['customer_address', 'address', 'shipping_address', 'العنوان', 'عنوان التوصيل'],
    payment: ['payment', 'payment_method', 'طريقة الدفع', 'الدفع', 'نوع الدفع'],
    placed_at: ['placed_at', 'created_at', 'date', 'التاريخ', 'تاريخ الطلب'],
    sku: ['sku', 'product_sku', 'item_sku', 'code', 'product_id', 'product', 'كود المنتج', 'المنتج', 'كود'],
    qty: ['qty', 'quantity', 'الكمية', 'العدد', 'كمية'],
    unit_price: ['unit_price', 'price', 'unitPrice', 'السعر', 'سعر الوحدة', 'سعر']
};
function headerMap(headers) {
    const map = new Map();
    const normalized = headers.map(normHeader);
    for (const [field, aliases] of Object.entries(ALIASES)) {
        const wanted = aliases.map(normHeader);
        const index = normalized.findIndex(header => wanted.includes(header));
        if (index >= 0) map.set(field, index);
    }
    return map;
}
function paymentOf(value) {
    const text = String(value ?? '').trim().toLowerCase();
    return text === 'cod' || /cod|cash|عند الاستلام|الدفع عند الاستلام|كاش/.test(text) ? 'cod' : 'prepaid';
}
function normalizeLine(item) {
    const qty = pick(item, ALIASES.qty);
    return { sku: String(pick(item, ALIASES.sku) ?? ''), qty: qty !== undefined ? Number(qty) : NaN, unit_price: pick(item, ALIASES.unit_price) };
}
function normalizeOrder(raw) {
    const customer = raw?.customer || raw?.shipping_address || raw?.shippingAddress || {};
    const lines = raw?.lines || raw?.items || raw?.products || raw?.line_items || raw?.order_items || [];
    const placedAt = pick(raw, ALIASES.placed_at);
    return {
        external_id: String(pick(raw, ALIASES.external_id) ?? ''),
        customer_name: String(pick(raw, ALIASES.customer_name) ?? pick(customer, ['name', 'customer_name', 'full_name']) ?? ''),
        customer_phone: String(pick(raw, ALIASES.customer_phone) ?? pick(customer, ['phone', 'mobile', 'customer_phone']) ?? ''),
        customer_address: String(pick(raw, ALIASES.customer_address) ?? pick(customer, ['address', 'address1', 'city']) ?? ''),
        payment: paymentOf(pick(raw, ALIASES.payment) ?? pick(customer, ALIASES.payment)),
        ...(placedAt !== undefined ? { placed_at: placedAt } : {}),
        lines: Array.isArray(lines) ? lines.map(normalizeLine) : []
    };
}
function normalizeOrders(rows) {
    if (!Array.isArray(rows)) fail(400, 'يجب أن يحتوي الملف على قائمة طلبات.');
    return rows.map(normalizeOrder);
}
// One CSV row per order line; headers may be canonical names or Easy Orders Arabic labels.
function parseCsvEasy(text) {
    const rows = splitCsv(String(text || '').replace(/^﻿/, ''));
    if (rows.length < 2) fail(400, 'ملف CSV فارغ.');
    const map = headerMap(rows[0]);
    const required = ['external_id', 'customer_name', 'customer_phone', 'customer_address', 'sku', 'qty', 'unit_price'];
    const missing = required.filter(field => !map.has(field));
    if (missing.length) fail(400, `CSV مفقود أعمدة مطلوبة لـ Easy Orders: ${missing.join(', ')}`);
    const orders = new Map();
    for (const cells of rows.slice(1)) {
        const get = field => (cells[map.get(field)] ?? '').trim();
        const id = get('external_id');
        if (!id) continue;
        if (!orders.has(id)) orders.set(id, { external_id: id, customer_name: get('customer_name'), customer_phone: get('customer_phone'), customer_address: get('customer_address'), payment: paymentOf(get('payment')), placed_at: map.has('placed_at') ? get('placed_at') || undefined : undefined, lines: [] });
        orders.get(id).lines.push({ sku: get('sku'), qty: Number(get('qty')), unit_price: get('unit_price') });
    }
    return [...orders.values()];
}
function parseJsonEasy(text) {
    let data;
    try { data = JSON.parse(text); } catch (_) { fail(400, 'ملف JSON غير صالح.'); }
    const list = Array.isArray(data) ? data : (data?.orders || data?.data?.orders || data?.data);
    if (!Array.isArray(list)) fail(400, 'يجب أن يحتوي الملف على قائمة طلبات.');
    return normalizeOrders(list);
}
function parseExport(text, format) {
    return String(format || '').toLowerCase() === 'json' ? parseJsonEasy(text) : parseCsvEasy(text);
}
// Optional live polling, mirroring shopify.js. `fetcher` is injected so tests never touch the network.
async function fetchOrders(env, sinceMs, fetcher = fetch) {
    if (!configured(env)) fail(503, 'Easy Orders is not configured');
    let base;
    try { base = new URL(env.EASY_ORDERS_API_URL); } catch (_) { fail(503, 'Invalid Easy Orders API URL'); }
    if (base.protocol !== 'https:') fail(503, 'Easy Orders API URL must use HTTPS');
    const url = new URL(env.EASY_ORDERS_ORDERS_PATH || '/orders', base);
    url.searchParams.set('limit', '100');
    if (sinceMs) url.searchParams.set('since', new Date(sinceMs).toISOString());
    const response = await fetcher(url.toString(), { signal: AbortSignal.timeout(20000), headers: { Authorization: `Bearer ${env.EASY_ORDERS_API_TOKEN}`, Accept: 'application/json' } });
    if (!response.ok) fail(503, 'Easy Orders unavailable');
    const data = await response.json();
    const list = Array.isArray(data) ? data : (data?.orders || data?.data?.orders || data?.data || []);
    return normalizeOrders(Array.isArray(list) ? list : []);
}
module.exports = { configured, normalizeOrder, normalizeOrders, paymentOf, parseCsvEasy, parseCsv: parseCsvEasy, parseJsonEasy, parseExport, fetchOrders, splitCsv };
