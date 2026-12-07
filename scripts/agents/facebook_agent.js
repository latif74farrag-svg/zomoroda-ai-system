/**
 * scripts/agents/facebook_agent.js
 * وكيل الفيسبوك المستقل فقط (zomoroda-facebook)
 * ------------------------------------------------------------------------
 * المهام الحصرية:
 * 1. نشر المنشورات المتفق عليها على صفحات فيسبوك المهيأة (مملكة الماميز & Zomrda Store) بالصور المتوافقة
 * 2. المتابعة والرد البشري الآلي على التعليقات والرسائل
 * 3. البحث المستمر عن الجروبات المستهدفة (الماميز، العمل من المنزل، الطلبة والخريجين، التوريدات)
 *    وحفظها في config/discovered_groups_facebook.json + exports/facebook_leads.xlsx
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const {
  ROOT_DIR,
  createSocialAgentRunner,
  searchPublicPlatformTargets,
} = require('../../lib/agents/social-agent-base');
const { publishToPages, getConfiguredPages } = require('../../lib/marketing/auto_publisher');
const { buildHumanReply, sendWithHumanDelay } = require('../../lib/marketing/human-social-reply');
const timing = require('../../utils/timing');

const DISCOVERED_GROUPS_PATH = path.join(ROOT_DIR, 'config', 'discovered_groups_facebook.json');
const PAGE_SECTORS = ['hotels', 'salons', 'companies'];

const GROUP_SEARCH_QUERIES = [
  { audience: 'جروبات الماميز', query: 'site:facebook.com/groups "ماميز" مصر OR القاهرة OR الجيزة' },
  { audience: 'الباحثين عن العمل من المنزل', query: 'site:facebook.com/groups "شغل من البيت" OR "عمل من المنزل" مصر' },
  { audience: 'الطلبة والطالبات وخريجي الجامعات', query: 'site:facebook.com/groups "شغل للطلبة" OR "خريجين" OR "فرص عمل طلاب" مصر' },
  { audience: 'مهتمين بمنتجاتنا والتوريدات', query: 'site:facebook.com/groups "مناديل" OR "منظفات جملة" OR "توريدات فنادق" مصر' },
];

function makeAppSecretProof(token, appSecret) {
  if (!appSecret) return undefined;
  return crypto.createHmac('sha256', appSecret).update(token).digest('hex');
}

function loadExistingSeedGroups() {
  const seeds = [];
  const files = [
    { file: 'facebook_groups_moms.json', audience: 'جروبات الماميز والعمل من المنزل' },
    { file: 'facebook_groups_hotels_supplies.json', audience: 'توريدات الفنادق والشركات' },
    { file: 'groups.json', audience: 'جروبات مجتمعية عامة' },
  ];

  for (const { file, audience } of files) {
    const p = path.join(ROOT_DIR, 'config', file);
    if (!fs.existsSync(p)) continue;
    try {
      const data = JSON.parse(fs.readFileSync(p, 'utf8'));
      const list = Array.isArray(data) ? data : (data.groups || []);
      for (const entry of list) {
        const url = typeof entry === 'string' ? entry : (entry.url || entry.link);
        if (!url || !url.includes('facebook.com')) continue;
        seeds.push({
          platform: 'facebook',
          audience: (typeof entry === 'object' && entry.category) || audience,
          name: (typeof entry === 'object' && entry.name) || url,
          url: url.split('?')[0].replace(/\/+$/, ''),
          source: `seed:${file}`,
          status: 'مُجمّع',
          discoveredAt: new Date().toISOString(),
        });
      }
    } catch (_) {}
  }
  return seeds;
}

async function publishStep(ctx) {
  const pages = getConfiguredPages();
  if (pages.length === 0) {
    console.log('ℹ️ [Facebook] لا توجد صفحات مهيأة في .env');
    return 0;
  }

  let sent = 0;
  for (const page of pages) {
    if (!ctx.once && !timing.isSocialPostingHours()) break;
    const isMoms = page.name.includes('ماميز') || page.pageId === '1563158963537218';
    const sector = isMoms ? 'moms' : PAGE_SECTORS[ctx.state.todayPostsCount % PAGE_SECTORS.length];
    const msg = ctx.formatMessage(ctx.nextMessage(`fb:${page.pageId}`, sector), sector);
    const imagePath = ctx.resolveSectorImage(sector);

    if (ctx.dryRun) {
      console.log(`🧪 [DryRun][Facebook:${page.name}][${sector}]${imagePath ? ' +صورة' : ''}: ${msg.slice(0, 60)}...`);
      continue;
    }

    const res = (await publishToPages({ message: msg, imagePath, targetPageIds: [page.pageId] }))[0];
    if (res?.ok) {
      console.log(`✅ [Facebook:${page.name}] تم النشر (${res.postId})`);
      ctx.state.todayPostsCount++;
      ctx.state.publishedToday.push({ platform: 'facebook', page: page.name, sector, postId: res.postId, at: new Date().toISOString() });
      ctx.saveState();
      sent++;
      if (!ctx.once) await ctx.waitAntiBanSlot(sent);
    } else {
      console.error(`❌ [Facebook:${page.name}] فشل النشر:`, res?.error || 'unknown');
    }
  }
  return sent;
}

async function followUpStep(ctx) {
  if (ctx.dryRun) return 0;
  const pages = getConfiguredPages();
  const version = process.env.FB_GRAPH_VERSION || 'v27.0';
  const appSecret = (process.env.FB_APP_SECRET || '').trim();
  if (!Array.isArray(ctx.state.repliedIds)) ctx.state.repliedIds = [];

  let replies = 0;
  const newLeads = [];

  for (const page of pages) {
    const sector = page.name.includes('ماميز') ? 'moms' : 'general';
    const proof = makeAppSecretProof(page.token, appSecret);
    const proofParam = proof ? `&appsecret_proof=${proof}` : '';
    try {
      const feedUrl = `https://graph.facebook.com/${version}/${page.pageId}/feed?fields=id,comments.limit(5){id,message,from,created_time}&limit=3&access_token=${encodeURIComponent(page.token)}${proofParam}`;
      const res = await fetch(feedUrl, { signal: AbortSignal.timeout(15000) });
      const data = await res.json();
      if (!res.ok || data.error) continue;

      for (const post of data.data || []) {
        for (const comment of post.comments?.data || []) {
          if (!comment.id || ctx.state.repliedIds.includes(comment.id)) continue;
          if (comment.from?.id === page.pageId) continue;

          const replyText = buildHumanReply({
            incomingText: comment.message || '',
            senderName: comment.from?.name || '',
            sector,
          });

          await sendWithHumanDelay(async () => {
            const replyUrl = `https://graph.facebook.com/${version}/${comment.id}/comments`;
            const body = new URLSearchParams({ message: replyText, access_token: page.token });
            if (proof) body.append('appsecret_proof', proof);
            const r = await fetch(replyUrl, { method: 'POST', body, signal: AbortSignal.timeout(15000) });
            const rJson = await r.json();
            if (r.ok && rJson.id) {
              console.log(`💬 [Facebook:${page.name}] تم الرد البشري على ${comment.from?.name || comment.id}`);
              ctx.state.repliedIds.push(comment.id);
              replies++;
              newLeads.push({
                platform: 'facebook',
                audience: `متفاعل (${page.name})`,
                name: comment.from?.name || comment.id,
                url: `https://www.facebook.com/${comment.id}`,
                source: 'page_comment',
                status: 'تم الرد والمتابعة',
                discoveredAt: new Date().toISOString(),
              });
              ctx.saveState();
            }
          }, { wait: !ctx.once });
        }
      }
    } catch (err) {
      console.error(`⚠️ [Facebook] تعذر فحص تعليقات ${page.name}:`, err.message);
    }
  }

  if (newLeads.length) ctx.mergeLeads(newLeads);
  return replies;
}

async function discoverStep(ctx) {
  const allFound = [...loadExistingSeedGroups()];

  if (!ctx.dryRun) {
    for (const q of GROUP_SEARCH_QUERIES) {
      const hits = await searchPublicPlatformTargets({
        platform: 'facebook',
        audienceTag: q.audience,
        query: q.query,
        urlFilter: /facebook\.com\/groups\//i,
        maxResults: 6,
      });
      allFound.push(...hits);
    }
  }

  const merged = ctx.mergeLeads(allFound);
  const groupsOnly = merged.leads.filter((g) => /facebook\.com\/groups\//i.test(g.url || ''));
  if (!ctx.dryRun) {
    fs.writeFileSync(DISCOVERED_GROUPS_PATH, JSON.stringify({
      updatedAt: new Date().toISOString(),
      totalGroups: groupsOnly.length,
      categories: ['جروبات الماميز', 'الباحثين عن العمل من المنزل', 'الطلبة والطالبات وخريجي الجامعات', 'مهتمين بمنتجاتنا والتوريدات'],
      groups: groupsOnly,
    }, null, 2), 'utf8');
  }
  console.log(`🔎 [Facebook Discovery] إجمالي الجروبات/العملاء المصنفين: ${merged.total} (جديد بهذه الدورة: ${merged.added})`);
  return merged.added;
}

const agent = createSocialAgentRunner({
  platform: 'facebook',
  label: 'وكيل الفيسبوك',
  discoverIntervalHours: 6,
  publishStep,
  followUpStep,
  discoverStep,
});

if (require.main === module) {
  agent.main().catch((err) => {
    console.error('❌ [Facebook Agent] خطأ فادح:', err.message);
    process.exit(1);
  });
}

module.exports = { ...agent, publishStep, followUpStep, discoverStep, GROUP_SEARCH_QUERIES };
