/**
 * scripts/agents/telegram_agent.js
 * وكيل التليجرام المستقل فقط (zomoroda-telegram)
 * ------------------------------------------------------------------------
 * المهام الحصرية:
 * 1. النشر المستمر بالصور والنصوص على قناة تليجرام الرسمية بتدوير القطاعات
 * 2. متابعة الرسائل الواردة للبوت والرد البشري الآلي بالكتالوج/المعلومات المناسبة
 * 3. استبعاد من يطلب الإيقاف وحصر المهتمين + البحث عن القنوات والجروبات المستهدفة
 */

const fs = require('fs');
const {
  createSocialAgentRunner,
  searchPublicPlatformTargets,
} = require('../../lib/agents/social-agent-base');
const { buildHumanReply, sendWithHumanDelay } = require('../../lib/marketing/human-social-reply');
const { isOptOutMessage } = require('../../lib/agents/whatsapp-leads');

const SECTORS = ['moms', 'hotels', 'salons', 'companies'];
const DISCOVERY_QUERIES = [
  { audience: 'قنوات الماميز والعمل من المنزل', query: 'site:t.me "ماميز" OR "شغل من البيت" مصر' },
  { audience: 'قنوات الطلبة والخريجين والشباب', query: 'site:t.me "وظائف طلاب" OR "خريجين" OR "شغل اونلاين" مصر' },
  { audience: 'قنوات الجملة والتوريدات', query: 'site:t.me "توريدات" OR "منظفات جملة" OR "مناديل" مصر' },
];

async function publishStep(ctx) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHANNEL_ID || process.env.TELEGRAM_CHAT_ID;
  const sector = SECTORS[ctx.state.todayPostsCount % SECTORS.length];
  const msg = ctx.formatMessage(ctx.nextMessage('tg:channel', sector), sector);
  const imagePath = ctx.resolveSectorImage(sector);

  if (ctx.dryRun) {
    console.log(`🧪 [DryRun][Telegram][${sector}]${imagePath ? ' +صورة' : ''}: ${msg.slice(0, 60)}...`);
    return 0;
  }

  if (!token || !chatId) {
    console.log('ℹ️ [Telegram] أضف TELEGRAM_BOT_TOKEN و TELEGRAM_CHANNEL_ID في .env');
    return 0;
  }

  let data;
  if (imagePath && msg.length <= 1000) {
    const fd = new FormData();
    fd.append('chat_id', chatId);
    fd.append('caption', msg);
    fd.append('photo', new Blob([fs.readFileSync(imagePath)], { type: 'image/jpeg' }), 'promo.jpg');
    const res = await fetch(`https://api.telegram.org/bot${token}/sendPhoto`, {
      method: 'POST',
      body: fd,
      signal: AbortSignal.timeout(20000),
    });
    data = await res.json();
  } else {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text: msg }),
      signal: AbortSignal.timeout(15000),
    });
    data = await res.json();
  }

  if (!data?.ok) {
    console.error('❌ [Telegram] خطأ في النشر:', data?.description || 'unknown');
    return 0;
  }

  console.log(`✅ [Telegram] تم النشر بنجاح (${data.result?.message_id})`);
  ctx.state.todayPostsCount++;
  ctx.state.publishedToday.push({ platform: 'telegram', sector, messageId: data.result?.message_id, at: new Date().toISOString() });
  ctx.saveState();
  if (!ctx.once) await ctx.waitAntiBanSlot(1);
  return 1;
}

async function followUpStep(ctx) {
  if (ctx.dryRun) return 0;
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) return 0;
  if (!Array.isArray(ctx.state.optedOutChatIds)) ctx.state.optedOutChatIds = [];

  try {
    const offset = Number(ctx.state.updateOffset) || 0;
    const res = await fetch(`https://api.telegram.org/bot${token}/getUpdates?offset=${offset}&limit=20&timeout=2`, {
      signal: AbortSignal.timeout(10000),
    });
    const data = await res.json();
    if (!data?.ok || !Array.isArray(data.result) || data.result.length === 0) {
      return 0;
    }

    let replies = 0;
    const leads = [];
    for (const upd of data.result) {
      ctx.state.updateOffset = Math.max(Number(ctx.state.updateOffset) || 0, upd.update_id + 1);
      const msg = upd.message;
      if (!msg || !msg.text || msg.chat?.type !== 'private') continue;

      const userChatId = String(msg.chat.id);
      if (isOptOutMessage(msg.text)) {
        if (!ctx.state.optedOutChatIds.includes(userChatId)) ctx.state.optedOutChatIds.push(userChatId);
        await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ chat_id: userChatId, text: 'تم إيقاف الرسائل لحضرتك فوراً، نعتذر عن أي إزعاج.' }),
        }).catch(() => {});
        continue;
      }
      if (ctx.state.optedOutChatIds.includes(userChatId)) continue;

      const senderName = [msg.from?.first_name, msg.from?.last_name].filter(Boolean).join(' ') || msg.from?.username || '';
      const replyText = buildHumanReply({
        incomingText: msg.text,
        senderName,
        sector: 'general',
      });

      await sendWithHumanDelay(async () => {
        const r = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ chat_id: userChatId, text: replyText }),
          signal: AbortSignal.timeout(15000),
        });
        const rJson = await r.json();
        if (rJson?.ok) {
          replies++;
          leads.push({
            platform: 'telegram',
            audience: 'محادثة تليجرام خاصة',
            name: senderName || userChatId,
            chatId: userChatId,
            url: msg.from?.username ? `https://t.me/${msg.from.username}` : `tg://${userChatId}`,
            source: 'telegram_dm',
            status: 'تم الرد والمتابعة',
            discoveredAt: new Date().toISOString(),
          });
        }
      }, { wait: !ctx.once });
    }
    if (leads.length) ctx.mergeLeads(leads);
    ctx.saveState();
    return replies;
  } catch (_) {
    return 0;
  }
}

async function discoverStep(ctx) {
  if (ctx.dryRun) return 0;
  const found = [];
  for (const q of DISCOVERY_QUERIES) {
    const hits = await searchPublicPlatformTargets({
      platform: 'telegram',
      audienceTag: q.audience,
      query: q.query,
      urlFilter: /t\.me\//i,
      maxResults: 6,
    });
    found.push(...hits);
  }
  const merged = ctx.mergeLeads(found);
  console.log(`🔎 [Telegram Discovery] إجمالي القنوات والعملاء المستهدفين: ${merged.total} (جديد: ${merged.added})`);
  return merged.added;
}

const agent = createSocialAgentRunner({
  platform: 'telegram',
  label: 'وكيل التليجرام',
  discoverIntervalHours: 6,
  publishStep,
  followUpStep,
  discoverStep,
});

if (require.main === module) {
  agent.main().catch((err) => {
    console.error('❌ [Telegram Agent] خطأ فادح:', err.message);
    process.exit(1);
  });
}

module.exports = { ...agent, publishStep, followUpStep, discoverStep };
