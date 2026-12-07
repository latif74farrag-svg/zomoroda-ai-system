/**
 * lib/agents/social-agent-base.js
 * النواة المشتركة لوكلاء السوشيال ميديا المستقلين (Facebook, Instagram, Telegram, LinkedIn, TikTok)
 * ------------------------------------------------------------------------
 * تضمن التزام كل وكيل متخصص بما يلي:
 * 1. عزل تام للمنصة (حالة مستقلة + ليدز مستقلة + سجل مستقل لكل وكيل)
 * 2. الالتزام الصارم بمواعيد النشر والفواصل العشوائية والاستراحات من utils/timing.js
 * 3. التدوير الذكي للمحتوى حسب القطاع + إرفاق الصور المتاحة
 * 4. البحث المستمر عن العملاء/الجروبات المستهدفة وتصديرها لشيت Excel
 */

const fs = require('fs');
const path = require('path');
const XLSX = require('xlsx');
const timing = require('../../utils/timing');

const ROOT_DIR = path.join(__dirname, '..', '..');
const RUNTIME_DIR = path.join(ROOT_DIR, '.runtime', 'agents');
const EXPORTS_DIR = path.join(ROOT_DIR, 'exports');
const TEMPLATES_PATH = path.join(ROOT_DIR, 'config', 'social_templates.json');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const SECTOR_TAGS = {
  moms: '#الزمردة_كوزماتيكس #شغل_من_البيت #رونزا #ماميز',
  hotels: '#الزمردة_للتوريدات #توريدات_فنادق #PrivateLabel #مطاعم',
  salons: '#الزمردة #صالونات_تجميل #سبا #معطرات',
  companies: '#توريدات_شركات #الزمردة_كوزماتيكس #نظافة_مؤسسية',
  students: '#شغل_طلبة #فرصة_عمل #خريجين #تسويق_بالعمولة #الزمردة',
};

const SECTOR_IMAGE_MAP = {
  moms: 'moms',
  hotels: 'hotels',
  salons: 'salon',
  companies: 'distribution',
  pharmacies: 'pharmacies',
  hypermarkets: 'hypermarkets',
  students: 'moms',
};

function loadEnvSafe() {
  try {
    const envPath = path.join(ROOT_DIR, '.env');
    if (fs.existsSync(envPath) && typeof process.loadEnvFile === 'function') {
      process.loadEnvFile(envPath);
    }
  } catch (_) {}
}

function ensureDir(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
}

function loadTemplates() {
  return JSON.parse(fs.readFileSync(TEMPLATES_PATH, 'utf8'));
}

function resolveSectorImage(sector) {
  const key = SECTOR_IMAGE_MAP[sector] || 'moms';
  const candidates = [
    path.join(ROOT_DIR, 'assets', 'social-campaign-kit', 'posts', `${key}.jpg`),
    path.join(ROOT_DIR, 'generated', `${key}.png`),
  ];
  return candidates.find((p) => fs.existsSync(p)) || null;
}

function formatMessageForPlatform(platform, baseText, sector) {
  const tagLine = SECTOR_TAGS[sector] || '#الزمردة_كوزماتيكس';
  if (platform === 'instagram' || platform === 'tiktok') {
    return `${baseText}\n\n${tagLine}`;
  }
  if (platform === 'linkedin') {
    return `${baseText}\n\n${tagLine} #B2B`;
  }
  return baseText;
}

function createStateStore(platform) {
  ensureDir(RUNTIME_DIR);
  const statePath = path.join(RUNTIME_DIR, `${platform}_state.json`);
  const leadsPath = path.join(RUNTIME_DIR, `${platform}_leads.json`);

  function loadState() {
    const today = new Date().toISOString().slice(0, 10);
    try {
      if (fs.existsSync(statePath)) {
        const s = JSON.parse(fs.readFileSync(statePath, 'utf8'));
        if (s.date !== today) {
          s.date = today;
          s.todayPostsCount = 0;
          s.publishedToday = [];
        }
        return s;
      }
    } catch (_) {}
    return {
      platform,
      date: today,
      todayPostsCount: 0,
      publishedToday: [],
      cursors: {},
      repliedIds: [],
      lastDiscoverAt: null,
      updateOffset: 0,
    };
  }

  function saveState(state) {
    if (Array.isArray(state.repliedIds) && state.repliedIds.length > 500) {
      state.repliedIds = state.repliedIds.slice(-500);
    }
    fs.writeFileSync(statePath, JSON.stringify(state, null, 2), 'utf8');
  }

  function loadLeads() {
    try {
      if (fs.existsSync(leadsPath)) {
        const arr = JSON.parse(fs.readFileSync(leadsPath, 'utf8'));
        return Array.isArray(arr) ? arr : [];
      }
    } catch (_) {}
    return [];
  }

  function saveLeads(leads) {
    fs.writeFileSync(leadsPath, JSON.stringify(leads, null, 2), 'utf8');
  }

  return { statePath, leadsPath, loadState, saveState, loadLeads, saveLeads };
}

function nextTemplateMessage(templates, state, cursorKey, sector) {
  const pool = templates[sector] || templates.moms;
  if (!state.cursors) state.cursors = {};
  const idx = (state.cursors[cursorKey] || 0) % pool.length;
  state.cursors[cursorKey] = (idx + 1) % pool.length;
  return pool[idx];
}

/**
 * البحث العام الآمن عن روابط صفحات/جروبات/حسابات مستهدفة عبر محرك البحث العام (DuckDuckGo HTML)
 * مع تصفية الروابط الحقيقية المطابقة لنطاق المنصة فقط دون أي اختلاق.
 */
async function searchPublicPlatformTargets({ query, urlFilter, audienceTag, platform, fetcher = fetch, maxResults = 8 }) {
  try {
    const searchUrl = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`;
    const res = await fetcher(searchUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        Accept: 'text/html',
      },
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) return [];
    const html = await res.text();
    const results = [];
    const seen = new Set();

    // استخراج الروابط والعناوين من نتائج البحث
    const linkRe = /<a[^>]+class="[^"]*result__a[^"]*"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
    let m;
    while ((m = linkRe.exec(html)) !== null && results.length < maxResults) {
      let rawUrl = m[1];
      const uddg = rawUrl.match(/[?&]uddg=([^&]+)/);
      if (uddg) rawUrl = decodeURIComponent(uddg[1]);
      if (urlFilter && !urlFilter.test(rawUrl)) continue;
      const cleanUrl = rawUrl.split('?')[0].replace(/\/+$/, '');
      if (seen.has(cleanUrl)) continue;
      seen.add(cleanUrl);
      const title = m[2].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
      results.push({
        platform,
        audience: audienceTag,
        name: title || cleanUrl,
        url: cleanUrl,
        query,
        discoveredAt: new Date().toISOString(),
        source: 'public_search',
      });
    }
    return results;
  } catch (_) {
    return [];
  }
}

function exportLeadsSheet(platform, leads) {
  ensureDir(EXPORTS_DIR);
  const xlsxPath = path.join(EXPORTS_DIR, `${platform}_leads.xlsx`);
  const rows = leads.map((item, idx) => ({
    'م': idx + 1,
    'المنصة': platform,
    'الفئة المستهدفة': item.audience || item.sector || 'عام',
    'الاسم / العنوان': item.name || '',
    'الرابط / المعرف': item.url || item.handle || item.chatId || '',
    'المصدر': item.source || 'agent_discovery',
    'الحالة': item.status || 'مكتشف',
    'تاريخ الاكتشاف': (item.discoveredAt || '').slice(0, 19).replace('T', ' '),
  }));

  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.json_to_sheet(
    rows.length ? rows : [{ 'م': 1, 'المنصة': platform, 'الحالة': 'بانتظار اكتشاف عملاء' }]
  );
  XLSX.utils.book_append_sheet(wb, ws, platform);
  XLSX.writeFile(wb, xlsxPath);
  return xlsxPath;
}

function mergeDiscoveredLeads(store, incoming = []) {
  const current = store.loadLeads();
  const byKey = new Map();
  for (const item of current) {
    const k = item.url || item.handle || item.chatId || item.name;
    if (k) byKey.set(k, item);
  }
  let added = 0;
  for (const item of incoming) {
    const k = item.url || item.handle || item.chatId || item.name;
    if (!k || byKey.has(k)) continue;
    byKey.set(k, item);
    added++;
  }
  const merged = Array.from(byKey.values());
  store.saveLeads(merged);
  return { added, total: merged.length, leads: merged };
}

async function waitAntiBanSlot(sentInSession) {
  const breakAfter = timing.config.SOCIAL.BREAK_AFTER;
  if (sentInSession > 0 && sentInSession % breakAfter === 0) {
    const pauseMs = timing.getSocialBatchPause();
    console.log(`⏸️ استراحة أمان بعد ${breakAfter} منشورات: انتظار ${Math.round(pauseMs / 60000)} دقيقة...`);
    await sleep(pauseMs);
  } else {
    const delayMs = timing.getSocialDelay();
    console.log(`⏳ فاصل عشوائي آمن قبل الإجراء التالي: ${Math.round(delayMs / 1000)} ثانية...`);
    await sleep(delayMs);
  }
}

/**
 * إنشاء مشغّل قياسي لوكيل منصة مستقلة (publish + followUp + discover)
 */
function createSocialAgentRunner({
  platform,
  label,
  discoverIntervalHours = 6,
  publishStep,
  followUpStep,
  discoverStep,
}) {
  const store = createStateStore(platform);

  async function runCycle({ once = false, dryRun = false, discoverOnly = false, skipPublish = false } = {}) {
    loadEnvSafe();
    const templates = loadTemplates();
    const state = store.loadState();
    const ctx = {
      platform,
      label,
      templates,
      state,
      store,
      dryRun,
      once,
      saveState: () => store.saveState(state),
      nextMessage: (cursorKey, sector) => nextTemplateMessage(templates, state, cursorKey, sector),
      formatMessage: (baseText, sector) => formatMessageForPlatform(platform, baseText, sector),
      resolveSectorImage,
      mergeLeads: (incoming) => {
        if (dryRun) {
          const cur = store.loadLeads();
          return { added: 0, total: cur.length, leads: cur };
        }
        const res = mergeDiscoveredLeads(store, incoming);
        exportLeadsSheet(platform, res.leads);
        return res;
      },
      waitAntiBanSlot,
    };

    const summary = { platform, published: 0, replies: 0, discovered: 0 };

    if (!discoverOnly && !skipPublish && typeof publishStep === 'function') {
      summary.published = (await publishStep(ctx)) || 0;
    }

    if (!discoverOnly && typeof followUpStep === 'function') {
      summary.replies = (await followUpStep(ctx)) || 0;
    }

    const lastDisc = state.lastDiscoverAt ? new Date(state.lastDiscoverAt).getTime() : 0;
    const dueDiscover = discoverOnly || !lastDisc || Date.now() - lastDisc >= discoverIntervalHours * 3600000;
    if (dueDiscover && typeof discoverStep === 'function') {
      summary.discovered = (await discoverStep(ctx)) || 0;
      if (!dryRun) {
        state.lastDiscoverAt = new Date().toISOString();
      }
    }

    if (!dryRun) store.saveState(state);
    return summary;
  }

  async function main() {
    loadEnvSafe();
    const once = process.argv.includes('--once');
    const dryRun = process.argv.includes('--dry-run');
    const discoverOnly = process.argv.includes('--discover');

    if (once || dryRun || discoverOnly) {
      const res = await runCycle({ once: true, dryRun, discoverOnly });
      console.log(`✅ [${label}] اكتملت الدورة:`, JSON.stringify(res));
      return res;
    }

    console.log('======================================================');
    console.log(`🤖 تشغيل وكيل ${label} المستقل (${platform})`);
    console.log('⏱️ نافذة النشر: 12:00 ظهراً إلى 01:00 صباحاً');
    console.log('⏳ فاصل عشوائي 2-5 دقائق | استراحة 20-30 دقيقة كل 5 منشورات');
    console.log('======================================================');

    for (;;) {
      if (!timing.isSocialPostingHours()) {
        // أثناء خارج ساعات النشر، نستمر في المتابعة والردود والبحث دون نشر عام
        try {
          await runCycle({ once: false, dryRun: false, discoverOnly: false, skipPublish: true });
        } catch (err) {
          console.error(`⚠️ [${label}] خطأ متابعة خارج ساعات النشر:`, err.message);
        }
        const waitMs = timing.msUntilSocialWindow();
        console.log(`🌙 [${label}] خارج نافذة النشر العام (12 ظ - 1 ص). فحص المتابعة التالي خلال ${Math.min(30, Math.max(1, Math.round(waitMs / 60000)))} دقيقة...`);
        await sleep(Math.min(waitMs, 30 * 60 * 1000));
        continue;
      }

      try {
        await runCycle({ once: false, dryRun: false });
      } catch (err) {
        console.error(`⚠️ [${label}] خطأ في الدورة:`, err.message);
      }

      await sleep(timing.getSocialDelay());
    }
  }

  return { runCycle, main, store };
}

module.exports = {
  ROOT_DIR,
  RUNTIME_DIR,
  EXPORTS_DIR,
  loadEnvSafe,
  loadTemplates,
  resolveSectorImage,
  formatMessageForPlatform,
  createStateStore,
  nextTemplateMessage,
  searchPublicPlatformTargets,
  exportLeadsSheet,
  mergeDiscoveredLeads,
  createSocialAgentRunner,
};
