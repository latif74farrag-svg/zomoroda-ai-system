// lib/marketing/human-social-reply.js
// محرك الردود الآلية بطابع بشري طبيعي على تعليقات ورسائل السوشيال ميديا
// يلتزم بقواعد العزل التجاري وبفترات التأخير البشري (1-5 دق عمل، 2-8 دق خارج العمل).

const timing = require('../../utils/timing');

const GREETINGS = [
  'أهلاً بحضرتك يا فندم 🌸',
  'منورانا يا ست الكل ❤️',
  'مساء الفل، يسعدنا جداً تواصلك ✨',
  'يا هلا بيكِ، نورتينا في الزمردة 🌷',
  'أهلاً وسهلاً بحضرتك، تشرفنا بسؤالك 💐',
];

const CLOSINGS = [
  'تحت أمرك في أي وقت، ابعتيلنا على الواتساب وهنرد عليكي فوراً: https://wa.me/201010997511 📲',
  'يسعدنا تواصلك معانا على الواتساب عشان نبعتلك كل التفاصيل والصور: https://wa.me/201010997511 💬',
  'نورتينا! راسلينا على الواتساب هنا وهنتابع معاكِ خطوة بخطوة: https://wa.me/201010997511 ✨',
  'في انتظار رسالتك على الواتساب عشان نخدمك بأفضل شكل: https://wa.me/201010997511 🤝',
];

const SECTOR_BODIES = {
  moms: [
    'يسعدنا انضمامك لفريق مسوقات الزمردة من البيت بدون أي رأس مال، بعمولات فورية على كل طلب مع توفير الكتالوج والصور جاهزة.',
    'الشغل معانا مرن ومن موبايلك وأنتِ في بيتك! بنوفرلك كل أدوات التسويق والكتالوج، ولكِ عمولة على كل أوردر وفرصة تترقي لمشرفة فريق.',
    'أهلاً بيكِ في فرصة العمل من المنزل مع الزمردة كوزماتيكس — منتجات استهلاكية مطلوبة يومياً (مناديل رونزا ويونو، فوط مطبخ، معطرات) بعمولات مجزية.',
  ],
  hotels: [
    'بنوفر للمطاعم والفنادق والكافيهات خدمة الطباعة الخاصة (Private Label) لشعار منشأتكم على المناديل المبللة السنجل، مع المعطرات الفندقية وفوط التنشيف.',
    'متاح توريد دوري بعينات مجانية وفواتير رسمية للفنادق والمطاعم: مناديل سنجل بشعاركم، معطرات جو وأرضيات، وفوط ورولات مطبخ.',
    'يسعدنا تجهيز عرض توريد خاص لمنشأتكم يشمل طباعة الشعار على المناديل السنجل والمعطرات بأعلى جودة وأسعار مصنع.',
  ],
  salons: [
    'بنوفر للصالونات ومراكز التجميل والـ Spa مناديل مبللة رونزا ويونو، فوط ورولات تنشيف، ومعطرات جو وأرضيات بروائح فرنسية ثابتة.',
    'متاح باقات توريد خاصة للصالونات ومراكز التجميل تشمل فوط التنشيف والمناديل والمعطرات بأسعار مميزة للكميات.',
    'نقدر نجهز لصالونك كل احتياجات النظافة والانتعاش اليومية مع شحن سريع لجميع المحافظات.',
  ],
  companies: [
    'شركة الزمردة كوزماتيكس بتوفر للشركات وإدارات المشتريات توريداً منتظماً لمناديل الضيافة (وإمكانية Private Label) والمعطرات وفوط التنشيف بفواتير رسمية.',
    'يسعدنا إرسال الكتالوج التجاري وعرض الأسعار المخصص لشركتكم مع إمكانية التعاقد الدوري والتوصيل لجميع المحافظات.',
    'نوفر حلاً متكاملاً لمستلزمات النظافة والضيافة المؤسسية بأعلى جودة والتزام تام بمواعيد التوريد.',
  ],
  pharmacy: [
    'متاح توريد مناديل رونزا المبللة فقط للصيدليات والوكلاء المعتمدين بأعلى جودة وخامات آمنة.',
    'يسعدنا تزويد صيدليتكم بمناديل رونزا المبللة حصرياً — تواصلوا معنا على الواتساب لمعرفة شروط التوريد للوكلاء والصيدليات.',
  ],
  general: [
    'بنوفر منتجات الزمردة كوزماتيكس (مناديل مبللة، فوط ورولات مطبخ، ومعطرات جو وأرضيات) بأسعار الجمهور وعروض التوصيل المباشر.',
    'تحت أمرك! نقدر نبعتلك الكتالوج الكامل وأسعار المنتجات المتاحة حالياً مع الشحن لباب البيت.',
    'يسعدنا جداً نوضحلك كل تفاصيل المنتجات والعروض الحالية في الزمردة كوزماتيكس.',
  ],
};

const lastUsedIndex = new Map();

function pickNonRepeating(arr, key) {
  if (!arr || arr.length === 0) return '';
  if (arr.length === 1) return arr[0];
  const prev = lastUsedIndex.get(key);
  let idx = Math.floor(Math.random() * arr.length);
  if (idx === prev) {
    idx = (idx + 1) % arr.length;
  }
  lastUsedIndex.set(key, idx);
  return arr[idx];
}

function detectIntentAndSector(text = '', defaultSector = 'general') {
  const t = String(text).toLowerCase();
  if (/صيدل|دكتور|وكيل/.test(t)) return 'pharmacy';
  if (/فندق|مطعم|كافيه|شعار|لوجو|سنجل|private/.test(t)) return 'hotels';
  if (/صالون|كوافير|بيوتي|سبا|spa/.test(t)) return 'salons';
  if (/شركة|مشتريات|توريد|مؤسسة/.test(t)) return 'companies';
  if (/شغل|عمل|مامي|مندوبة|مسوقة|عمولة|من البيت|تفاصيل|مهتمة/.test(t)) return 'moms';
  return defaultSector || 'general';
}

/**
 * يبني رداً بشرياً دافئاً ومتنوعاً حسب السياق والقطاع دون تكرار نمطي.
 */
function buildHumanReply({ incomingText = '', senderName = '', sector = '' } = {}) {
  const resolvedSector = detectIntentAndSector(incomingText, sector || 'general');
  const greeting = pickNonRepeating(GREETINGS, `greet:${resolvedSector}`);
  const bodies = SECTOR_BODIES[resolvedSector] || SECTOR_BODIES.general;
  const body = pickNonRepeating(bodies, `body:${resolvedSector}`);
  const closing = pickNonRepeating(CLOSINGS, `close:${resolvedSector}`);

  const cleanName = String(senderName || '').trim().split(/\s+/)[0];
  const personalizedGreeting = cleanName ? `${greeting.replace('🌸', '').trim()} ${cleanName} 🌸` : greeting;

  return `${personalizedGreeting}\n${body}\n${closing}`;
}

/**
 * ينتظر التأخير البشري المتفق عليه (1-5 دق عمل، 2-8 دق خارج العمل) ثم يرسل الرد.
 */
async function sendWithHumanDelay(sendFn, { wait = true, now = new Date() } = {}) {
  const delayMs = timing.getAutoReplyDelay(now);
  if (wait && delayMs > 0) {
    const sec = Math.round(delayMs / 1000);
    console.log(`💬 [Human Reply] انتظار طبيعي ${sec} ثانية قبل الرد...`);
    await new Promise(resolve => setTimeout(resolve, delayMs));
  }
  return await sendFn();
}

module.exports = {
  buildHumanReply,
  detectIntentAndSector,
  sendWithHumanDelay,
};
