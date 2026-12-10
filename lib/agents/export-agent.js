/**
 * lib/agents/export-agent.js
 * وكيل التصدير المتخصص لشركة الزمردة كوزماتيكس (Zomoroda Export Agent)
 * ------------------------------------------------------------------------
 * المهام الأساسية:
 * 1. دعم بوابة تصدير (https://tassdir.com/store_profile.php) ومنصتي
 *    ITC Export Potential Map (https://exportpotential.intracen.org/)
 *    و ITC Trade Map (https://www.trademap.org/) لأكواد المناديل المبللة (3307 / 330790 / 3401 / 340119)
 * 2. تجميع وتوحيد قاعدة بيانات الشركات المستوردة والموزعة للمناديل المبللة ومنتجات العناية
 * 3. الترتيب الصارم حسب القرب الجغرافي من مصر (من الأقرب إلى الأبعد)
 * 4. تصدير شيت Excel منظم يحتوي على: اسم الشركة، الويب سايت، الإيميل، رقم التواصل، والبلد
 * 5. تغذية قائمة المشتريات الدولية لإرسال العروض والكتالوجات وفق معايير الواتساب الصارمة (30 يوماً + أوقات العمل + الفواصل)
 */

const fs = require('fs');
const path = require('path');
const XLSX = require('xlsx');
const exportMod = require('./export-procurement');

const ROOT_DIR = path.join(__dirname, '..', '..');
const EXPORTS_DIR = path.join(ROOT_DIR, 'exports');
const RUNTIME_DIR = path.join(ROOT_DIR, '.runtime', 'agents');
const DEFAULT_EXPORT_IMPORTERS_XLSX = path.join(
  EXPORTS_DIR,
  'مستوردي_المناديل_المبللة_حسب_القرب_من_مصر.xlsx'
);
const DEFAULT_EXPORT_IMPORTERS_JSON = path.join(RUNTIME_DIR, 'export_importers.json');

const TRADE_PORTALS = {
  tassdir: {
    name: 'Tassdir (تصدير)',
    profileUrl: 'https://tassdir.com/store_profile.php',
    requiresAuthEnv: 'TASSDIR_COOKIE',
  },
  itcPotential: {
    name: 'ITC Export Potential Map',
    url: 'https://exportpotential.intracen.org/',
    hsCodes: ['3307', '330790', '3401', '340119'],
    keywords: ['wet wipes', 'baby wipes', 'disposable wipes'],
  },
  tradeMap: {
    name: 'ITC Trade Map',
    url: 'https://www.trademap.org/',
    hsCodes: ['3307', '330790', '340119'],
  },
};

const WET_WIPES_HS_CODES = [
  {
    code: '3307',
    subCode: '330790',
    enDescription: 'Cosmetic, perfumed, refreshing & sanitizing pre-moistened wipes (e.g. hospitality, personal care & antibacterial wipes)',
    arDescription: 'المناديل المبللة التجميلية والمعطرة والمطهّرة ومستحضرات التواليت (فنادق، مطاعم، عناية شخصية)',
  },
  {
    code: '3401',
    subCode: '340119',
    enDescription: 'Paper, wadding, felt & nonwovens impregnated or coated with soap/detergent (baby wipes & cleansing wet wipes)',
    arDescription: 'مناديل غير منسوجة مشبعة بالصابون أو المنظفات (مناديل الأطفال والتنظيف)',
  },
];

// المسافات التقريبية بالكيلومتر من القاهرة وترتيب النطاقات من الأقرب لمصر فالأبعد
const COUNTRY_DISTANCE_FROM_EGYPT = {
  jordan: { km: 500, arCountry: 'الأردن', tier: '1. دول الجوار المباشر والشام والخليج القريب', region: 'arab' },
  lebanon: { km: 570, arCountry: 'لبنان', tier: '1. دول الجوار المباشر والشام والخليج القريب', region: 'arab' },
  greece: { km: 1110, arCountry: 'اليونان', tier: '2. حوض المتوسط وشمال وشرق أفريقيا', region: 'europe' },
  turkey: { km: 1230, arCountry: 'تركيا', tier: '2. حوض المتوسط وشمال وشرق أفريقيا', region: 'europe' },
  'saudi arabia': { km: 1600, arCountry: 'السعودية', tier: '1. دول الجوار المباشر والشام والخليج القريب', region: 'arab' },
  sudan: { km: 1610, arCountry: 'السودان', tier: '1. دول الجوار المباشر والشام والخليج القريب', region: 'arab' },
  kuwait: { km: 1620, arCountry: 'الكويت', tier: '1. دول الجوار المباشر والشام والخليج القريب', region: 'arab' },
  iraq: { km: 1650, arCountry: 'العراق', tier: '1. دول الجوار المباشر والشام والخليج القريب', region: 'arab' },
  libya: { km: 1740, arCountry: 'ليبيا', tier: '1. دول الجوار المباشر والشام والخليج القريب', region: 'arab' },
  bahrain: { km: 1930, arCountry: 'البحرين', tier: '1. دول الجوار المباشر والشام والخليج القريب', region: 'arab' },
  qatar: { km: 2060, arCountry: 'قطر', tier: '1. دول الجوار المباشر والشام والخليج القريب', region: 'arab' },
  tunisia: { km: 2090, arCountry: 'تونس', tier: '2. حوض المتوسط وشمال وشرق أفريقيا', region: 'arab' },
  uae: { km: 2420, arCountry: 'الإمارات', tier: '1. دول الجوار المباشر والشام والخليج القريب', region: 'arab' },
  ethiopia: { km: 2450, arCountry: 'إثيوبيا', tier: '2. حوض المتوسط وشمال وشرق أفريقيا', region: 'africa_non_arab' },
  oman: { km: 2760, arCountry: 'عُمان', tier: '1. دول الجوار المباشر والشام والخليج القريب', region: 'arab' },
  germany: { km: 2890, arCountry: 'ألمانيا', tier: '3. أوروبا وغرب وجنوب أفريقيا', region: 'europe' },
  uganda: { km: 3350, arCountry: 'أوغندا', tier: '2. حوض المتوسط وشمال وشرق أفريقيا', region: 'africa_non_arab' },
  'united kingdom': { km: 3510, arCountry: 'المملكة المتحدة', tier: '3. أوروبا وغرب وجنوب أفريقيا', region: 'europe' },
  kenya: { km: 3540, arCountry: 'كينيا', tier: '2. حوض المتوسط وشمال وشرق أفريقيا', region: 'africa_non_arab' },
  rwanda: { km: 3630, arCountry: 'رواندا', tier: '2. حوض المتوسط وشمال وشرق أفريقيا', region: 'africa_non_arab' },
  morocco: { km: 3690, arCountry: 'المغرب', tier: '2. حوض المتوسط وشمال وشرق أفريقيا', region: 'arab' },
  nigeria: { km: 3740, arCountry: 'نيجيريا', tier: '3. أوروبا وغرب وجنوب أفريقيا', region: 'africa_non_arab' },
  ghana: { km: 4290, arCountry: 'غانا', tier: '3. أوروبا وغرب وجنوب أفريقيا', region: 'africa_non_arab' },
  'south africa': { km: 6250, arCountry: 'جنوب أفريقيا', tier: '3. أوروبا وغرب وجنوب أفريقيا', region: 'africa_non_arab' },
  'united states': { km: 9000, arCountry: 'الولايات المتحدة', tier: '4. الأمريكتان والأسواق البعيدة', region: 'north_america' },
  mexico: { km: 11400, arCountry: 'المكسيك', tier: '4. الأمريكتان والأسواق البعيدة', region: 'latin_america' },
  colombia: { km: 10900, arCountry: 'كولومبيا', tier: '4. الأمريكتان والأسواق البعيدة', region: 'latin_america' },
  brazil: { km: 10200, arCountry: 'البرازيل', tier: '4. الأمريكتان والأسواق البعيدة', region: 'latin_america' },
  argentina: { km: 11800, arCountry: 'الأرجنتين', tier: '4. الأمريكتان والأسواق البعيدة', region: 'latin_america' },
  chile: { km: 11900, arCountry: 'تشيلي', tier: '4. الأمريكتان والأسواق البعيدة', region: 'latin_america' },
};

function getCountryDistanceFromEgypt(countryRaw = '') {
  const key = String(countryRaw || '').trim().toLowerCase();
  const aliasMap = {
    ksa: 'saudi arabia',
    'united arab emirates': 'uae',
    uk: 'united kingdom',
    usa: 'united states',
    us: 'united states',
    'الأردن': 'jordan',
    'لبنان': 'lebanon',
    'اليونان': 'greece',
    'تركيا': 'turkey',
    'السعودية': 'saudi arabia',
    'السودان': 'sudan',
    'الكويت': 'kuwait',
    'العراق': 'iraq',
    'ليبيا': 'libya',
    'البحرين': 'bahrain',
    'قطر': 'qatar',
    'تونس': 'tunisia',
    'الإمارات': 'uae',
    'الامارات': 'uae',
    'إثيوبيا': 'ethiopia',
    'عمان': 'oman',
    'عُمان': 'oman',
    'ألمانيا': 'germany',
    'أوغندا': 'uganda',
    'المملكة المتحدة': 'united kingdom',
    'كينيا': 'kenya',
    'رواندا': 'rwanda',
    'المغرب': 'morocco',
    'نيجيريا': 'nigeria',
    'غانا': 'ghana',
    'جنوب أفريقيا': 'south africa',
    'الولايات المتحدة': 'united states',
    'المكسيك': 'mexico',
    'كولومبيا': 'colombia',
    'البرازيل': 'brazil',
    'الأرجنتين': 'argentina',
    'تشيلي': 'chile',
  };
  const resolvedKey = aliasMap[key] || key;
  return COUNTRY_DISTANCE_FROM_EGYPT[resolvedKey] || {
    km: 15000,
    arCountry: countryRaw || 'غير محدد',
    tier: '5. أسواق دولية أخرى',
    region: 'international',
  };
}

// قاعدة بيانات الشركات الموثقة (مستوردون وموزعون وشركات توريدات مهتمة بالمناديل المبللة والعناية الشخصية)
const VERIFIED_WET_WIPES_IMPORTERS = [
  // الأردن (~500 كم)
  {
    name: 'Interbrands Jordan (Fattal Group)',
    country: 'Jordan',
    sector: 'distribution',
    activity: 'مستورد وموزع معتمد لمنتجات العناية الشخصية والنظافة والتجميل',
    website: 'https://www.fattal.com.lb',
    email: 'Info@interbrands.com.jo',
    phone: '+962 6 416 8003',
    source: 'web_verified_directory',
  },
  {
    name: 'Maryland Global (MG Import & Export)',
    country: 'Jordan',
    sector: 'distribution',
    activity: 'استيراد وتوزيع السلع الاستهلاكية ومنتجات العناية بالطفل والنظافة المنزلية',
    website: 'https://www.marylandjo.com',
    email: 'contact@marylandjo.com',
    phone: '',
    source: 'web_verified_directory',
  },
  {
    name: 'MedEast Import and Consultancy Agency (MEDICA)',
    country: 'Jordan',
    sector: 'pharmacies',
    activity: 'مستورد وموزع لمنتجات العناية الشخصية والطبية ومستحضرات الصيدليات',
    website: 'https://medica.jo',
    email: 'online@gmk.com.jo',
    phone: '+962 65516800',
    source: 'web_verified_directory',
  },
  {
    name: 'Stella Hospitality',
    country: 'Jordan',
    sector: 'hotels',
    activity: 'توريد مستلزمات الفنادق والمناديل والضيافة (الأردن والخليج والعراق)',
    website: 'https://stellahospitality.me',
    email: 'sales@stellahospitality.me',
    phone: '+962 79 044 8555',
    source: 'web_verified_directory',
  },
  // لبنان (~570 كم)
  {
    name: 'Mediterra International',
    country: 'Lebanon',
    sector: 'distribution',
    activity: 'استيراد وتوزيع العلامات التجارية لمنتجات العناية بالطفل والمناديل المبللة',
    website: 'https://mediterralb.com',
    email: 'info@mediterralb.com',
    phone: '+961 81 940 950',
    source: 'web_verified_directory',
  },
  {
    name: 'Global Hygiene s.a.l.',
    country: 'Lebanon',
    sector: 'distribution',
    activity: 'شركة تجارية وصناعية للمناديل الورقية والمناديل المبللة ومستلزمات النظافة',
    website: '',
    email: 'globalhygienesal@gmail.com',
    phone: '+961 71 461589',
    source: 'web_verified_directory',
  },
  // اليونان (~1110 كم)
  {
    name: 'Easycare IKE',
    country: 'Greece',
    sector: 'distribution',
    activity: 'موزع جملة وتصدير لمناديل الأطفال المبللة ومنتجات العناية الشخصية',
    website: 'https://easycaremarket.gr',
    email: 'export@easycaremarket.gr',
    phone: '+30 210 613 8001',
    source: 'web_verified_directory',
  },
  // تركيا (~1230 كم)
  {
    name: 'Anka Kimya ve Kozmetik (Wet Wipes Solution)',
    country: 'Turkey',
    sector: 'distribution',
    activity: 'توريد وتطوير حلول ومستلزمات تصنيع وتجارة المناديل المبللة',
    website: 'https://wetwipesolution.com',
    email: 'info@ankakimya.com.tr',
    phone: '+90 537 561 96 97',
    source: 'web_verified_directory',
  },
  {
    name: 'Vento Hygiene (Kuzey Saglik)',
    country: 'Turkey',
    sector: 'distribution',
    activity: 'شركة متخصصة في المناديل المبللة الطبية ومناديل الأسطح والأطفال',
    website: 'https://www.ventohygiene.com',
    email: 'info@ventohygiene.com',
    phone: '+90 850 218 0441',
    source: 'web_verified_directory',
  },
  {
    name: 'MS Turk Global Hygienic Products',
    country: 'Turkey',
    sector: 'distribution',
    activity: 'مناديل الأطفال المبللة ومنتجات النظافة الصحية',
    website: 'https://www.msturkglobal.com',
    email: 'info@msturkglobal.com',
    phone: '+90 543 296 59 99',
    source: 'web_verified_directory',
  },
  // السعودية (~1600 كم)
  {
    name: 'Quick Hospitality KSA',
    country: 'Saudi Arabia',
    sector: 'hotels',
    activity: 'مستلزمات الفنادق والضيافة والمناديل والاستخدام الواحد بالسعودية',
    website: 'https://quickhospitalityksa.com',
    email: 'Info@quickhospitalityksa.com',
    phone: '+966 55 325 0717',
    source: 'web_verified_directory',
  },
  {
    name: '5Horof Wet Wipes Manufacturing (Al-Manaa Trading)',
    country: 'Saudi Arabia',
    sector: 'hotels',
    activity: 'تصنيع وتوريد المناديل المبللة الفردية للمطاعم والفنادق والـ Private Label',
    website: 'https://5horof.com',
    email: 'marketing@5horof.com',
    phone: '+966 53 151 9792',
    source: 'web_verified_directory',
  },
  {
    name: 'Happy Paper Industrial Company (Happy L.L.C.)',
    country: 'Saudi Arabia',
    sector: 'distribution',
    activity: 'المناديل المبللة ومستحضرات النظافة والعناية',
    website: 'https://happy.com.sa',
    email: 'info@happy.com.sa',
    phone: '+966 55 684 1010',
    source: 'web_verified_directory',
  },
  {
    name: 'Unicharm Gulf Hygienic Industries Co. Ltd.',
    country: 'Saudi Arabia',
    sector: 'hypermarkets',
    activity: 'منتجات العناية بالطفل والمناديل المبللة والعناية الصحية',
    website: 'https://www.babyjoy.com.sa',
    email: 'customercare@unicharm.com',
    phone: '800 124 1018',
    source: 'web_verified_directory',
  },
  // السودان (~1610 كم)
  {
    name: 'AAGAM Import & Export Co. Ltd.',
    country: 'Sudan',
    sector: 'distribution',
    activity: 'مستورد وموزع رئيسي للمناديل المبللة وحفاضات الأطفال ومنتجات النظافة بالسودان',
    website: 'https://aagamcompany.com',
    email: '',
    phone: '+249 11 356 8241',
    source: 'web_verified_directory',
  },
  // الكويت (~1620 كم)
  {
    name: 'Alghanim Healthcare (AHC - Baby Care & FMCG)',
    country: 'Kuwait',
    sector: 'pharmacies',
    activity: 'استيراد وتوزيع مستلزمات العناية بالطفل والنظافة الشخصية بالكويت',
    website: 'https://www.alghanimhc.com',
    email: 'info@alghanimhc.com',
    phone: '+965 1858669',
    source: 'web_verified_directory',
  },
  {
    name: 'Hanz Pharma (FMCG Division)',
    country: 'Kuwait',
    sector: 'pharmacies',
    activity: 'استيراد وتوزيع منتجات العناية الشخصية والأم والطفل للصيدليات والهايبرات',
    website: 'https://www.hanzpharma.com',
    email: 'info@hanzpharma.com',
    phone: '+965 50510723',
    source: 'web_verified_directory',
  },
  // العراق (~1650 كم)
  {
    name: 'Maroon Group',
    country: 'Iraq',
    sector: 'salons',
    activity: 'استيراد مستحضرات التجميل ومنتجات العناية الشخصية ببغداد',
    website: 'http://marooncosmetic.com',
    email: '',
    phone: '+964 781 333 1119',
    source: 'web_verified_directory',
  },
  // ليبيا (~1740 كم)
  {
    name: 'Sama Cosmetics',
    country: 'Libya',
    sector: 'salons',
    activity: 'موزع معتمد لمنتجات العناية بالبشرة والتجميل في ليبيا',
    website: 'https://www.samacosmetics.ly',
    email: 'info@samacosmetics.ly',
    phone: '+218 91 806 6565',
    source: 'web_verified_directory',
  },
  {
    name: 'Al-Nada Cosmetics',
    country: 'Libya',
    sector: 'distribution',
    activity: 'مستورد لمنتجات العناية الشخصية ومستحضرات التجميل (طرابلس وبنغازي وطبرق)',
    website: 'https://www.alnadacosmetics.ly',
    email: 'info@alnadacosmetics.ly',
    phone: '+218 93 122 9030',
    source: 'web_verified_directory',
  },
  {
    name: 'Al-Samia Company',
    country: 'Libya',
    sector: 'distribution',
    activity: 'موزع متخصص في منتجات العناية الشخصية والعناية بالبشرة في طرابلس',
    website: 'https://alsamia-libya.com',
    email: 'Info@alsamia-libya.com',
    phone: '+218 93 086 0465',
    source: 'web_verified_directory',
  },
  // البحرين (~1930 كم)
  {
    name: 'Al Hamer Trading Est. (W.L.L.)',
    country: 'Bahrain',
    sector: 'pharmacies',
    activity: 'مستورد وموزع لمستحضرات العناية بالطفل ومستلزمات الصيدليات والتجميل',
    website: 'https://alhamertrading.com',
    email: 'alhamert@batelco.com.bh',
    phone: '',
    source: 'web_verified_directory',
  },
  {
    name: 'AJ Healthcare Medical Equipments',
    country: 'Bahrain',
    sector: 'pharmacies',
    activity: 'توريد واستيراد منتجات التعقيم والنظافة والمناديل الصحية للمنشآت الطبية',
    website: 'https://ajhealthcare-me.com',
    email: '',
    phone: '+973 1311 4252',
    source: 'web_verified_directory',
  },
  // قطر (~2060 كم)
  {
    name: 'Al Ansari & Partners Trading (AAP Group)',
    country: 'Qatar',
    sector: 'distribution',
    activity: 'استيراد وتوزيع السلع الاستهلاكية ومنتجات العناية الشخصية في قطر',
    website: 'https://aapqatar.com',
    email: 'info@aapqatar.com',
    phone: '+974 44140704',
    source: 'web_verified_directory',
  },
  {
    name: 'AbuIssa Marketing & Distribution (AIMD)',
    country: 'Qatar',
    sector: 'hypermarkets',
    activity: 'استيراد وتوزيع مستحضرات العناية الشخصية ومنتجات النظافة المنزلية بقطر',
    website: 'https://www.abuissa.com',
    email: 'info@abuissa.com',
    phone: '+974 44140704',
    source: 'web_verified_directory',
  },
  {
    name: 'Human Care Trading',
    country: 'Qatar',
    sector: 'pharmacies',
    activity: 'مستورد وموزع لمنتجات الرعاية الصحية والنظافة الشخصية',
    website: 'https://humancare.com.qa',
    email: 'trading@humancare.com.qa',
    phone: '+974 5530 3336',
    source: 'web_verified_directory',
  },
  // تونس (~2090 كم)
  {
    name: 'Tunisie Label',
    country: 'Tunisia',
    sector: 'distribution',
    activity: 'مستورد وموزع لمواد ومستحضرات التجميل والعناية بالبشرة',
    website: 'https://www.tunisielabel.com',
    email: 'contact@tunisielabel.com',
    phone: '+216 36 639 598',
    source: 'web_verified_directory',
  },
  {
    name: 'International Cosmetics Services (ICS)',
    country: 'Tunisia',
    sector: 'distribution',
    activity: 'توريد مستلزمات ومواد تعبئة مستحضرات التجميل والعناية',
    website: 'https://internationalcosmeticsservices.com',
    email: 'commercial.ics@cartedafrique.tn',
    phone: '+216 79 408 363',
    source: 'web_verified_directory',
  },
  // الإمارات (~2420 كم)
  {
    name: 'Hygiene Gulf',
    country: 'UAE',
    sector: 'hotels',
    activity: 'توريدات الفنادق والضيافة: مناديل، مستلزمات استخدام واحد، ومنظفات بدبي والخليج',
    website: 'https://hygienegulf.com',
    email: 'sales@hygienegulf.com',
    phone: '+971 56 846 5189',
    source: 'web_verified_directory',
  },
  {
    name: 'Doyen Wellness',
    country: 'UAE',
    sector: 'hotels',
    activity: 'توريد مستلزمات النظافة الفندقية ومنتجات الضيافة ذات الاستخدام الواحد بالخليج',
    website: 'https://doyenwellness.com',
    email: 'info@doyenwellness.com',
    phone: '+971 52 398 7292',
    source: 'web_verified_directory',
  },
  {
    name: 'Arabian Wet Wipes Co.',
    country: 'UAE',
    sector: 'distribution',
    activity: 'شركة متخصصة في المناديل المبللة للأطفال والعناية الشخصية والمضادة للبكتيريا',
    website: 'https://arabianwetwipes.com',
    email: 'info@arabianwetwipes.com',
    phone: '+971 6 5570171',
    source: 'web_verified_directory',
  },
  {
    name: 'WOW Wet Wipes (Emirates Wet Wipes)',
    country: 'UAE',
    sector: 'distribution',
    activity: 'شريك تصنيع وتوزيع للمناديل المبللة للأطفال والعناية والتجميل',
    website: 'https://www.wow-wetwipes.ae',
    email: 'sales@wow-wetwipes.ae',
    phone: '+971 4 881 3131',
    source: 'web_verified_directory',
  },
  {
    name: 'Quality Wipes LLC',
    country: 'UAE',
    sector: 'distribution',
    activity: 'توريد الجملة والـ Private Label للمناديل المبللة بأنواعها بدبي',
    website: 'https://qualitywipes.com',
    email: 'info@qualitywipes.com',
    phone: '+971 6 767 2535',
    source: 'web_verified_directory',
  },
  // إثيوبيا (~2450 كم)
  {
    name: 'Mercato Beauty Depot',
    country: 'Ethiopia',
    sector: 'distribution',
    activity: 'موزع تجاري واسع النطاق لمستلزمات النظافة والعناية الشخصية بأديس أبابا',
    website: 'https://mercatobeauty.et',
    email: 'sales@mercatobeauty.et',
    phone: '',
    source: 'web_verified_directory',
  },
  {
    name: 'Abyssinia Cosmetics Import PLC',
    country: 'Ethiopia',
    sector: 'distribution',
    activity: 'مستورد رئيسي لمنتجات العناية بالبشرة والعناية الشخصية في إثيوبيا',
    website: 'https://abyssiniacosmetics.et',
    email: 'info@abyssiniacosmetics.et',
    phone: '',
    source: 'web_verified_directory',
  },
  // عُمان (~2760 كم)
  {
    name: 'Muscat Pharmacy & Stores LLC',
    country: 'Oman',
    sector: 'pharmacies',
    activity: 'أكبر شبكة استيراد وتوزيع لمنتجات الأم والطفل والعناية الشخصية بسلطنة عُمان',
    website: 'https://muscatpharmacy.om',
    email: 'mphq@mpmct.com',
    phone: '+968 2103 0100',
    source: 'web_verified_directory',
  },
  {
    name: 'Abu Ansab International LLC',
    country: 'Oman',
    sector: 'hypermarkets',
    activity: 'موزع كبير لمنتجات العناية بالطفل والعناية الشخصية بالسوق العماني',
    website: 'https://www.abuansab.com',
    email: 'info@abuansab.com',
    phone: '+968 9544 7877',
    source: 'web_verified_directory',
  },
  {
    name: 'Al Bahja Group / Al Bahja Hypermarket',
    country: 'Oman',
    sector: 'hypermarkets',
    activity: 'مجموعة وسلسلة هايبرات تجارية مهتمة بمنتجات النظافة الشخصية والمناديل',
    website: 'https://www.albahjagroup.com',
    email: 'albahja.hypermarket@ymail.com',
    phone: '+968 9368 5050',
    source: 'web_verified_directory',
  },
  // ألمانيا (~2890 كم)
  {
    name: 'Babgencel GmbH',
    country: 'Germany',
    sector: 'pharmacies',
    activity: 'مناديل التطهير الطبي والعناية المنزلية في السوق الألماني والأوروبي',
    website: 'https://www.babgencel.de',
    email: 'info@babgencel.de',
    phone: '',
    source: 'web_verified_directory',
  },
  {
    name: 'Neva Global Group',
    country: 'Germany',
    sector: 'distribution',
    activity: 'تجارة وتوزيع مناديل الأطفال المبللة ومناديل التنظيف والـ Private Label بألمانيا',
    website: 'https://www.nevagrupglobal.com',
    email: 'info@nevagrupglobal.com',
    phone: '',
    source: 'web_verified_directory',
  },
  // أوغندا (~3350 كم)
  {
    name: 'Imperial Tissue Limited',
    country: 'Uganda',
    sector: 'distribution',
    activity: 'موزع وتاجر جملة للمناديل الورقية والمبللة ومستلزمات النظافة بكمبالا',
    website: 'https://imperialtissue.com',
    email: 'sales@imperialtissue.com',
    phone: '',
    source: 'web_verified_directory',
  },
  // المملكة المتحدة (~3510 كم)
  {
    name: 'Harrison Wipes',
    country: 'United Kingdom',
    sector: 'distribution',
    activity: 'مورد وموزع بريطاني للمناديل المبللة الصناعية والطبية والصحية',
    website: 'https://harrisonwipes.co.uk',
    email: 'sales@harrisonwipes.co.uk',
    phone: '',
    source: 'web_verified_directory',
  },
  {
    name: 'Wipertec Ltd',
    country: 'United Kingdom',
    sector: 'distribution',
    activity: 'توريد المناديل المبللة والجافة بالعلامات الخاصة في بريطانيا',
    website: 'https://www.wipertecltd.co.uk',
    email: 'sales@wipertecltd.co.uk',
    phone: '',
    source: 'web_verified_directory',
  },
  {
    name: 'Guardpack Ltd',
    country: 'United Kingdom',
    sector: 'hotels',
    activity: 'متخصص في المناديل المبللة الفردية (Single Sachets) والعبوات المتعددة',
    website: 'https://www.guardpack.co.uk',
    email: 'trade@guardpack.co.uk',
    phone: '',
    source: 'web_verified_directory',
  },
  // كينيا (~3540 كم)
  {
    name: 'Kim-Fay East Africa Limited',
    country: 'Kenya',
    sector: 'distribution',
    activity: 'موزع رئيسي في شرق أفريقيا للمناديل المبللة المضادة للبكتيريا ومنتجات النظافة',
    website: 'https://kimfay.com',
    email: 'customercare@kimfay.com',
    phone: '+254 709 892 000',
    source: 'web_verified_directory',
  },
  // رواندا (~3630 كم)
  {
    name: 'LOA Industry Ltd',
    country: 'Rwanda',
    sector: 'distribution',
    activity: 'شركة توزيع وتصنيع للمناديل المبللة ومناديل الأطفال ومنتجات العناية برواندا',
    website: 'https://loaindustry.com',
    email: 'info@loaindustry.com',
    phone: '+250 783 199 712',
    source: 'web_verified_directory',
  },
  // المغرب (~3690 كم)
  {
    name: 'Mazouri Hospitality',
    country: 'Morocco',
    sector: 'hotels',
    activity: 'توريد مستلزمات الفنادق والمناديل ومواد الضيافة بالمغرب',
    website: 'https://mazourihospitality.com',
    email: 'contact@mazourihospitality.com',
    phone: '+212 615 771 080',
    source: 'web_verified_directory',
  },
  {
    name: 'Atlas Dermo-Cosmetique SARL',
    country: 'Morocco',
    sector: 'pharmacies',
    activity: 'مستورد وموزع لمستحضرات العناية بالبشرة والتجميل بالدار البيضاء',
    website: 'https://atlasdermo.ma',
    email: 'contact@atlasdermo.ma',
    phone: '',
    source: 'web_verified_directory',
  },
  // نيجيريا (~3740 كم)
  {
    name: 'Lyon Group / Lyon Industries Nigeria Limited',
    country: 'Nigeria',
    sector: 'distribution',
    activity: 'موزع وشريك لمنتجات مناديل الأطفال ومناديل الوجه والعناية الشخصية بلاجوس',
    website: 'https://lyongroup.com.ng',
    email: 'info@lyongroup.com.ng',
    phone: '+234 706 378 3344',
    source: 'web_verified_directory',
  },
  // غانا (~4290 كم)
  {
    name: 'Fairine Enterprise',
    country: 'Ghana',
    sector: 'distribution',
    activity: 'موزع جملة لمنتجات العناية الشخصية والنظافة المنزلية في أكرا',
    website: 'https://fairine.com',
    email: 'fairineenterprise@gmail.com',
    phone: '+233 50 404 8528',
    source: 'web_verified_directory',
  },
  // جنوب أفريقيا (~6250 كم)
  {
    name: 'Sani-Touch',
    country: 'South Africa',
    sector: 'pharmacies',
    activity: 'موزع وشريك للمناديل المبللة الطبية والشخصية بجنوب أفريقيا',
    website: 'https://sanitouch.co.za',
    email: 'sanitouch@sanitouch.co.za',
    phone: '+27 11 791 4860',
    source: 'web_verified_directory',
  },
  {
    name: 'Multipack Wet Wipe Solutions (MPWS)',
    country: 'South Africa',
    sector: 'distribution',
    activity: 'توريد الجملة والعقود الخاصة (Private Label) للمناديل المبللة التجميلية والمنزلية',
    website: 'https://mpws.co.za',
    email: 'sales@mpws.co.za',
    phone: '+27 11 452 3422',
    source: 'web_verified_directory',
  },
  {
    name: 'Nuwkem Hygiene Solutions',
    country: 'South Africa',
    sector: 'distribution',
    activity: 'موزع جملة ومورّد وطني لمستلزمات النظافة والمناديل بجوهانسبرج وكيب تاون',
    website: 'https://nuwkem.co.za',
    email: 'getintouch@nuwkem.co.za',
    phone: '+27 11 455 6307',
    source: 'web_verified_directory',
  },
  // الولايات المتحدة (~9000 كم)
  {
    name: 'Phoenix Wipes Inc.',
    country: 'United States',
    sector: 'hotels',
    activity: 'مورد مناديل مبللة بالعلامة الخاصة ومناديل فردية في الولايات المتحدة',
    website: 'https://phoenixwipes.com',
    email: 'sales@phoenixwipes.com',
    phone: '',
    source: 'web_verified_directory',
  },
  {
    name: 'Wipe Brand',
    country: 'United States',
    sector: 'hotels',
    activity: 'مورد مناديل مبللة مطبوعة بشعار الشركات (Private Label) دولياً وبأمريكا',
    website: 'https://www.wipebrandusa.com',
    email: 'info@wipebrandusa.com',
    phone: '',
    source: 'web_verified_directory',
  },
  // البرازيل (~10200 كم)
  {
    name: 'FeelClean / Viveo Ecosystem',
    country: 'Brazil',
    sector: 'distribution',
    activity: 'موزع وشريك رئيسي للمناديل المبللة الطبية والأطفال والعناية الشخصية بالبرازيل',
    website: 'https://feelclean.com.br',
    email: 'contato@feelclean.com.br',
    phone: '+55 11 2179 9223',
    source: 'web_verified_directory',
  },
  // تشيلي (~11900 كم)
  {
    name: 'ABINSA (Abastecedora Industrial)',
    country: 'Chile',
    sector: 'distribution',
    activity: 'شريك تجاري لمناديل الأطفال المبللة والـ Private Label لتجارة التجزئة بأمريكا اللاتينية',
    website: 'https://www.abinsa.com',
    email: 'info@abinsa.com',
    phone: '+502 2223 5717',
    source: 'web_verified_directory',
  },
];

function enrichAndSortImportersByProximity(rawList = []) {
  const deduped = new Map();
  for (const item of rawList) {
    const name = String(item.name || '').trim();
    const country = String(item.country || '').trim();
    if (!name) continue;
    const key = (item.email || item.website || `${name}:${country}`).toLowerCase().trim();
    if (deduped.has(key)) continue;

    const dist = getCountryDistanceFromEgypt(country);
    deduped.set(key, {
      ...item,
      name,
      country: dist.arCountry ? `${dist.arCountry} (${country || dist.arCountry})` : country,
      rawCountry: country,
      distanceKmFromEgypt: dist.km,
      proximityTier: dist.tier,
      region: item.region || dist.region,
      language: item.language || exportMod.detectRecipientLanguage({ name, country, region: dist.region }),
      website: String(item.website || '').trim(),
      email: String(item.email || '').trim(),
      phone: String(item.phone || '').trim(),
      activity: String(item.activity || 'مستورد / موزع منتجات عناية ومناديل مبللة').trim(),
      source: item.source || 'export_discovery',
    });
  }

  return Array.from(deduped.values()).sort((a, b) => {
    if (a.distanceKmFromEgypt !== b.distanceKmFromEgypt) {
      return a.distanceKmFromEgypt - b.distanceKmFromEgypt;
    }
    const aHasEmail = a.email ? 0 : 1;
    const bHasEmail = b.email ? 0 : 1;
    if (aHasEmail !== bHasEmail) return aHasEmail - bHasEmail;
    return a.name.localeCompare(b.name);
  });
}

function buildSortedWetWipesImportersSheet(
  additionalLeads = [],
  outputPath = DEFAULT_EXPORT_IMPORTERS_XLSX
) {
  const combined = [...VERIFIED_WET_WIPES_IMPORTERS, ...additionalLeads];
  const sorted = enrichAndSortImportersByProximity(combined);

  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  const rows = sorted.map((item, idx) => ({
    'م': idx + 1,
    'البلد': item.country,
    'نطاق القرب من مصر': item.proximityTier,
    'المسافة التقريبية من مصر (كم)': item.distanceKmFromEgypt,
    'اسم الشركة': item.name,
    'الويب سايت': item.website || '',
    'الإيميل': item.email || '',
    'رقم التواصل': item.phone || '',
    'النشاط والتخصص': item.activity,
    'القطاع / الكتالوج': item.sector || 'distribution',
    'لغة المراسلة': item.language === 'en' ? 'الإنجليزية' : 'العربية',
    'المصدر': item.source,
  }));

  const hsRows = WET_WIPES_HS_CODES.map((h) => ({
    'HS Code': h.code,
    'Sub-Heading': h.subCode,
    'الوصف بالعربية': h.arDescription,
    'Description (EN)': h.enDescription,
    'منصات الرصد': 'ITC Export Potential Map | ITC Trade Map | Tassdir',
  }));

  const wb = XLSX.utils.book_new();
  const wsCompanies = XLSX.utils.json_to_sheet(rows);
  wsCompanies['!cols'] = [
    { wch: 5 },
    { wch: 24 },
    { wch: 36 },
    { wch: 16 },
    { wch: 42 },
    { wch: 32 },
    { wch: 32 },
    { wch: 22 },
    { wch: 48 },
    { wch: 18 },
    { wch: 14 },
    { wch: 22 },
  ];
  XLSX.utils.book_append_sheet(wb, wsCompanies, 'مستوردو المناديل المبللة');

  const wsHs = XLSX.utils.json_to_sheet(hsRows);
  wsHs['!cols'] = [{ wch: 12 }, { wch: 14 }, { wch: 55 }, { wch: 55 }, { wch: 45 }];
  XLSX.utils.book_append_sheet(wb, wsHs, 'أكواد التصدير HS');

  XLSX.writeFile(wb, outputPath);
  return { outputPath, totalCompanies: sorted.length, companies: sorted };
}

async function checkTassdirPortalStatus(fetcher = fetch) {
  const cookie = process.env.TASSDIR_COOKIE || '';
  const result = {
    portal: TRADE_PORTALS.tassdir.name,
    url: TRADE_PORTALS.tassdir.profileUrl,
    authenticated: false,
    status: 'not_configured',
    httpStatus: null,
  };

  if (!cookie) {
    result.status = 'awaiting_credentials_or_browser_session';
    return result;
  }

  try {
    const res = await fetcher(TRADE_PORTALS.tassdir.profileUrl, {
      headers: {
        Cookie: cookie,
        'User-Agent': 'ZomorodaExportAgent/1.0',
      },
      redirect: 'manual',
      signal: AbortSignal.timeout(10000),
    });
    result.httpStatus = res.status;
    if (res.status === 200) {
      const html = await res.text();
      const looksLikeLogin = /login|sign in|تسجيل الدخول/i.test(html) && !/logout|خروج/i.test(html);
      result.authenticated = !looksLikeLogin;
      result.status = looksLikeLogin ? 'session_expired_needs_login' : 'connected_profile_active';
    } else if (res.status >= 300 && res.status < 400) {
      result.status = 'redirected_to_login';
    } else {
      result.status = `http_${res.status}`;
    }
  } catch (err) {
    result.status = `unreachable:${err.message}`;
  }
  return result;
}

module.exports = {
  TRADE_PORTALS,
  WET_WIPES_HS_CODES,
  COUNTRY_DISTANCE_FROM_EGYPT,
  VERIFIED_WET_WIPES_IMPORTERS,
  DEFAULT_EXPORT_IMPORTERS_XLSX,
  DEFAULT_EXPORT_IMPORTERS_JSON,
  getCountryDistanceFromEgypt,
  enrichAndSortImportersByProximity,
  buildSortedWetWipesImportersSheet,
  checkTassdirPortalStatus,
};
