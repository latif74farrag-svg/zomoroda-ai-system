/**
 * lib/integrations/elsupplier.js
 * وكيل إدارة صفحة المورد على بوابة ElSupplier (AlZumurda-Green - 23015)
 * ------------------------------------------------------------------------
 * 1. قراءة قائمة أسعار الهيبرات المعتمدة (سعر الكرتونة بعد ضريبة 14% + عدد القطع)
 * 2. حساب خطط تحديث الأسعار (+10% لديلفا والمياه المعدنية، وأسعار الهيبرات لرونزا ويونو)
 * 3. حساب العروض الخاصة (خصم 10% من السعر الجديد)
 * 4. صياغة الردود التجارية على رسائل العملاء وطلبات الأسعار (Human-in-the-loop)
 */

const fs = require('fs');
const path = require('path');
const XLSX = require('xlsx');

const DEFAULT_API_BASE = 'https://portal.elsupplier.com/backend/public/api/supplier';
const DEFAULT_EXCEL_PATH = path.join(__dirname, '..', '..', 'أسعار_الهيبرات_11-2026.xlsx');

function round2(value) {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}

function configured(env = process.env) {
  return Boolean(env && env.ELSUPPLIER_TOKEN);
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
};

/**
 * حساب خطة التسعير والعروض لمنتجات ElSupplier
 * - رونزا ويونو: سعر الكرتونة بعد ضريبة 14% من شيت الهيبرات
 * - ديلفا والمياه المعدنية: +10% فوق السعر الحالي على البوابة
 * - العروض الخاصة: خصم 10% من السعر الجديد
 */
function computePricePlan(portalProducts, hypermarketItems, options = {}) {
  const offerDiscountRate = options.offerDiscountRate ?? 0.10;
  const delvaWaterMarkupRate = options.delvaWaterMarkupRate ?? 0.10;

  const byBarcode = new Map(hypermarketItems.map((i) => [i.barcode, i]));
  const updates = [];

  for (const product of portalProducts) {
    const id = Number(product.id);
    const name = String(product.name || '');
    const currentPrice = Number(product.price ?? product.basePrice ?? 0);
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

    const isDelva = /ديلفا/.test(name);
    const isWater = /مياه\s*معدني|بيرتي|الصفا/.test(name);
    if (isDelva || isWater) {
      const newPrice = round2(currentPrice * (1 + delvaWaterMarkupRate));
      updates.push({
        id,
        name,
        source: isWater ? 'mineral_water_plus_10pct' : 'delva_plus_10pct',
        currentPrice,
        newPrice,
        qtyPerCarton: null,
        isOffer: false,
        offerPrice: null,
      });
    }
  }

  return updates;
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
 * استدعاءات REST API لبوابة ElSupplier (تعتمد على ELSUPPLIER_TOKEN وبيئة التشغيل)
 */
async function apiRequest(endpoint, { method = 'GET', body = null, token = process.env.ELSUPPLIER_TOKEN, fetcher = fetch, apiBase = DEFAULT_API_BASE } = {}) {
  if (!token) throw new Error('ELSUPPLIER_TOKEN is not configured');
  const headers = {
    Authorization: `Bearer ${token}`,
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

async function fetchPriceList(opts = {}) {
  return apiRequest('/products/priceList', { ...opts, method: 'GET' });
}

async function fetchUserChats(opts = {}) {
  return apiRequest('/reports/user-chats', { ...opts, method: 'POST', body: opts.body || {} });
}

module.exports = {
  DEFAULT_API_BASE,
  ELSUPPLIER_HYPERMARKET_MAP,
  configured,
  round2,
  loadHypermarketPriceList,
  computePricePlan,
  draftCustomerReply,
  apiRequest,
  fetchPriceList,
  fetchUserChats,
};
