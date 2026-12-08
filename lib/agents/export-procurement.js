/**
 * lib/agents/export-procurement.js
 * وحدة التصدير والمشتريات الدولية (الدول العربية، أفريقيا، أمريكا اللاتينية)
 * + توحيد معايير الإرسال (نفس مواعيد وأعداد وفواصل واستراحات الواتساب الصارمة)
 * ------------------------------------------------------------------------
 * - 10 رسائل ترحيبية مختلفة بالعربية + 10 بالإنجليزية تحمل نفس المعنى الكامل:
 *   • أكبر شركات مصر والشرق الأوسط في صناعة المناديل المبللة، فوط المطبخ متعددة الاستخدام، معطرات الجو والأرضيات، والمنظفات
 *   • تصنيع للغير وPrivate Label باسم وشعار الشركة
 *   • عبوات من 1 منديل مبلل حتى 160 منديل مبلل للعبوة الواحدة
 *   • التصدير لأكثر من 20 دولة
 * - كشف لغة العميل (عربي / أجنبي بالإنجليزية) + الكتالوج المناسب حسب قطاع العميل
 * - بحث واستكشاف حقيقي للفنادق والمطاعم والموزعين والمستوردين في الأسواق المستهدفة
 */

const fs = require('fs');
const path = require('path');
const XLSX = require('xlsx');

const ROOT_DIR = path.join(__dirname, '..', '..');
const EXPORTS_DIR = path.join(ROOT_DIR, 'exports');
const RUNTIME_DIR = path.join(ROOT_DIR, '.runtime', 'agents');

const getRandomInt = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min;

// نفس جدول الإحماء والأعداد والفواصل الخاص بالواتساب لضمان التزام موحد
const WHATSAPP_ALIGNED_PROFILES = {
  1: {
    0: { dayName: 'الأحد', startHour: 9, startMinuteMin: 15, startMinuteMax: 30, endHour: 17, endMinute: 30, dailyTargetCap: 25, msgIntervalSecMin: 120, msgIntervalSecMax: 280, batchSize: 5, breakMinutesMin: 20, breakMinutesMax: 30 },
    1: { dayName: 'الإثنين', startHour: 9, startMinuteMin: 5, startMinuteMax: 20, endHour: 17, endMinute: 50, dailyTargetCap: 35, msgIntervalSecMin: 120, msgIntervalSecMax: 240, batchSize: 5, breakMinutesMin: 20, breakMinutesMax: 28 },
    2: { dayName: 'الثلاثاء', startHour: 9, startMinuteMin: 25, startMinuteMax: 45, endHour: 17, endMinute: 20, dailyTargetCap: 25, msgIntervalSecMin: 140, msgIntervalSecMax: 300, batchSize: 5, breakMinutesMin: 22, breakMinutesMax: 30 },
    3: { dayName: 'الأربعاء', startHour: 9, startMinuteMin: 10, startMinuteMax: 25, endHour: 17, endMinute: 45, dailyTargetCap: 35, msgIntervalSecMin: 120, msgIntervalSecMax: 260, batchSize: 5, breakMinutesMin: 20, breakMinutesMax: 29 },
    4: { dayName: 'الخميس', startHour: 9, startMinuteMin: 20, startMinuteMax: 35, endHour: 16, endMinute: 50, dailyTargetCap: 30, msgIntervalSecMin: 130, msgIntervalSecMax: 290, batchSize: 5, breakMinutesMin: 21, breakMinutesMax: 30 },
  },
  2: {
    0: { dayName: 'الأحد', startHour: 9, startMinuteMin: 12, startMinuteMax: 28, endHour: 17, endMinute: 35, dailyTargetCap: 40, msgIntervalSecMin: 120, msgIntervalSecMax: 270, batchSize: 5, breakMinutesMin: 20, breakMinutesMax: 28 },
    1: { dayName: 'الإثنين', startHour: 9, startMinuteMin: 6, startMinuteMax: 18, endHour: 17, endMinute: 50, dailyTargetCap: 50, msgIntervalSecMin: 120, msgIntervalSecMax: 240, batchSize: 5, breakMinutesMin: 20, breakMinutesMax: 27 },
    2: { dayName: 'الثلاثاء', startHour: 9, startMinuteMin: 20, startMinuteMax: 38, endHour: 17, endMinute: 25, dailyTargetCap: 40, msgIntervalSecMin: 130, msgIntervalSecMax: 290, batchSize: 5, breakMinutesMin: 22, breakMinutesMax: 30 },
    3: { dayName: 'الأربعاء', startHour: 9, startMinuteMin: 8, startMinuteMax: 22, endHour: 17, endMinute: 45, dailyTargetCap: 50, msgIntervalSecMin: 120, msgIntervalSecMax: 250, batchSize: 5, breakMinutesMin: 20, breakMinutesMax: 28 },
    4: { dayName: 'الخميس', startHour: 9, startMinuteMin: 15, startMinuteMax: 30, endHour: 16, endMinute: 55, dailyTargetCap: 45, msgIntervalSecMin: 125, msgIntervalSecMax: 280, batchSize: 5, breakMinutesMin: 21, breakMinutesMax: 29 },
  },
  3: {
    0: { dayName: 'الأحد', startHour: 9, startMinuteMin: 10, startMinuteMax: 25, endHour: 17, endMinute: 40, dailyTargetCap: 50, msgIntervalSecMin: 120, msgIntervalSecMax: 260, batchSize: 5, breakMinutesMin: 20, breakMinutesMax: 28 },
    1: { dayName: 'الإثنين', startHour: 9, startMinuteMin: 5, startMinuteMax: 16, endHour: 17, endMinute: 55, dailyTargetCap: 60, msgIntervalSecMin: 120, msgIntervalSecMax: 240, batchSize: 5, breakMinutesMin: 20, breakMinutesMax: 26 },
    2: { dayName: 'الثلاثاء', startHour: 9, startMinuteMin: 18, startMinuteMax: 32, endHour: 17, endMinute: 30, dailyTargetCap: 50, msgIntervalSecMin: 125, msgIntervalSecMax: 280, batchSize: 5, breakMinutesMin: 22, breakMinutesMax: 30 },
    3: { dayName: 'الأربعاء', startHour: 9, startMinuteMin: 7, startMinuteMax: 20, endHour: 17, endMinute: 50, dailyTargetCap: 60, msgIntervalSecMin: 120, msgIntervalSecMax: 250, batchSize: 5, breakMinutesMin: 20, breakMinutesMax: 27 },
    4: { dayName: 'الخميس', startHour: 9, startMinuteMin: 14, startMinuteMax: 28, endHour: 17, endMinute: 0, dailyTargetCap: 55, msgIntervalSecMin: 120, msgIntervalSecMax: 270, batchSize: 5, breakMinutesMin: 21, breakMinutesMax: 29 },
  },
  4: {
    0: { dayName: 'الأحد', startHour: 9, startMinuteMin: 8, startMinuteMax: 22, endHour: 17, endMinute: 45, dailyTargetCap: 55, msgIntervalSecMin: 120, msgIntervalSecMax: 250, batchSize: 5, breakMinutesMin: 20, breakMinutesMax: 27 },
    1: { dayName: 'الإثنين', startHour: 9, startMinuteMin: 4, startMinuteMax: 15, endHour: 17, endMinute: 55, dailyTargetCap: 65, msgIntervalSecMin: 120, msgIntervalSecMax: 230, batchSize: 5, breakMinutesMin: 20, breakMinutesMax: 26 },
    2: { dayName: 'الثلاثاء', startHour: 9, startMinuteMin: 15, startMinuteMax: 28, endHour: 17, endMinute: 35, dailyTargetCap: 55, msgIntervalSecMin: 125, msgIntervalSecMax: 270, batchSize: 5, breakMinutesMin: 21, breakMinutesMax: 29 },
    3: { dayName: 'الأربعاء', startHour: 9, startMinuteMin: 6, startMinuteMax: 18, endHour: 17, endMinute: 50, dailyTargetCap: 65, msgIntervalSecMin: 120, msgIntervalSecMax: 240, batchSize: 5, breakMinutesMin: 20, breakMinutesMax: 27 },
    4: { dayName: 'الخميس', startHour: 9, startMinuteMin: 12, startMinuteMax: 26, endHour: 17, endMinute: 5, dailyTargetCap: 60, msgIntervalSecMin: 120, msgIntervalSecMax: 260, batchSize: 5, breakMinutesMin: 20, breakMinutesMax: 28 },
  },
};

const WARMUP_START_DATE = new Date('2026-11-22T00:00:00+02:00').getTime();
const OFFICIAL_HOLIDAYS = new Set([
  '2026-01-07', '2026-01-25', '2026-04-25', '2026-05-01', '2026-06-30', '2026-07-23', '2026-10-06',
  '2027-01-07', '2027-01-25', '2027-04-25', '2027-05-01', '2027-06-30', '2027-07-23', '2027-10-06',
]);

function getWarmupWeek(date = new Date()) {
  const elapsed = Math.max(0, Math.floor((date.getTime() - WARMUP_START_DATE) / 86400000));
  if (elapsed < 7) return 1;
  if (elapsed < 14) return 2;
  if (elapsed < 21) return 3;
  return 4;
}

function getWhatsAppAlignedProfile(date = new Date()) {
  const day = date.getDay();
  const week = getWarmupWeek(date);
  return WHATSAPP_ALIGNED_PROFILES[week]?.[day] || null;
}

function isWhatsAppAlignedWorkingHours(date = new Date()) {
  const day = date.getDay();
  if (day === 5 || day === 6) {
    return { allowed: false, reason: 'عطلة أسبوعية (الجمعة أو السبت)' };
  }
  const dateStr = date.toISOString().slice(0, 10);
  if (OFFICIAL_HOLIDAYS.has(dateStr)) {
    return { allowed: false, reason: `إجازة رسمية (${dateStr})` };
  }
  const profile = getWhatsAppAlignedProfile(date);
  if (!profile) return { allowed: false, reason: 'خارج جدول أيام العمل' };
  const h = date.getHours();
  const m = date.getMinutes();
  if (h < profile.startHour || (h === profile.startHour && m < profile.startMinuteMin)) {
    return { allowed: false, reason: 'قبل بداية العمل اليومي (9 ص)', profile };
  }
  if (h > profile.endHour || (h === profile.endHour && m >= profile.endMinute)) {
    return { allowed: false, reason: `بعد نهاية العمل اليومي (${profile.endHour}:${String(profile.endMinute).padStart(2, '0')})`, profile };
  }
  return { allowed: true, profile };
}

function getAlignedDelayMs(profile) {
  const min = profile?.msgIntervalSecMin || 120;
  const max = profile?.msgIntervalSecMax || 300;
  return getRandomInt(min, max) * 1000;
}

function getAlignedBreakMs(profile) {
  const min = (profile?.breakMinutesMin || 20) * 60;
  const max = (profile?.breakMinutesMax || 30) * 60;
  return getRandomInt(min, max) * 1000;
}

const ARAB_COUNTRY_RE = /مصر|السعودي|الإمارات|الامارات|الكويت|قطر|البحرين|عمان|الأردن|الاردن|العراق|المغرب|الجزائر|تونس|ليبيا|لبنان|السودان|اليمن|egypt|saudi|uae|dubai|abu dhabi|riyadh|jeddah|qatar|doha|kuwait|bahrain|oman|jordan|amman|iraq|morocco|algeria|tunisia|libya|lebanon/i;

/**
 * كشف اللغة المناسبة للعميل:
 * - العربي (اسم عربي أو دولة عربية دون مؤشر لغة أجنبية صريح) -> 'ar'
 * - المشتري/المدير الأجنبي (أفريقيا غير العربية، أمريكا اللاتينية، أو اسم/دولة أجنبية) -> 'en'
 */
function detectRecipientLanguage(lead = {}) {
  if (lead.language === 'en' || lead.language === 'ar') return lead.language;
  const name = String(lead.name || lead.contactName || '').trim();
  const country = String(lead.country || lead.region || '').trim();
  const text = `${name} ${country}`.trim();

  if (lead.region === 'africa_non_arab' || lead.region === 'latin_america') return 'en';
  if (/[\u0600-\u06FF]/.test(name)) return 'ar';
  if (country && !ARAB_COUNTRY_RE.test(country)) return 'en';
  if (name && !/[\u0600-\u06FF]/.test(name) && !ARAB_COUNTRY_RE.test(text)) return 'en';
  return 'ar';
}

/**
 * 10 جمل ترحيبية مختلفة بالعربية تحمل جميعها نفس المعنى المعتمد للشركة
 */
const EXPORT_TEMPLATES_AR = [
  `تحياتنا لإدارة المشتريات في [الجهة]،\nنحن شركة الزمردة كوزماتيكس، إحدى أكبر شركات مصر والشرق الأوسط في صناعة المناديل المبللة، فوط المطبخ متعددة الاستخدام، معطرات الجو والأرضيات، والمنظفات.\nنصنّع لمنتجاتنا وللغير مع إمكانية عمل Private Label باسم وشعار شركتكم، وبمقاسات تبدأ من 1 منديل مبلل وحتى 160 منديل مبلل للعبوة الواحدة، ونصدّر حالياً لأكثر من 20 دولة حول العالم.\nيسعدنا إرسال كتالوج [القطاع] المناسب لاحتياجكم فوراً.`,

  `الأستاذ الفاضل مدير المشتريات في [الجهة]،\nتتشرف الزمردة كوزماتيكس — كبرى شركات التصنيع في مصر والشرق الأوسط — بتقديم خطوط إنتاجها في المناديل المبللة، وفوط المطبخ متعددة الاستخدام، ومعطرات الجو والأرضيات، والمنظفات.\nنوفر التصنيع لحسابنا وللغير (Private Label) بشعار وهوية شركتكم، بمرونة كاملة من منديل واحد فردي حتى عبوة 160 منديل مبلل، مع خبرة تصدير تتجاوز 20 دولة.\nمرفق/متاح لكم كتالوج [القطاع] وأفضل أسعار التصدير والتوريد.`,

  `مرحباً بفريق المشتريات والتعاقدات في [الجهة]،\nمن مصانع الزمردة كوزماتيكس — من أكبر قلاع صناعة المناديل المبللة، فوط المطبخ متعددة الاستخدام، المعطرات، والمنظفات في مصر والشرق الأوسط.\nنقدم لكم التصنيع للغير (Private Label باسم شركتكم) بمختلف السعات من 1 إلى 160 منديل مبلل للعبوة الواحدة، وبجودة معتمدة نصدّر بها لأكثر من 20 دولة.\nتفضلوا بالاطلاع على كتالوج [القطاع] المخصص لشركتكم.`,

  `السادة مسؤولي المشتريات والتوريد في [الجهة]،\nنحن الزمردة كوزماتيكس، واحدة من أكبر الشركات المصنعة في مصر والشرق الأوسط للمناديل المبللة وفوط المطبخ متعددة الاستخدام ومعطرات الجو والأرضيات والمنظفات.\nندعم شركاءنا في أكثر من 20 دولة بخطوط إنتاج للعلامة الخاصة (Private Label) أو بعلاماتنا، وبأي عدد من 1 منديل مبلل حتى 160 منديل مبلل في العبوة.\nأرسلنا لكم ما يخص قطاع [القطاع] لتقييم الجودة والأسعار.`,

  `تحية طيبة لإدارة [الجهة] الموقرة،\nتسعى الزمردة كوزماتيكس — رائدة تصنيع المناديل المبللة وفوط المطبخ متعددة الاستخدام ومعطرات الجو والأرضيات والمنظفات في مصر والشرق الأوسط — لبناء شراكة توريد وتصدير معكم.\nنمتلك قدرات تصنيع لمنتجاتنا وللغير بعلامتكم التجارية (Private Label) من عبوة 1 منديل وحتى 160 منديل مبلل، ونصل بصادراتنا لأكثر من 20 دولة.\nيسعدنا مشاركتكم كتالوج [القطاع] المرفق.`,

  `الأفاضل في إدارة المشتريات بشركة [الجهة]،\nبصفتنا من أكبر مصنّعي المناديل المبللة وفوط المطبخ متعددة الاستخدام ومعطرات الجو والأرضيات والمنظفات في مصر والشرق الأوسط، نضع خبرتنا التصديرية في أكثر من 20 دولة بين أيديكم.\nننتج لحسابنا الخاص ولصالح الغير (OEM & Private Label) باسم وشعار شركتكم، بداية من منديل مبلل واحد حتى 160 منديل مبلل للعبوة.\nإليكم تفاصيل كتالوج [القطاع] الخاص بكم.`,

  `أهلاً بقيادة المشتريات والتوريد في [الجهة]،\nالزمردة كوزماتيكس من مصر — من كبرى الشركات الإقليمية في الشرق الأوسط المتخصصة في المناديل المبللة وفوط المطبخ متعددة الاستخدام ومعطرات الجو والأرضيات والمنظفات.\nننفذ طلبات التصنيع للغير (Private Label) باسم شركتكم بسعات من 1 إلى 160 منديل مبلل للعبوة الواحدة، مع سجل صادرات لأكثر من 20 دولة.\nتجدون مع هذه الرسالة كتالوج [القطاع] المناسب لنشاطكم.`,

  `إلى مدير المشتريات المحترم في [الجهة]،\nهل تبحثون عن مصنع موثوق من أكبر شركات مصر والشرق الأوسط للمناديل المبللة وفوط المطبخ متعددة الاستخدام ومعطرات الجو والأرضيات والمنظفات؟\nنحن في الزمردة كوزماتيكس نصنع علاماتنا وننفذ Private Label باسم شركتكم بقدرات تبدأ من 1 منديل وتصل إلى 160 منديل مبلل للعبوة، ونصدّر حالياً لأكثر من 20 دولة.\nنرحب بإرسال كتالوج [القطاع] وعينات الفحص إليكم.`,

  `السلام عليكم وتحية تقدير لإدارة المشتريات في [الجهة]،\nشركة الزمردة كوزماتيكس — إحدى كبرى الشركات المصنعة في مصر والشرق الأوسط — تغطي احتياجاتكم من المناديل المبللة، فوط المطبخ متعددة الاستخدام، معطرات الجو والأرضيات، والمنظفات.\nنوفر حلول التصنيع للغير (Private Label) بشعاركم، في عبوات من 1 إلى 160 منديل مبلل، وبخبرة توريد وتصدير لأكثر من 20 دولة.\nنسعد بتقديم كتالوج [القطاع] التابع لكم.`,

  `[الجهة] — تحيات إدارة التصدير والمبيعات الدولية في الزمردة كوزماتيكس،\nبخبرتنا كواحدة من أكبر شركات مصر والشرق الأوسط في صناعة المناديل المبللة وفوط المطبخ متعددة الاستخدام ومعطرات الجو والأرضيات والمنظفات، نقدم لكم شراكة تصنيع وتوريد متكاملة.\nننتج لأنفسنا وللغير (Private Label باسم شركتكم) من 1 منديل مبلل حتى 160 منديل مبلل بالعبوة الواحدة، ونصدّر إلى أكثر من 20 دولة.\nمرفق/متاح لكم كتالوج [القطاع] لبدء التعاون.`,
];

/**
 * 10 distinct English welcome messages carrying the exact same corporate & export proposition
 */
const EXPORT_TEMPLATES_EN = [
  `Dear Procurement Manager at [ENTITY],\nWe are Zomoroda Cosmetics, one of the largest manufacturers in Egypt and the Middle East specializing in Wet Wipes, Multi-purpose Kitchen Towels, Air & Floor Fresheners, and Detergents.\nWe manufacture both our own brands and OEM / Private Label under your company's name and logo, offering flexible pack sizes from 1 single wipe sachet up to 160 wipes per pack, and currently exporting to over 20 countries.\nWe are pleased to share our tailored [SECTOR] catalog with you.`,

  `Greetings to the Purchasing Team at [ENTITY],\nZomoroda Cosmetics stands among the top regional manufacturers in Egypt & the Middle East for Wet Wipes, Multi-purpose Kitchen Cloths, Air & Floor Fresheners, and Cleaning Detergents.\nBeyond our proprietary lines, we offer full Private Label / contract manufacturing tailored to your corporate brand, spanning 1-wipe sachets to 160-wipe packs, backed by active exports to more than 20 countries.\nPlease find your sector-specific [SECTOR] catalog details ready for review.`,

  `Hello Procurement & Sourcing Lead at [ENTITY],\nRepresenting Zomoroda Cosmetics — one of Egypt and the Middle East's leading producers of Wet Wipes, Multi-purpose Kitchen Towels, Air & Floor Fresheners, and Detergents.\nWe supply distributors, importers, and hospitality chains across more than 20 countries, manufacturing both our own lines and custom Private Label solutions from 1 wipe up to 160 wipes per pack.\nLet us share our [SECTOR] export catalog and commercial terms with your team.`,

  `Dear Sourcing Director at [ENTITY],\nAs one of the largest industrial producers in Egypt and the Middle East for Wet Wipes, Multi-purpose Kitchen Towels, Air & Floor Fresheners, and Detergents, Zomoroda Cosmetics invites you to explore direct factory supply.\nWe produce for our own brands as well as third-party Private Label with your logo, covering every pack format from 1-wipe singles up to 160-wipe packs, exporting consistently to 20+ countries.\nWe have prepared the [SECTOR] catalog tailored to your business.`,

  `Warm regards to the Procurement Department at [ENTITY],\nZomoroda Cosmetics (Egypt) is recognized among the largest manufacturers in Egypt and the Middle East across Wet Wipes, Multi-purpose Kitchen Towels, Air & Floor Fresheners, and Detergents.\nWhether sourcing our established brands or launching your own Private Label under your company name, our lines produce from 1 single wipe up to 160 wet wipes per pack and serve partners in over 20 countries.\nWe would be glad to send over the [SECTOR] catalog.`,

  `Dear Supply Chain & Purchasing Manager at [ENTITY],\nLooking for a direct, high-capacity partner from one of the biggest manufacturers in Egypt and the Middle East? Zomoroda Cosmetics produces Wet Wipes, Multi-purpose Kitchen Towels, Air & Floor Fresheners, and Detergents.\nWe handle both own-brand supply and OEM Private Label printing with your company identity, from 1-wipe sachets to 160-wipe packs, exporting reliably to more than 20 countries.\nExplore our dedicated [SECTOR] catalog attached/available upon request.`,

  `Respected Purchasing Executive at [ENTITY],\nAt Zomoroda Cosmetics — one of the largest producers in Egypt and the Middle East — we manufacture Wet Wipes, Multi-purpose Kitchen Towels, Air & Floor Fresheners, and Detergents to international export standards.\nOur facility serves both own brands and Private Label partners in over 20 countries, producing packs ranging from 1 wet wipe up to 160 wet wipes per pack.\nWe are delighted to present our [SECTOR] product catalog for your team.`,

  `Dear International Trade & Procurement Team at [ENTITY],\nZomoroda Cosmetics connects Egypt and the Middle East's manufacturing strength with global buyers across more than 20 exporting countries.\nAs one of the region's largest makers of Wet Wipes, Multi-purpose Kitchen Towels, Air & Floor Fresheners, and Detergents, we manufacture for ourselves and for third-party Private Label clients—from 1-wipe singles up to 160-wipe packs.\nPlease review the customized [SECTOR] catalog prepared for your sector.`,

  `Greetings from Zomoroda Cosmetics Export Desk to [ENTITY],\nWe rank among the largest factories in Egypt and the Middle East producing Wet Wipes, Multi-purpose Kitchen Towels, Air & Floor Fresheners, and Detergents.\nWe offer both ready brands and custom Private Label manufacturing under your company name, spanning 1-wipe sachets through 160-wipe packs, with proven exports to over 20 countries.\nHere is the [SECTOR] catalog designed for your procurement requirements.`,

  `[ENTITY] Procurement Team — Greetings from Zomoroda Cosmetics,\nAs one of the largest manufacturers in Egypt and the Middle East in Wet Wipes, Multi-purpose Kitchen Towels, Air & Floor Fresheners, and Detergents, we deliver direct factory pricing for brands and OEM Private Label clients.\nWith pack configurations from 1 wet wipe to 160 wet wipes per unit and active exports to more than 20 countries, we are ready to supply your [SECTOR] needs.\nLet us share the matching [SECTOR] catalog and samples.`,
];

function resolveSectorCatalogInfo(sectorRaw = '') {
  const s = String(sectorRaw || '').toLowerCase();
  if (/صيدل|pharmac/.test(s)) {
    return {
      key: 'pharmacies',
      arLabel: 'الصيدليات والوكلاء (مناديل رونزا)',
      enLabel: 'Pharmacies & Agents (Ronza Wet Wipes)',
      pdfFile: 'كتالوج_الصيدليات_نوفمبر_2026.pdf',
    };
  }
  if (/هايبر|تجزئ|hyper|retail|supermarket/.test(s)) {
    return {
      key: 'hypermarkets',
      arLabel: 'الهايبرات والسلاسل التجارية',
      enLabel: 'Hypermarkets & Retail Chains',
      pdfFile: 'كتالوج_الهيبرات_11-2026.pdf',
    };
  }
  if (/صالون|تجميل|salon|spa/.test(s)) {
    return {
      key: 'salons',
      arLabel: 'الصالونات ومراكز التجميل',
      enLabel: 'Salons & Beauty Centers',
      pdfFile: 'كتالوج_الصالون_11-2026.pdf',
    };
  }
  if (/توزيع|تصدير|مستورد|جمل|distribut|import|export|wholesale|trade/.test(s)) {
    return {
      key: 'distribution',
      arLabel: 'شركات التوزيع والتصدير والمستوردين',
      enLabel: 'Distributors, Importers & Exporters',
      pdfFile: 'كتالوج شركات التوزيع.pdf',
    };
  }
  if (/مطعم|كافيه|restaurant|cafe|catering/.test(s)) {
    return {
      key: 'restaurants',
      arLabel: 'المطاعم والضيافة',
      enLabel: 'Restaurants & Food Service',
      pdfFile: 'كتالوج_الفنادق_11-2026.pdf',
    };
  }
  return {
    key: 'hotels',
    arLabel: 'الفنادق والتوريدات الكبرى',
    enLabel: 'Hotels & Hospitality Supplies',
    pdfFile: 'كتالوج_الفنادق_11-2026.pdf',
  };
}

function buildExportWelcomeMessage(lead = {}, index = 0) {
  const lang = detectRecipientLanguage(lead);
  const entity = String(lead.name || lead.company || (lang === 'en' ? 'Your Company' : 'شركتكم الموقرة')).trim();
  const cat = resolveSectorCatalogInfo(lead.sector || lead.category || '');
  const pool = lang === 'en' ? EXPORT_TEMPLATES_EN : EXPORT_TEMPLATES_AR;
  const raw = pool[Math.abs(Number(index) || 0) % pool.length];

  const body = raw
    .replace(/\[الجهة\]/g, entity)
    .replace(/\[ENTITY\]/g, entity)
    .replace(/\[القطاع\]/g, cat.arLabel)
    .replace(/\[SECTOR\]/g, cat.enLabel);

  const subject = lang === 'en'
    ? `Zomoroda Cosmetics Export & Private Label Supply (${cat.enLabel}) - 20+ Countries`
    : `عرض توريد وتصدير و Private Label من الزمردة كوزماتيكس (${cat.arLabel})`;

  const pdfPath = path.join(ROOT_DIR, cat.pdfFile);
  return {
    language: lang,
    subject,
    body,
    sectorKey: cat.key,
    sectorLabel: lang === 'en' ? cat.enLabel : cat.arLabel,
    catalogPdfPath: fs.existsSync(pdfPath) ? pdfPath : null,
  };
}

// مدن وأسواق الاستهداف الدولية (الدول العربية + أفريقيا + أمريكا اللاتينية)
const INTERNATIONAL_MARKETS = [
  { region: 'arab', country: 'Saudi Arabia', query: 'hotel Riyadh Saudi Arabia', sector: 'hotels' },
  { region: 'arab', country: 'UAE', query: 'hotel Dubai UAE', sector: 'hotels' },
  { region: 'arab', country: 'Qatar', query: 'hotel Doha Qatar', sector: 'hotels' },
  { region: 'arab', country: 'Kuwait', query: 'restaurant Kuwait City Kuwait', sector: 'restaurants' },
  { region: 'arab', country: 'Jordan', query: 'supermarket wholesale Amman Jordan', sector: 'distribution' },
  { region: 'arab', country: 'Morocco', query: 'hotel Casablanca Morocco', sector: 'hotels' },
  { region: 'africa_non_arab', country: 'Kenya', query: 'hotel Nairobi Kenya', sector: 'hotels' },
  { region: 'africa_non_arab', country: 'Nigeria', query: 'hotel Lagos Nigeria', sector: 'hotels' },
  { region: 'africa_non_arab', country: 'Ghana', query: 'hotel Accra Ghana', sector: 'hotels' },
  { region: 'africa_non_arab', country: 'South Africa', query: 'distributor wholesale Johannesburg South Africa', sector: 'distribution' },
  { region: 'latin_america', country: 'Brazil', query: 'hotel Sao Paulo Brazil', sector: 'hotels' },
  { region: 'latin_america', country: 'Mexico', query: 'hotel Mexico City Mexico', sector: 'hotels' },
  { region: 'latin_america', country: 'Colombia', query: 'restaurant Bogota Colombia', sector: 'restaurants' },
  { region: 'latin_america', country: 'Argentina', query: 'hotel Buenos Aires Argentina', sector: 'hotels' },
];

async function extractContactsFromWebsite(websiteUrl, fetcher = fetch) {
  if (!websiteUrl || !/^https?:\/\//i.test(websiteUrl)) return [];
  try {
    const res = await fetcher(websiteUrl, {
      headers: { 'User-Agent': 'ZomorodaExportAgent/1.0 (+https://zomoroda-ai-system.vercel.app)' },
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) return [];
    const html = await res.text();
    const matches = html.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g) || [];
    return [...new Set(matches.filter((e) => !/sentry|example\.com|wixpress|png|jpg|webp|@2x/i.test(e)))].slice(0, 3);
  } catch (_) {
    return [];
  }
}

async function discoverInternationalTargets({ markets = INTERNATIONAL_MARKETS, fetcher = fetch, limitPerMarket = 4 } = {}) {
  const discovered = [];
  const seen = new Set();
  const ua = 'ZomorodaExportAgent/1.0 (https://zomoroda-ai-system.vercel.app)';

  for (const mkt of markets) {
    try {
      const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&extratags=1&limit=${limitPerMarket}&q=${encodeURIComponent(mkt.query)}`;
      const res = await fetcher(url, {
        headers: { 'User-Agent': ua, Accept: 'application/json' },
        signal: AbortSignal.timeout(10000),
      });
      if (!res.ok) continue;
      const items = await res.json();
      for (const item of items) {
        const name = String(item.name || item.display_name || '').split(',')[0].trim();
        if (!name) continue;
        const extra = item.extratags || {};
        const website = extra.website || extra['contact:website'] || extra.url || '';
        const directEmail = extra.email || extra['contact:email'] || '';
        const phone = extra.phone || extra['contact:phone'] || '';
        let emails = directEmail ? [directEmail] : [];
        if (emails.length === 0 && website) {
          emails = await extractContactsFromWebsite(website, fetcher);
        }
        const email = emails[0] || '';
        const dedupeKey = (email || website || `${name}:${mkt.country}`).toLowerCase();
        if (seen.has(dedupeKey)) continue;
        seen.add(dedupeKey);

        const lead = {
          name,
          role: 'Procurement / Purchasing Manager',
          region: mkt.region,
          country: mkt.country,
          sector: mkt.sector,
          email,
          phone,
          website,
          language: detectRecipientLanguage({ name, country: mkt.country, region: mkt.region }),
          source: 'nominatim_openstreetmap',
          discoveredAt: new Date().toISOString(),
        };
        discovered.push(lead);
      }
    } catch (_) {}
  }
  return discovered;
}

function exportInternationalLeadsSheet(leads, outputPath = path.join(EXPORTS_DIR, 'international_procurement_leads.xlsx')) {
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  const rows = leads.map((l, idx) => ({
    'م': idx + 1,
    'المنطقة': l.region || '',
    'الدولة': l.country || '',
    'الشركة / المنشأة': l.name || '',
    'الصفة المستهدفة': l.role || 'مدير المشتريات',
    'القطاع': l.sector || '',
    'اللغة': l.language || detectRecipientLanguage(l),
    'البريد الإلكتروني': l.email || '',
    'الهاتف': l.phone || '',
    'الموقع الإلكتروني': l.website || '',
    'تاريخ الاكتشاف': (l.discoveredAt || '').slice(0, 19).replace('T', ' '),
  }));

  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.json_to_sheet(
    rows.length ? rows : [{ 'م': 1, 'الشركة / المنشأة': 'بانتظار الاكتشاف' }]
  );
  XLSX.utils.book_append_sheet(wb, ws, 'المشتريات والتصدير الدولي');
  XLSX.writeFile(wb, outputPath);
  return outputPath;
}

module.exports = {
  EXPORT_TEMPLATES_AR,
  EXPORT_TEMPLATES_EN,
  INTERNATIONAL_MARKETS,
  getWhatsAppAlignedProfile,
  isWhatsAppAlignedWorkingHours,
  getAlignedDelayMs,
  getAlignedBreakMs,
  detectRecipientLanguage,
  resolveSectorCatalogInfo,
  buildExportWelcomeMessage,
  discoverInternationalTargets,
  exportInternationalLeadsSheet,
};
