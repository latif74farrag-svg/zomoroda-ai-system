// scripts/run_social_campaign.js
// محرك الحملة اليومية الآلية لكل منصات السوشيال ميديا (فيسبوك، إنستجرام، تيليجرام، لينكدإن، تيك توك)
// - لا يقترب من الواتساب نهائياً (واتساب يعمل في خدمته المستقلة).
// - يعمل يومياً تلقائياً من 12:00 ظهراً حتى 01:00 صباحاً.
// - فاصل عشوائي 2-5 دقائق بالثواني بين كل منشور/رسالة.
// - استراحة إلزامية 20-30 دقيقة بعد كل 5 منشورات.
// - ردود آلية بطابع بشري وتأخير 1-5 دق (عمل) / 2-8 دق (خارج العمل).

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

try {
  if (typeof process.loadEnvFile === 'function') {
    process.loadEnvFile(path.join(__dirname, '..', '.env'));
  }
} catch (_) {}

const timing = require('../utils/timing');
const { publishToPages, getConfiguredPages } = require('../lib/marketing/auto_publisher');
const { buildHumanReply, sendWithHumanDelay } = require('../lib/marketing/human-social-reply');

const TEMPLATES_PATH = path.join(__dirname, '..', 'config', 'social_templates.json');
const STATE_PATH = path.join(__dirname, '..', 'social_campaign_state.json');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

const SOCIAL_PLATFORMS = ['facebook', 'instagram', 'telegram', 'linkedin', 'tiktok'];
const SECTORS = ['moms', 'hotels', 'salons', 'companies'];

function loadTemplates() {
  return JSON.parse(fs.readFileSync(TEMPLATES_PATH, 'utf8'));
}

function loadState() {
  const today = new Date().toISOString().slice(0, 10);
  try {
    if (fs.existsSync(STATE_PATH)) {
      const state = JSON.parse(fs.readFileSync(STATE_PATH, 'utf8'));
      if (state.date !== today) {
        state.date = today;
        state.todayPostsCount = 0;
        state.publishedToday = [];
      }
      return state;
    }
  } catch (_) {}
  return {
    date: today,
    todayPostsCount: 0,
    publishedToday: [],
    cursors: {},
    repliedCommentIds: [],
  };
}

function saveState(state) {
  try {
    if (state.repliedCommentIds.length > 500) {
      state.repliedCommentIds = state.repliedCommentIds.slice(-500);
    }
    fs.writeFileSync(STATE_PATH, JSON.stringify(state, null, 2), 'utf8');
  } catch (err) {
    console.error('⚠️ تعذر حفظ حالة الحملة:', err.message);
  }
}

function formatForPlatform(platform, baseText, sector) {
  const tags = {
    moms: '#الزمردة_كوزماتيكس #شغل_من_البيت #رونزا #ماميز',
    hotels: '#الزمردة_للتوريدات #توريدات_فنادق #PrivateLabel #مطاعم',
    salons: '#الزمردة #صالونات_تجميل #سبا #معطرات',
    companies: '#توريدات_شركات #الزمردة_كوزماتيكس #نظافة_مؤسسية',
  };
  if (platform === 'instagram' || platform === 'tiktok') {
    return `${baseText}\n\n${tags[sector] || '#الزمردة_كوزماتيكس'}`;
  }
  if (platform === 'linkedin') {
    return `${baseText}\n\n${tags[sector] || '#ZomorodaCosmetics'} #B2B`;
  }
  return baseText;
}

function nextMessageForKey(templates, state, key, sector) {
  const pool = templates[sector] || templates.moms;
  const idx = (state.cursors[key] || 0) % pool.length;
  state.cursors[key] = (idx + 1) % pool.length;
  return pool[idx];
}

function makeAppSecretProof(token, appSecret) {
  if (!appSecret) return undefined;
  return crypto.createHmac('sha256', appSecret).update(token).digest('hex');
}

async function postToTelegram(text) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHANNEL_ID || process.env.TELEGRAM_CHAT_ID;
  if (!token || !chatId) return { ok: false, skipped: true, reason: 'missing_credentials' };
  const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: chatId, text }),
  });
  const data = await res.json();
  return data.ok ? { ok: true, id: data.result?.message_id } : { ok: false, error: data.description };
}

async function postToInstagram(text) {
  const igUserId = process.env.IG_USER_ID;
  const token = process.env.META_PAGE_ACCESS_TOKEN || process.env.FB_PAGE_1_TOKEN;
  const imageUrl = process.env.IG_DEFAULT_IMAGE_URL;
  if (!igUserId || !token || !imageUrl) {
    return { ok: false, skipped: true, reason: 'missing_credentials_or_image' };
  }
  const version = process.env.FB_GRAPH_VERSION || 'v21.0';
  const createRes = await fetch(`https://graph.facebook.com/${version}/${igUserId}/media`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ image_url: imageUrl, caption: text, access_token: token }),
  });
  const created = await createRes.json();
  if (!created.id) return { ok: false, error: created.error?.message || 'ig_media_error' };
  const pubRes = await fetch(`https://graph.facebook.com/${version}/${igUserId}/media_publish`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ creation_id: created.id, access_token: token }),
  });
  const published = await pubRes.json();
  return published.id ? { ok: true, id: published.id } : { ok: false, error: published.error?.message };
}

async function postToLinkedIn(text) {
  const token = process.env.LINKEDIN_ACCESS_TOKEN;
  const author = process.env.LINKEDIN_AUTHOR_URN;
  if (!token || !author) return { ok: false, skipped: true, reason: 'missing_credentials' };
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
          shareCommentary: { text },
          shareMediaCategory: 'NONE',
        },
      },
      visibility: { 'com.linkedin.ugc.MemberNetworkVisibility': 'PUBLIC' },
    }),
  });
  return res.ok ? { ok: true, id: res.headers.get('x-restli-id') || 'ok' } : { ok: false, error: `HTTP ${res.status}` };
}

async function postToTikTok(text) {
  const token = process.env.TIKTOK_ACCESS_TOKEN;
  if (!token) return { ok: false, skipped: true, reason: 'missing_credentials' };
  return { ok: false, skipped: true, reason: 'tiktok_requires_video_payload' };
}

/**
 * فحص تعليقات صفحات فيسبوك الحديثة والرد عليها بطابع بشري وتأخير زمني طبيعي.
 */
async function replyToFacebookComments(state, { wait = true } = {}) {
  const pages = getConfiguredPages();
  const version = process.env.FB_GRAPH_VERSION || 'v21.0';
  const appSecret = (process.env.FB_APP_SECRET || '').trim();

  for (const page of pages) {
    const sector = page.name.includes('ماميز') ? 'moms' : 'general';
    const proof = makeAppSecretProof(page.token, appSecret);
    const proofParam = proof ? `&appsecret_proof=${proof}` : '';
    try {
      const feedUrl = `https://graph.facebook.com/${version}/${page.pageId}/feed?fields=id,comments.limit(5){id,message,from,created_time}&limit=3&access_token=${encodeURIComponent(page.token)}${proofParam}`;
      const res = await fetch(feedUrl);
      const data = await res.json();
      if (!res.ok || data.error) continue;

      for (const post of data.data || []) {
        for (const comment of post.comments?.data || []) {
          if (!comment.id || state.repliedCommentIds.includes(comment.id)) continue;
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
            const r = await fetch(replyUrl, { method: 'POST', body });
            const rJson = await r.json();
            if (r.ok && rJson.id) {
              console.log(`💬 [${page.name}] تم الرد البشري على تعليق ${comment.from?.name || comment.id}`);
              state.repliedCommentIds.push(comment.id);
              saveState(state);
            }
          }, { wait });
        }
      }
    } catch (err) {
      console.error(`⚠️ تعذر فحص تعليقات ${page.name}:`, err.message);
    }
  }
}

async function waitAntiBanSlot(sentInSession) {
  const breakAfter = timing.config.SOCIAL.BREAK_AFTER;
  if (sentInSession > 0 && sentInSession % breakAfter === 0) {
    const pauseMs = timing.getSocialBatchPause();
    console.log(`⏸️ استراحة أمان بعد ${breakAfter} منشورات: انتظار ${Math.round(pauseMs / 60000)} دقيقة (${Math.round(pauseMs / 1000)} ث)...`);
    await sleep(pauseMs);
  } else {
    const delayMs = timing.getSocialDelay();
    console.log(`⏳ فاصل زمني عشوائي قبل المنشور التالي: ${Math.round(delayMs / 1000)} ثانية...`);
    await sleep(delayMs);
  }
}

async function runSocialCycle({ once = false, dryRun = false } = {}) {
  const templates = loadTemplates();
  const state = loadState();
  let sentThisRun = 0;

  // 1. النشر على صفحات فيسبوك المهيأة
  const fbPages = getConfiguredPages();
  for (const page of fbPages) {
    if (!once && !timing.isSocialPostingHours()) break;
    const isMoms = page.name.includes('ماميز') || page.pageId === '1563158963537218';
    const sector = isMoms ? 'moms' : SECTORS[(state.todayPostsCount % 3) + 1]; // hotels/salons/companies
    const msg = formatForPlatform('facebook', nextMessageForKey(templates, state, `fb:${page.pageId}`, sector), sector);

    if (dryRun) {
      console.log(`🧪 [DryRun][Facebook:${page.name}][${sector}]: ${msg.slice(0, 60)}...`);
    } else {
      const results = await publishToPages({ message: msg, targetPageIds: [page.pageId] });
      const res = results[0];
      if (res?.ok) {
        console.log(`✅ [Facebook:${page.name}] تم النشر (${res.postId})`);
        state.todayPostsCount++;
        state.publishedToday.push({ platform: 'facebook', page: page.name, sector, at: new Date().toISOString() });
        saveState(state);
        sentThisRun++;
        if (!once) await waitAntiBanSlot(sentThisRun);
      } else {
        console.error(`❌ [Facebook:${page.name}] فشل:`, res?.error || 'unknown');
      }
    }
  }

  // 2. بقية منصات السوشيال ميديا (إنستجرام، تيليجرام، لينكدإن، تيك توك)
  const otherPublishers = {
    instagram: postToInstagram,
    telegram: postToTelegram,
    linkedin: postToLinkedIn,
    tiktok: postToTikTok,
  };

  for (const platform of SOCIAL_PLATFORMS.filter(p => p !== 'facebook')) {
    if (!once && !timing.isSocialPostingHours()) break;
    const sector = SECTORS[state.todayPostsCount % SECTORS.length];
    const msg = formatForPlatform(platform, nextMessageForKey(templates, state, platform, sector), sector);

    if (dryRun) {
      console.log(`🧪 [DryRun][${platform}][${sector}]: ${msg.slice(0, 60)}...`);
      continue;
    }

    const res = await otherPublishers[platform](msg);
    if (res.ok) {
      console.log(`✅ [${platform}] تم النشر بنجاح (${res.id})`);
      state.todayPostsCount++;
      state.publishedToday.push({ platform, sector, at: new Date().toISOString() });
      saveState(state);
      sentThisRun++;
      if (!once) await waitAntiBanSlot(sentThisRun);
    } else if (res.skipped) {
      console.log(`ℹ️ [${platform}] غير مفعّل بعد (${res.reason}) — أضف بياناته في .env لتفعيله تلقائياً.`);
    } else {
      console.error(`❌ [${platform}] خطأ:`, res.error);
    }
  }

  // 3. الرد البشري على التعليقات الجديدة في صفحات فيسبوك
  if (!dryRun) {
    await replyToFacebookComments(state, { wait: !once });
  }
}

async function startDailyDaemon() {
  console.log('======================================================');
  console.log('🚀 تشغيل حملة السوشيال ميديا اليومية التلقائية (بدون واتساب)');
  console.log('⏱️ نافذة النشر: 12:00 ظهراً إلى 01:00 صباحاً');
  console.log('⏳ الفاصل بين المنشورات: 2-5 دقائق عشوائياً بالثواني');
  console.log('☕ استراحة بعد كل 5 منشورات: 20-30 دقيقة');
  console.log('💬 الرد الآلي البشري: 1-5 دق (عمل) / 2-8 دق (خارج العمل)');
  console.log('======================================================');

  for (;;) {
    if (!timing.isSocialPostingHours()) {
      const waitMs = timing.msUntilSocialWindow();
      const mins = Math.max(1, Math.round(waitMs / 60000));
      console.log(`🌙 خارج ساعات نشر السوشيال (12:00 ظ - 01:00 ص). انتظار ${mins} دقيقة حتى بداية النافذة...`);
      await sleep(Math.min(waitMs, 30 * 60 * 1000));
      continue;
    }

    try {
      await runSocialCycle({ once: false, dryRun: false });
    } catch (err) {
      console.error('⚠️ خطأ في دورة الحملة:', err.message);
    }

    // استراحة قصيرة قبل إعادة فحص التعليقات والدورة التالية
    await sleep(timing.getSocialDelay());
  }
}

if (require.main === module) {
  const once = process.argv.includes('--once');
  const dryRun = process.argv.includes('--dry-run');
  if (once || dryRun) {
    runSocialCycle({ once: true, dryRun })
      .then(() => {
        console.log('✅ اكتملت دورة السوشيال ميديا.');
        process.exit(0);
      })
      .catch(err => {
        console.error('❌ فشل:', err.message);
        process.exit(1);
      });
  } else {
    startDailyDaemon();
  }
}

module.exports = { runSocialCycle, formatForPlatform, loadTemplates };
