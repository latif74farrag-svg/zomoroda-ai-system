/**
 * scripts/agents/linkedin_agent.js
 * وكيل لينكدإن المستقل فقط (zomoroda-linkedin)
 * ------------------------------------------------------------------------
 * المهام الحصرية (B2B + الشباب والخريجين):
 * 1. نشر منشورات التوريدات والشركات والفنادق وفرص المبيعات على LinkedIn
 * 2. متابعة المنشورات وحصر التفاعلات
 * 3. البحث عن مديري المشتريات، شركات التوريدات، الفنادق، والخريجين المستهدفين في مصر
 */

const {
  createSocialAgentRunner,
  searchPublicPlatformTargets,
} = require('../../lib/agents/social-agent-base');

const B2B_SECTORS = ['hotels', 'companies', 'salons'];
const DISCOVERY_QUERIES = [
  { audience: 'مديري مشتريات الفنادق والمطاعم', query: 'site:linkedin.com/in "Procurement Manager" OR "مدير مشتريات" hotel egypt' },
  { audience: 'شركات التوريدات والتوزيع', query: 'site:linkedin.com/company "توريدات" OR "cosmetics" OR "FMCG" egypt' },
  { audience: 'شباب وخريجين باحثين عن عمل', query: 'site:linkedin.com/in "حديث التخرج" OR "Sales" egypt cosmetics' },
];

async function publishStep(ctx) {
  const token = process.env.LINKEDIN_ACCESS_TOKEN;
  const author = process.env.LINKEDIN_AUTHOR_URN;
  const sector = B2B_SECTORS[ctx.state.todayPostsCount % B2B_SECTORS.length];
  const msg = ctx.formatMessage(ctx.nextMessage('li:main', sector), sector);

  if (ctx.dryRun) {
    console.log(`🧪 [DryRun][LinkedIn][${sector}]: ${msg.slice(0, 60)}...`);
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
  console.log(`✅ [LinkedIn] تم النشر بنجاح (${postId})`);
  ctx.state.todayPostsCount++;
  ctx.state.publishedToday.push({ platform: 'linkedin', sector, postId, at: new Date().toISOString() });
  ctx.saveState();
  if (!ctx.once) await ctx.waitAntiBanSlot(1);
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
  const found = [];
  for (const q of DISCOVERY_QUERIES) {
    const hits = await searchPublicPlatformTargets({
      platform: 'linkedin',
      audienceTag: q.audience,
      query: q.query,
      urlFilter: /linkedin\.com\/(in|company)\//i,
      maxResults: 6,
    });
    found.push(...hits);
  }
  const merged = ctx.mergeLeads(found);
  console.log(`🔎 [LinkedIn Discovery] إجمالي الحسابات والشركات المستهدفة: ${merged.total} (جديد: ${merged.added})`);
  return merged.added;
}

const agent = createSocialAgentRunner({
  platform: 'linkedin',
  label: 'وكيل لينكدإن',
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
