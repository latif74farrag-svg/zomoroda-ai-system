/**
 * scripts/agents/linkedin_agent.js
 * وكيل لينكدإن والتصدير الدولي المستقل (zomoroda-linkedin)
 * ------------------------------------------------------------------------
 * المهام الحصرية (B2B + مديري المشتريات والموزعين والمستوردين دولياً):
 * 1. نشر منشورات بالـ 10 صيغ الترحيبية (عربي + إنجليزي) الموجهة لمديري المشتريات للفنادق والمطاعم
 *    وشركات التوزيع والتصدير والمستوردين (صناعة من 1 إلى 160 منديل مبلل، Private Label، تصدير +20 دولة)
 * 2. الالتزام بنفس معايير الواتساب في العدد اليومي والفواصل العشوائية والاستراحات
 * 3. البحث عن الفنادق والمطاعم والموزعين في الدول العربية وأفريقيا وأمريكا اللاتينية
 *    وتصديرها إلى exports/international_procurement_leads.xlsx ليتولى وكيل الإيميل مراسلتهم مباشرة بالكتالوج المخصص
 */

const fs = require('fs');
const path = require('path');
const {
  ROOT_DIR,
  RUNTIME_DIR,
  createSocialAgentRunner,
} = require('../../lib/agents/social-agent-base');
const exportMod = require('../../lib/agents/export-procurement');

const INTL_LEADS_JSON = path.join(RUNTIME_DIR, 'international_procurement_leads.json');
const INTL_LEADS_XLSX = path.join(ROOT_DIR, 'exports', 'international_procurement_leads.xlsx');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const LINKEDIN_TARGETS = [
  { name: 'Hospitality & Hotel Procurement Teams (Arab World)', sector: 'hotels', country: 'Saudi Arabia', region: 'arab', language: 'ar' },
  { name: 'Global Hospitality & Hotel Purchasing Directors', sector: 'hotels', country: 'Kenya', region: 'africa_non_arab', language: 'en' },
  { name: 'شركات التوزيع والمستوردين في الدول العربية', sector: 'distribution', country: 'UAE', region: 'arab', language: 'ar' },
  { name: 'FMCG Distributors & Importers (Africa & Latin America)', sector: 'distribution', country: 'Brazil', region: 'latin_america', language: 'en' },
  { name: 'سلاسل المطاعم والكافيهات والتجهيزات الفندقية', sector: 'restaurants', country: 'Qatar', region: 'arab', language: 'ar' },
];

async function publishStep(ctx) {
  const token = process.env.LINKEDIN_ACCESS_TOKEN;
  const author = process.env.LINKEDIN_AUTHOR_URN;
  const profile = exportMod.getWhatsAppAlignedProfile();
  const dailyCap = profile?.dailyTargetCap || 25;

  const targetMeta = LINKEDIN_TARGETS[ctx.state.todayPostsCount % LINKEDIN_TARGETS.length];
  const generated = exportMod.buildExportWelcomeMessage(targetMeta, ctx.state.todayPostsCount);
  const hashtags = generated.language === 'en'
    ? '\n\n#PrivateLabel #WetWipes #OEMManufacturing #HotelSupplies #Distributors #Export #ZomorodaCosmetics'
    : '\n\n#تصدير #برايفت_ليبل #توريدات_فنادق #مناديل_مبللة #شركات_توزيع #الزمردة_كوزماتيكس';
  const msg = `${generated.body}${hashtags}`;

  if (ctx.dryRun) {
    console.log(`🧪 [DryRun][LinkedIn][${generated.language.toUpperCase()}][${generated.sectorKey}]: ${msg.slice(0, 70)}...`);
    return 0;
  }

  if (ctx.state.todayPostsCount >= dailyCap && !ctx.once) {
    console.log(`🛑 [LinkedIn] تم بلوغ السقف اليومي المعتمد (${ctx.state.todayPostsCount}/${dailyCap}).`);
    return 0;
  }

  if (!token || !author) {
    console.log('ℹ️ [LinkedIn] في انتظار إضافة LINKEDIN_ACCESS_TOKEN و LINKEDIN_AUTHOR_URN في .env');
    return 0;
  }

  const res = await fetch('https://api.linkedin.com/v2/ugcPosts', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'X-Restli-Protocol-Version': '2.0.0',
    },
    body: JSON.stringify({
      author,
      lifecycleState: 'PUBLISHED',
      specificContent: {
        'com.linkedin.ugc.ShareContent': {
          shareCommentary: { text: msg },
          shareMediaCategory: 'NONE',
        },
      },
      visibility: { 'com.linkedin.ugc.MemberNetworkVisibility': 'PUBLIC' },
    }),
    signal: AbortSignal.timeout(15000),
  });

  if (!res.ok) {
    console.error(`❌ [LinkedIn] تعذر النشر (HTTP ${res.status})`);
    return 0;
  }

  const postId = res.headers.get('x-restli-id') || 'published';
  console.log(`✅ [LinkedIn][${generated.language.toUpperCase()}] تم النشر (${postId}) — (${ctx.state.todayPostsCount + 1}/${dailyCap})`);
  ctx.state.todayPostsCount++;
  ctx.state.publishedToday.push({ platform: 'linkedin', language: generated.language, sector: generated.sectorKey, postId, at: new Date().toISOString() });
  ctx.saveState();

  if (!ctx.once) {
    const batchSize = profile?.batchSize || 5;
    if (ctx.state.todayPostsCount > 0 && ctx.state.todayPostsCount % batchSize === 0) {
      const breakMs = exportMod.getAlignedBreakMs(profile);
      console.log(`🛡️ [استراحة أمان LinkedIn]: إتمام ${batchSize} منشورات — راحة ${(breakMs / 60000).toFixed(1)} دقيقة...`);
      await sleep(breakMs);
    } else {
      const delayMs = exportMod.getAlignedDelayMs(profile);
      console.log(`⏳ [فاصل LinkedIn الآمن]: انتظار ${Math.round(delayMs / 1000)} ثانية...`);
      await sleep(delayMs);
    }
  }
  return 1;
}

async function followUpStep(ctx) {
  if (ctx.dryRun) return 0;
  const token = process.env.LINKEDIN_ACCESS_TOKEN;
  const author = process.env.LINKEDIN_AUTHOR_URN;
  if (!token || !author) return 0;

  try {
    const res = await fetch(`https://api.linkedin.com/v2/ugcPosts?q=authors&authors=List(${encodeURIComponent(author)})&count=5`, {
      headers: { Authorization: `Bearer ${token}`, 'X-Restli-Protocol-Version': '2.0.0' },
      signal: AbortSignal.timeout(15000),
    });
    if (res.ok) {
      const data = await res.json();
      console.log(`🔎 [LinkedIn Follow-up] تمت متابعة آخر ${data?.elements?.length || 0} منشورات.`);
    }
  } catch (_) {}
  return 0;
}

async function discoverStep(ctx) {
  if (ctx.dryRun) return 0;
  const found = await exportMod.discoverInternationalTargets({ limitPerMarket: 4 });

  let existing = [];
  try {
    if (fs.existsSync(INTL_LEADS_JSON)) existing = JSON.parse(fs.readFileSync(INTL_LEADS_JSON, 'utf8'));
  } catch (_) {}

  const byKey = new Map();
  for (const item of existing) {
    const k = (item.email || item.website || `${item.name}:${item.country}`).toLowerCase();
    byKey.set(k, item);
  }
  let addedIntl = 0;
  for (const item of found) {
    const k = (item.email || item.website || `${item.name}:${item.country}`).toLowerCase();
    if (!byKey.has(k)) {
      byKey.set(k, item);
      addedIntl++;
    }
  }
  const allIntl = Array.from(byKey.values());
  fs.mkdirSync(path.dirname(INTL_LEADS_JSON), { recursive: true });
  fs.writeFileSync(INTL_LEADS_JSON, JSON.stringify(allIntl, null, 2), 'utf8');
  exportMod.exportInternationalLeadsSheet(allIntl, INTL_LEADS_XLSX);

  ctx.mergeLeads(allIntl.map((l) => ({
    platform: 'linkedin',
    audience: `${l.region} - ${l.country} (${l.sector})`,
    name: `${l.name} (${l.role})`,
    url: l.website || l.email || `${l.name} (${l.country})`,
    source: l.source,
    status: l.email ? 'جاهز لمراسلة الإيميل' : 'مكتشف',
    discoveredAt: l.discoveredAt,
  })));

  console.log(`🌍 [International Discovery] تم حفظ ${allIntl.length} جهة دولية (جديد: ${addedIntl}) في ${path.basename(INTL_LEADS_XLSX)}`);
  return addedIntl;
}

const agent = createSocialAgentRunner({
  platform: 'linkedin',
  label: 'لينكدإن والتصدير الدولي',
  discoverIntervalHours: 6,
  publishStep,
  followUpStep,
  discoverStep,
});

if (require.main === module) {
  agent.main().catch((err) => {
    console.error('❌ [LinkedIn Agent] خطأ فادح:', err.message);
    process.exit(1);
  });
}

module.exports = { ...agent, publishStep, followUpStep, discoverStep };
