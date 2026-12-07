/**
 * scripts/agents/instagram_agent.js
 * وكيل الإنستجرام المستقل فقط (zomoroda-instagram)
 * ------------------------------------------------------------------------
 * المهام الحصرية:
 * 1. نشر المنشورات والصور المتوافقة مع قطاعات الشركة على حساب Instagram Business
 * 2. متابعة التعليقات والرد التلقائي بطابع بشري مع الالتزام بعزل القطاعات
 * 3. البحث عن الحسابات والعملاء المستهدفين (الماميز، الشباب والطلبة، الصالونات، الموزعين)
 */

const crypto = require('crypto');
const {
  createSocialAgentRunner,
  searchPublicPlatformTargets,
} = require('../../lib/agents/social-agent-base');
const { buildHumanReply, sendWithHumanDelay } = require('../../lib/marketing/human-social-reply');

const SECTORS = ['moms', 'salons', 'hotels', 'companies'];
const DISCOVERY_QUERIES = [
  { audience: 'الماميز والشغل من المنزل', query: 'site:instagram.com "ماميز" OR "شغل من البيت" مصر' },
  { audience: 'الشباب والطلبة والخريجين', query: 'site:instagram.com "فرص عمل" OR "طلاب الجامعات" مصر' },
  { audience: 'صالونات ومراكز تجميل', query: 'site:instagram.com "صالون تجميل" OR "بيوتي سنتر" القاهرة' },
  { audience: 'مناديل ومنظفات وعطور', query: 'site:instagram.com "معطرات" OR "مناديل" مصر' },
];

function getIgCredentials() {
  const igUserId = process.env.IG_USER_ID;
  const token = process.env.META_PAGE_ACCESS_TOKEN || process.env.FB_PAGE_1_TOKEN;
  const imageUrl = process.env.IG_DEFAULT_IMAGE_URL;
  const version = process.env.FB_GRAPH_VERSION || 'v27.0';
  const appSecret = (process.env.FB_APP_SECRET || '').trim();
  const proof = token && appSecret ? crypto.createHmac('sha256', appSecret).update(token).digest('hex') : undefined;
  return { igUserId, token, imageUrl, version, proof };
}

async function publishStep(ctx) {
  const { igUserId, token, imageUrl, version } = getIgCredentials();
  const sector = SECTORS[ctx.state.todayPostsCount % SECTORS.length];
  const caption = ctx.formatMessage(ctx.nextMessage('ig:main', sector), sector);

  if (ctx.dryRun) {
    console.log(`🧪 [DryRun][Instagram][${sector}]: ${caption.slice(0, 60)}...`);
    return 0;
  }

  if (!igUserId || !token || !imageUrl) {
    console.log('ℹ️ [Instagram] في انتظار ربط IG_USER_ID و IG_DEFAULT_IMAGE_URL في .env لتفعيل النشر المباشر.');
    return 0;
  }

  const createRes = await fetch(`https://graph.facebook.com/${version}/${igUserId}/media`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ image_url: imageUrl, caption, access_token: token }),
    signal: AbortSignal.timeout(20000),
  });
  const created = await createRes.json();
  if (!created.id) {
    console.error('❌ [Instagram] تعذر تجهيز الوسائط:', created.error?.message || 'ig_media_error');
    return 0;
  }

  const pubRes = await fetch(`https://graph.facebook.com/${version}/${igUserId}/media_publish`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ creation_id: created.id, access_token: token }),
    signal: AbortSignal.timeout(20000),
  });
  const published = await pubRes.json();
  if (!published.id) {
    console.error('❌ [Instagram] تعذر النشر:', published.error?.message || 'ig_publish_error');
    return 0;
  }

  console.log(`✅ [Instagram] تم النشر بنجاح (${published.id})`);
  ctx.state.todayPostsCount++;
  ctx.state.publishedToday.push({ platform: 'instagram', sector, postId: published.id, at: new Date().toISOString() });
  ctx.saveState();
  if (!ctx.once) await ctx.waitAntiBanSlot(1);
  return 1;
}

async function followUpStep(ctx) {
  if (ctx.dryRun) return 0;
  const { igUserId, token, version, proof } = getIgCredentials();
  if (!igUserId || !token) return 0;
  if (!Array.isArray(ctx.state.repliedIds)) ctx.state.repliedIds = [];

  let replies = 0;
  const leads = [];
  const proofParam = proof ? `&appsecret_proof=${proof}` : '';
  try {
    const res = await fetch(`https://graph.facebook.com/${version}/${igUserId}/media?fields=id,comments.limit(5){id,text,username}&limit=3&access_token=${encodeURIComponent(token)}${proofParam}`, {
      signal: AbortSignal.timeout(15000),
    });
    const data = await res.json();
    if (!res.ok || data.error) return 0;

    for (const media of data.data || []) {
      for (const comment of media.comments?.data || []) {
        if (!comment.id || ctx.state.repliedIds.includes(comment.id)) continue;
        const replyText = buildHumanReply({
          incomingText: comment.text || '',
          senderName: comment.username || '',
          sector: 'general',
        });

        await sendWithHumanDelay(async () => {
          const r = await fetch(`https://graph.facebook.com/${version}/${comment.id}/replies`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ message: replyText, access_token: token }),
            signal: AbortSignal.timeout(15000),
          });
          const rJson = await r.json();
          if (r.ok && rJson.id) {
            ctx.state.repliedIds.push(comment.id);
            replies++;
            leads.push({
              platform: 'instagram',
              audience: 'متفاعل إنستجرام',
              name: comment.username || comment.id,
              url: `https://www.instagram.com/${comment.username || ''}`,
              source: 'ig_comment',
              status: 'تم الرد',
              discoveredAt: new Date().toISOString(),
            });
            ctx.saveState();
          }
        }, { wait: !ctx.once });
      }
    }
  } catch (err) {
    console.error('⚠️ [Instagram] تعذر فحص التعليقات:', err.message);
  }
  if (leads.length) ctx.mergeLeads(leads);
  return replies;
}

async function discoverStep(ctx) {
  if (ctx.dryRun) return 0;
  const found = [];
  for (const q of DISCOVERY_QUERIES) {
    const hits = await searchPublicPlatformTargets({
      platform: 'instagram',
      audienceTag: q.audience,
      query: q.query,
      urlFilter: /instagram\.com\//i,
      maxResults: 6,
    });
    found.push(...hits);
  }
  const merged = ctx.mergeLeads(found);
  console.log(`🔎 [Instagram Discovery] إجمالي الحسابات المستهدفة: ${merged.total} (جديد: ${merged.added})`);
  return merged.added;
}

const agent = createSocialAgentRunner({
  platform: 'instagram',
  label: 'وكيل الإنستجرام',
  discoverIntervalHours: 6,
  publishStep,
  followUpStep,
  discoverStep,
});

if (require.main === module) {
  agent.main().catch((err) => {
    console.error('❌ [Instagram Agent] خطأ فادح:', err.message);
    process.exit(1);
  });
}

module.exports = { ...agent, publishStep, followUpStep, discoverStep };
