/**
 * scripts/agents/tiktok_agent.js
 * وكيل التيك توك المستقل فقط (zomoroda-tiktok)
 * ------------------------------------------------------------------------
 * المهام الحصرية (الشباب، الطلبة، الخريجين، الماميز، عروض التوفير):
 * 1. تجهيز ونشر محتوى الفيديو/الكابشن عبر TikTok Content API أو حفظ مسودات التصوير اليومية
 * 2. متابعة أداء الحساب والتفاعلات عند تفعيل TIKTOK_ACCESS_TOKEN
 * 3. البحث عن الحسابات وصناع المحتوى والعملاء المستهدفين وحفظهم في exports/tiktok_leads.xlsx
 */

const fs = require('fs');
const path = require('path');
const {
  RUNTIME_DIR,
  createSocialAgentRunner,
  searchPublicPlatformTargets,
} = require('../../lib/agents/social-agent-base');

const SECTORS = ['moms', 'salons', 'companies'];
const DISCOVERY_QUERIES = [
  { audience: 'الماميز وعروض التوفير', query: 'site:tiktok.com "توفير البيت" OR "مناديل" OR "منظفات" مصر' },
  { audience: 'الطلبة والشباب والعمل من المنزل', query: 'site:tiktok.com "شغل اونلاين" OR "شغل للطلبة" مصر' },
  { audience: 'صالونات ومستلزمات عناية', query: 'site:tiktok.com "صالون" OR "عناية بالبشرة" القاهرة' },
];

async function publishStep(ctx) {
  const token = process.env.TIKTOK_ACCESS_TOKEN;
  const videoUrl = process.env.TIKTOK_DEFAULT_VIDEO_URL;
  const sector = SECTORS[ctx.state.todayPostsCount % SECTORS.length];
  const caption = ctx.formatMessage(ctx.nextMessage('tt:main', sector), sector);

  if (ctx.dryRun) {
    console.log(`🧪 [DryRun][TikTok][${sector}]: ${caption.slice(0, 60)}...`);
    return 0;
  }

  // حفظ مسودة كابشن جاهزة للتصوير/الرفع اليومي حتى لو لم تتوفر صلاحية الفيديو بعد
  const draftsPath = path.join(RUNTIME_DIR, 'tiktok_video_drafts.json');
  try {
    const existing = fs.existsSync(draftsPath) ? JSON.parse(fs.readFileSync(draftsPath, 'utf8')) : [];
    const today = new Date().toISOString().slice(0, 10);
    if (!existing.some((d) => d.date === today && d.sector === sector)) {
      existing.push({ date: today, sector, caption, status: token && videoUrl ? 'queued_api' : 'ready_for_video' });
      fs.writeFileSync(draftsPath, JSON.stringify(existing.slice(-60), null, 2), 'utf8');
    }
  } catch (_) {}

  if (!token || !videoUrl) {
    console.log('ℹ️ [TikTok] تم تجهيز كابشن اليوم؛ أضف TIKTOK_ACCESS_TOKEN و TIKTOK_DEFAULT_VIDEO_URL في .env للنشر الآلي المباشر.');
    return 0;
  }

  const res = await fetch('https://open.tiktokapis.com/v2/post/publish/video/init/', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json; charset=UTF-8',
    },
    body: JSON.stringify({
      post_info: { title: caption.slice(0, 150), privacy_level: 'PUBLIC_TO_EVERYONE' },
      source_info: { source: 'PULL_FROM_URL', video_url: videoUrl },
    }),
    signal: AbortSignal.timeout(20000),
  });
  const data = await res.json();
  if (!res.ok || data.error?.code !== 'ok') {
    console.error('❌ [TikTok] تعذر النشر:', data.error?.message || `HTTP ${res.status}`);
    return 0;
  }

  console.log(`✅ [TikTok] تم إرسال الفيديو للنشر (${data.data?.publish_id || 'ok'})`);
  ctx.state.todayPostsCount++;
  ctx.state.publishedToday.push({ platform: 'tiktok', sector, publishId: data.data?.publish_id, at: new Date().toISOString() });
  ctx.saveState();
  if (!ctx.once) await ctx.waitAntiBanSlot(1);
  return 1;
}

async function followUpStep(ctx) {
  if (ctx.dryRun || !process.env.TIKTOK_ACCESS_TOKEN) return 0;
  return 0;
}

async function discoverStep(ctx) {
  if (ctx.dryRun) return 0;
  const found = [];
  for (const q of DISCOVERY_QUERIES) {
    const hits = await searchPublicPlatformTargets({
      platform: 'tiktok',
      audienceTag: q.audience,
      query: q.query,
      urlFilter: /tiktok\.com\/@/i,
      maxResults: 6,
    });
    found.push(...hits);
  }
  const merged = ctx.mergeLeads(found);
  console.log(`🔎 [TikTok Discovery] إجمالي الحسابات المستهدفة: ${merged.total} (جديد: ${merged.added})`);
  return merged.added;
}

const agent = createSocialAgentRunner({
  platform: 'tiktok',
  label: 'وكيل التيك توك',
  discoverIntervalHours: 6,
  publishStep,
  followUpStep,
  discoverStep,
});

if (require.main === module) {
  agent.main().catch((err) => {
    console.error('❌ [TikTok Agent] خطأ فادح:', err.message);
    process.exit(1);
  });
}

module.exports = { ...agent, publishStep, followUpStep, discoverStep };
