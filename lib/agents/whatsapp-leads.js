/**
 * lib/agents/whatsapp-leads.js
 * وحدة إدارة المهتمين والاستبعاد وتصدير شيت الإكسل لوكيل الواتساب المخصص
 * ------------------------------------------------------------------------
 * - فرز الردود الإيجابية بدقة واستبعاد رسائل الرفض/الإيقاف فوراً
 * - تجنب الرسائل الآلية (auto-reply) من بوتات الشركات الأخرى عند تصنيف المهتمين
 * - تجميع العملاء المهتمين وتصديرهم تلقائياً في شيت إكسل نظيف بعد كل دورة كاملة
 */

const fs = require('fs');
const path = require('path');
const XLSX = require('xlsx');

const DEFAULT_INTERESTED_JSON = path.join(__dirname, '..', '..', 'interested_leads_whatsapp.json');
const DEFAULT_INTERESTED_XLSX = path.join(__dirname, '..', '..', 'عملاء_الواتساب_المهتمين.xlsx');

const OPT_OUT_PATTERNS = [
  /^(إيقاف|ايقاف|الغاء|إلغاء|توقف|مش عايز|مش عاوز|غير مهتم|حذف|stop|unsubscribe)$/i,
  /(^|\s)(إيقاف|ايقاف|الغاء الاشتراك|إلغاء الاشتراك|لا ترسل|ماترسلش|ما تبعتش|وقف الرسايل|مش مهتم|غير مهتم|unsubscribe|stop sending)(\s|$|[.!؟])/i,
];

const AUTO_RESPONDER_NOISE = /شكر[اًا] لتواصلك|اهلا بك في|أهلاً بحضرتك في|ساعات العمل|لا نستطيع التواصل عبر تطبيق واتساب|الخط الساخن|لتأكيد \*?حجزكم|automatically generated/i;

const EXACT_POSITIVE_RE = /^(كتالوج|كتالوجات|الكتالوج|اسعار|أسعار|الاسعار|الأسعار|قائمة الأسعار|عروض الجملة|عايز كتالوج|ابعتلي الكتالوج|ممكن الكتالوج|ممكن الأسعار|ابعت الأسعار|نعم|اه|اهه|أه|ايوه|اوك|تمام|موافق|موافقة|مهتم|مهتمة|اهتمام|يسعدني|يسعدنا|ممتاز|رائع|جيد|حلو|كويس|عظيم|مبسوط|ابعت|ابعتلي|بعتلنا|ارسل|ارسلي|ارسلوا|ابعتوا|عاوز|عايز|عايزة|عاوزة|اريد|أريد|محتاج|محتاجة|تفضل|اتفضل|اتفضلوا|تكرم|اشتري|اشترى|نشتري|بنشتري|طلب|طلبية|نطلب|عايزين نطلب|خبرني|خبرنا|وضحلي|وريني|اعرف|نعرف|yes|ok|okay|sure|interested|please|send|go|great|good|thanks|fine)$/i;

const POSITIVE_PHRASE_RE = /(ابعت(لي|لنا|وا)?\s*(ال)?(كتالوج|اسعار|أسعار|عرض|تفاصيل)|ممكن\s*(ال)?(كتالوج|اسعار|أسعار|عروض|تفاصيل)|قائمة\s*الأسعار|عرض\s*سعر|بكم\s*(ال)?(سعر|كرتون|كرتونة|طن|منديل)|عايز(ين|ة)?\s*(اعرف|اطلب|نطلب|اسعار|أسعار|كتالوج|عينات|عينة)|مهتم(ة|ين)?\s*(ب|ف|جدا)?|كم\s*السعر|تفاصيل\s*(ال)?(أسعار|اسعار|عروض|توريد))/i;

function isOptOutMessage(text) {
  const clean = String(text || '').trim();
  if (!clean) return false;
  return OPT_OUT_PATTERNS.some((re) => re.test(clean));
}

function isPositiveInterestMessage(text) {
  const clean = String(text || '').trim();
  if (!clean) return false;
  if (isOptOutMessage(clean)) return false;
  if (AUTO_RESPONDER_NOISE.test(clean)) return false;
  if (EXACT_POSITIVE_RE.test(clean)) return true;
  return clean.length <= 160 && POSITIVE_PHRASE_RE.test(clean);
}

function readJsonArray(filePath) {
  try {
    if (fs.existsSync(filePath)) {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      return Array.isArray(parsed) ? parsed : [];
    }
  } catch (_) {}
  return [];
}

function writeJsonArray(filePath, items) {
  fs.writeFileSync(filePath, JSON.stringify(items, null, 2), 'utf8');
}

function formatReadablePhone(chatId, explicitPhone = '') {
  const raw = String(explicitPhone || chatId || '').replace(/@(c\.us|lid|s\.whatsapp\.net)$/i, '').replace(/\D/g, '');
  if (!raw) return '';
  if (raw.startsWith('20') && raw.length === 12) return '0' + raw.slice(2);
  return raw;
}

/**
 * تسجيل أو تحديث عميل مهتم في ملف JSON الخاص بالمهتمين
 */
function recordInterestedLead(filePath = DEFAULT_INTERESTED_JSON, lead = {}, blacklist = []) {
  const chatId = String(lead.chatId || lead.from || '').trim();
  if (!chatId || blacklist.includes(chatId)) return null;

  const list = readJsonArray(filePath);
  const nowIso = new Date().toISOString();
  const idx = list.findIndex((item) => item.chatId === chatId);

  const entry = {
    chatId,
    phone: formatReadablePhone(chatId, lead.phone),
    name: String(lead.name || (idx >= 0 ? list[idx].name : '') || '').trim(),
    sector: String(lead.sector || (idx >= 0 ? list[idx].sector : '') || '').trim(),
    categoryLabel: String(lead.categoryLabel || (idx >= 0 ? list[idx].categoryLabel : '') || '').trim(),
    lastReply: String(lead.replyText || lead.lastReply || '').trim().slice(0, 500),
    replyType: String(lead.replyType || 'catalog'),
    lastSentDate: lead.lastSentDate || (idx >= 0 ? list[idx].lastSentDate : '') || '',
    firstInterestedAt: (idx >= 0 ? list[idx].firstInterestedAt : null) || nowIso,
    lastInterestedAt: nowIso,
    status: 'مهتم',
  };

  if (idx >= 0) {
    list[idx] = { ...list[idx], ...entry };
  } else {
    list.push(entry);
  }
  writeJsonArray(filePath, list);
  return entry;
}

/**
 * استبعاد عميل من قائمة المهتمين فور طلب الإيقاف
 */
function excludeOptedOutLead(filePath = DEFAULT_INTERESTED_JSON, chatId) {
  const list = readJsonArray(filePath);
  const filtered = list.filter((item) => item.chatId !== chatId);
  if (filtered.length !== list.length) {
    writeJsonArray(filePath, filtered);
  }
  return list.length - filtered.length;
}

/**
 * تجميع كل العملاء المهتمين المؤهلين (من سجل المهتمين + تحليل الرسائل الواردة التاريخية)
 * واستبعاد من طلب الإيقاف، ثم تصدير شيت إكسل منظم بعد كل دورة كاملة.
 */
function exportInterestedLeadsToExcel({
  contactedFile = path.join(__dirname, '..', '..', 'contacted_numbers.json'),
  inboundFile = path.join(__dirname, '..', '..', 'inbound_inquiries.json'),
  interestedFile = DEFAULT_INTERESTED_JSON,
  blacklistFile = path.join(__dirname, '..', '..', 'blacklist.json'),
  outputXlsxPath = DEFAULT_INTERESTED_XLSX,
} = {}) {
  const blacklist = new Set(readJsonArray(blacklistFile).map((x) => (typeof x === 'string' ? x : x?.chatId)).filter(Boolean));
  const contactedArr = readJsonArray(contactedFile);
  const contactedById = new Map();
  for (const item of contactedArr) {
    if (item && item.chatId) contactedById.set(item.chatId, item);
  }

  const merged = new Map();
  for (const existing of readJsonArray(interestedFile)) {
    if (existing?.chatId && !blacklist.has(existing.chatId)) {
      merged.set(existing.chatId, existing);
    }
  }

  // مسح الرسائل الواردة لاستخراج أي عميل أبدى اهتماماً ولم يُسجل بعد، واستبعاد من طلب الإيقاف
  const inbounds = readJsonArray(inboundFile);
  for (const msg of inbounds) {
    const from = String(msg?.from || '').trim();
    const text = String(msg?.text || '').trim();
    if (!from || !text) continue;
    if (isOptOutMessage(text)) {
      blacklist.add(from);
      merged.delete(from);
      continue;
    }
    if (blacklist.has(from)) continue;
    if (!isPositiveInterestMessage(text)) continue;

    const info = contactedById.get(from) || {};
    const prev = merged.get(from);
    merged.set(from, {
      chatId: from,
      phone: formatReadablePhone(from, prev?.phone),
      name: prev?.name || info.name || '',
      sector: prev?.sector || info.sector || '',
      categoryLabel: prev?.categoryLabel || '',
      lastReply: text.slice(0, 500),
      replyType: prev?.replyType || 'positive_interest',
      lastSentDate: prev?.lastSentDate || info.lastSentDate || '',
      firstInterestedAt: prev?.firstInterestedAt || msg.timestamp || new Date().toISOString(),
      lastInterestedAt: msg.timestamp || prev?.lastInterestedAt || new Date().toISOString(),
      status: 'مهتم',
    });
  }

  const cleanList = Array.from(merged.values()).sort((a, b) =>
    String(b.lastInterestedAt || '').localeCompare(String(a.lastInterestedAt || ''))
  );
  writeJsonArray(interestedFile, cleanList);

  const sheetRows = cleanList.map((lead, idx) => ({
    'م': idx + 1,
    'الاسم / الجهة': lead.name || 'عميل واتساب',
    'رقم الهاتف': lead.phone || lead.chatId,
    'معرف واتساب': lead.chatId,
    'القطاع': lead.sector || lead.categoryLabel || 'غير محدد',
    'آخر رد من العميل': lead.lastReply,
    'تصنيف الاهتمام': lead.replyType,
    'تاريخ التفاعل': lead.lastInterestedAt ? lead.lastInterestedAt.slice(0, 19).replace('T', ' ') : '',
    'تاريخ آخر رسالة مرسلة': lead.lastSentDate ? lead.lastSentDate.slice(0, 19).replace('T', ' ') : '',
    'الحالة': lead.status || 'مهتم',
  }));

  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.json_to_sheet(
    sheetRows.length
      ? sheetRows
      : [{ 'م': 1, 'الاسم / الجهة': 'لا يوجد عملاء مهتمين بعد', 'الحالة': 'بانتظار الردود' }]
  );
  XLSX.utils.book_append_sheet(wb, ws, 'العملاء المهتمين');
  XLSX.writeFile(wb, outputXlsxPath);

  return {
    count: cleanList.length,
    outputXlsxPath,
    interestedFile,
    leads: cleanList,
  };
}

function normalizeWhatsAppChatId(raw) {
  if (!raw) return null;
  const rawStr = String(raw).trim();
  const compact = rawStr.replace(/(\d)\s+(?=\d)/g, '$1');
  // إذا احتوت الخلية على أكثر من رقم مفصول بشرطة أو سلاش أو مسافة، نستخرج أول رقم موبايل مصري صحيح أولاً
  const mobileMatch = compact.match(/(?:^|\D)(?:\+?2)?(01[0125]\d{8})(?!\d)/);
  if (mobileMatch) return '2' + mobileMatch[1] + '@c.us';

  let s = compact.replace(/\D/g, '');
  if (s.startsWith('002')) s = s.slice(3);
  if (s.startsWith('20') && s.length === 12) return s + '@c.us';
  if (s.startsWith('01') && s.length === 11) return '2' + s + '@c.us';
  if (s.startsWith('1') && s.length === 10) return '20' + s + '@c.us';
  if (s.length >= 10 && s.length <= 15) return (s.startsWith('20') ? s : '20' + s) + '@c.us';
  return null;
}

const PHONE_HEADERS = ['تليفون', 'رقم الهاتف', 'رقم التليفون', 'هاتف (موبايل/واتساب)', 'هاتف', 'موبايل', 'Phone', 'Mobile'];
const NAME_HEADERS = ['اسم الشركة / العميل', 'اسم الجهة / الشركة', 'اسم الجهة', 'اسم العميل', 'Name'];
const SECTOR_HEADERS = ['الفئة', 'القطاع / التصنيف', 'القطاع', 'النشاط'];

/**
 * استخراج الأرقام من أي شيت إكسل تلقائياً سواء كانت الترويسة بالصف الأول أو الرابع (مثل شيت خط السير الجديد)
 */
function extractTargetsFromWorkbook(filePath, { defaultSector = '' } = {}) {
  if (!fs.existsSync(filePath)) return [];
  const wb = XLSX.readFile(filePath);
  const sheet = wb.Sheets[wb.SheetNames[0]];
  const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' });

  let headerRowIdx = 0;
  let phoneCol = -1;
  for (let i = 0; i < Math.min(10, rows.length); i++) {
    const normalized = rows[i].map((c) => String(c || '').trim());
    const idx = normalized.findIndex((h) => PHONE_HEADERS.includes(h));
    if (idx !== -1) {
      headerRowIdx = i;
      phoneCol = idx;
      break;
    }
  }
  if (phoneCol === -1) return [];

  const headers = rows[headerRowIdx].map((c) => String(c || '').trim());
  const nameCol = headers.findIndex((h) => NAME_HEADERS.includes(h));
  const sectorCol = headers.findIndex((h) => SECTOR_HEADERS.includes(h));

  const targets = [];
  for (let r = headerRowIdx + 1; r < rows.length; r++) {
    const row = rows[r];
    if (!row) continue;
    const rawPhone = row[phoneCol];
    const chatId = normalizeWhatsAppChatId(rawPhone);
    if (!chatId) continue;

    const name = nameCol >= 0 ? String(row[nameCol] || '').trim() : '';
    const sectorVal = sectorCol >= 0 ? String(row[sectorCol] || '').trim() : '';
    targets.push({
      chatId,
      rawPhone,
      name,
      sector: sectorVal || defaultSector,
      file: path.basename(filePath),
    });
  }
  return targets;
}

function loadCampaignTargets(rootDir = path.join(__dirname, '..', '..')) {
  const sources = [
    { path: path.join(rootDir, 'عملاء _ منظفات _ فنادق _ مطاعم _ مستشفيات.xlsx'), defaultSector: 'توريدات وفنادق' },
    { path: path.join(rootDir, 'Salon.xlsx'), defaultSector: 'صالونات ومراكز تجميل' },
    { path: path.join(rootDir, 'فنادق.xlsx'), defaultSector: 'فنادق' },
    { path: path.join(rootDir, 'توريدات.xlsx'), defaultSector: 'توريدات' },
  ];

  const allTargets = [];
  const seenChatIds = new Set();
  const fileStats = [];

  for (const src of sources) {
    if (!fs.existsSync(src.path)) continue;
    const extracted = extractTargetsFromWorkbook(src.path, { defaultSector: src.defaultSector });
    let addedFromFile = 0;
    for (const item of extracted) {
      if (seenChatIds.has(item.chatId)) continue;
      seenChatIds.add(item.chatId);
      allTargets.push(item);
      addedFromFile++;
    }
    fileStats.push({ file: path.basename(src.path), extracted: extracted.length, uniqueAdded: addedFromFile });
  }

  return { allTargets, fileStats };
}

const GENERIC_ENTITY_NAMES_RE = /^(salon|salons|hotel|hotels|restaurant|restaurants|cafe|company|client|test|unknown|n\/a|none|غير محدد|بدون اسم|عميل|عميل واتساب|صالون|فندق|مطعم|شركة|مؤسسة|توريدات|مشتريات|إدارتكم الموقرة|-+)$/i;

function hasConfirmedEntityName(rawName) {
  const clean = String(rawName || '').trim();
  if (!clean || clean.length < 2) return false;
  if (/^\d+$/.test(clean)) return false;
  return !GENERIC_ENTITY_NAMES_RE.test(clean);
}

/**
 * استبدال [اسم_الجهة] بذكاء:
 * - إن كان الاسم حقيقياً مؤكداً -> يوضع في الرسالة بدون تكرار كلمة "صالون صالون" أو "فندق فندق"
 * - إن كان الاسم غير مؤكد أو عاماً (مثل salon أو فارغ أو غير محدد) -> يُحذف الاسم وتُصاغ التحية طبيعياً بدون ذكر اسم
 */
function renderTemplateWithTargetName(templateText, rawName) {
  const clean = String(rawName || '').trim();
  if (hasConfirmedEntityName(clean)) {
    let result = String(templateText || '').replace(/\[اسم_الجهة\]/g, clean);
    // منع التكرار مثل "صالون صالون لافندر" أو "فندق فندق النيل"
    result = result
      .replace(/صالون\s+صالون\s+/g, 'صالون ')
      .replace(/فندق\s+فندق\s+/g, 'فندق ')
      .replace(/مطعم\s+مطعم\s+/g, 'مطعم ')
      .replace(/شركة\s+شركة\s+/g, 'شركة ');
    return result;
  }

  return String(templateText || '')
    .replace(/^\[اسم_الجهة\]\s*—\s*/gm, '')
    .replace(/إلى أصحاب صالون\s+\[اسم_الجهة\]\s+المميز/g, 'إلى أصحاب الصالونات ومراكز التجميل المميزة')
    .replace(/إلى أصحاب محلات الجملة في\s+\[اسم_الجهة\]/g, 'إلى أصحاب محلات وشركات الجملة')
    .replace(/مطبخ\s+\[اسم_الجهة\]\s+المتميز/g, 'مطبخكم المتميز')
    .replace(/مطبخ\s+\[اسم_الجهة\]/g, 'مطبخكم')
    .replace(/مشتريات\s+\[اسم_الجهة\]/g, 'إدارة المشتريات لديكم')
    .replace(/لإدارة وطاقم\s+\[اسم_الجهة\]/g, 'لإدارتكم وطاقمكم')
    .replace(/طاقم\s+\[اسم_الجهة\]/g, 'طاقمكم')
    .replace(/بفريق وإدارة\s+\[اسم_الجهة\]/g, 'بفريقكم وإدارتكم')
    .replace(/لفريق وإدارة\s+\[اسم_الجهة\]/g, 'لفريقكم وإدارتكم')
    .replace(/بفريق\s+\[اسم_الجهة\]/g, 'بفريقكم الكريم')
    .replace(/لفريق مطبخ\s+\[اسم_الجهة\]/g, 'لفريق مطبخكم')
    .replace(/لفريق العمل في\s+\[اسم_الجهة\]/g, 'لفريق العمل لديكم')
    .replace(/لفريق\s+\[اسم_الجهة\]\s+المحترف/g, 'لفريقكم المحترف')
    .replace(/لفريق\s+\[اسم_الجهة\]/g, 'لفريقكم الكريم')
    .replace(/بإدارة\s+\[اسم_الجهة\]/g, 'بحضراتكم')
    .replace(/لقيادة\s+\[اسم_الجهة\]/g, 'لقيادتكم')
    .replace(/لإدارة\s+\[اسم_الجهة\]/g, 'لإدارتكم')
    .replace(/إلى فريق وإدارة\s+\[اسم_الجهة\]/g, 'إلى فريقكم وإدارتكم الكريمة')
    .replace(/إلى فريق\s+\[اسم_الجهة\]/g, 'إلى فريقكم الكريم')
    .replace(/إلى إدارة\s+\[اسم_الجهة\]/g, 'إلى إدارتكم الموقرة')
    .replace(/قيادة\s+\[اسم_الجهة\]/g, 'قيادتكم')
    .replace(/إدارة\s+\[اسم_الجهة\]/g, 'إدارتكم')
    .replace(/أهلاً بكم\s+في\s+\[اسم_الجهة\]\s+الرائعة/g, 'أهلاً بحضراتكم')
    .replace(/في\s+\[اسم_الجهة\]\s+الرائعة/g, 'أهلاً بحضراتكم')
    .replace(/\s+في\s+\[اسم_الجهة\]/g, '')
    .replace(/\s+بشركة\s+\[اسم_الجهة\]/g, '')
    .replace(/مع\s+\[اسم_الجهة\]/g, 'معكم')
    .replace(/\s*\[اسم_الجهة\]/g, '')
    .replace(/،\s*،/g, '،')
    .replace(/ {2,}/g, ' ')
    .trim();
}

module.exports = {
  DEFAULT_INTERESTED_JSON,
  DEFAULT_INTERESTED_XLSX,
  isOptOutMessage,
  isPositiveInterestMessage,
  formatReadablePhone,
  normalizeWhatsAppChatId,
  hasConfirmedEntityName,
  renderTemplateWithTargetName,
  extractTargetsFromWorkbook,
  loadCampaignTargets,
  recordInterestedLead,
  excludeOptedOutLead,
  exportInterestedLeadsToExcel,
};
