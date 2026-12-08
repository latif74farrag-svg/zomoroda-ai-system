/**
 * scripts/agents/email_agent.js
 * وكيل الإيميل المستقل والمخصص (zomoroda-email)
 * ------------------------------------------------------------------------
 * يلتزم بنفس معايير الواتساب بالكامل:
 * - ساعات العمل: الأحد–الخميس (استبعاد الجمعة والسبت والإجازات الرسمية) من ~9 ص إلى ~6 م
 * - السقف اليومي المتدرج: نفس جدول الواتساب (25–65 رسالة/يوم)
 * - الفاصل العشوائي: 2 إلى 5 دقائق بثوانٍ فريدة بين كل إيميل وآخر
 * - استراحة الأمان الإجبارية: 20 إلى 30 دقيقة بعد كل 5 إيميلات
 * - قاعدة الـ 30 يوماً: منع الإرسال المكرر قبل مرور 30 يوماً كاملة
 * - الرسالة الترحيبية + الكتالوج المخصص: 10 صيغ بالعربية + 10 بالإنجليزية للأجانب مع الكتالوج PDF المناسب لقطاع العميل
 */

const fs = require('fs');
const path = require('path');
const XLSX = require('xlsx');
const nodemailer = require('nodemailer');
const exportMod = require('../../lib/agents/export-procurement');

const ROOT_DIR = path.join(__dirname, '..', '..');
const HISTORY_FILE = path.join(ROOT_DIR, 'sent_history.json');
const BLACKLIST_EMAILS_FILE = path.join(ROOT_DIR, 'blacklist_emails.json');
const INTL_LEADS_JSON = path.join(ROOT_DIR, '.runtime', 'agents', 'international_procurement_leads.json');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function loadEnvSafe() {
  try {
    const envPath = path.join(ROOT_DIR, '.env');
    if (fs.existsSync(envPath) && typeof process.loadEnvFile === 'function') {
      process.loadEnvFile(envPath);
    }
  } catch (_) {}
}

function createTransporter() {
  const host = process.env.SMTP_HOST;
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;
  if (!host || !user || !pass) {
    throw new Error('إعدادات SMTP المطلوبة غير مضبوطة (SMTP_HOST, SMTP_USER, SMTP_PASS)');
  }
  const port = Number(process.env.SMTP_PORT || 465);
  const secure = process.env.SMTP_SECURE ? process.env.SMTP_SECURE.toLowerCase() === 'true' : port === 465;
  return nodemailer.createTransport({
    host,
    port,
    secure,
    auth: { user, pass },
    tls: { rejectUnauthorized: true },
  });
}

function loadJsonObject(filePath) {
  try {
    if (fs.existsSync(filePath)) return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (_) {}
  return {};
}

function loadJsonArray(filePath) {
  try {
    if (fs.existsSync(filePath)) {
      const d = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      return Array.isArray(d) ? d : [];
    }
  } catch (_) {}
  return [];
}

function saveHistory(history) {
  fs.writeFileSync(HISTORY_FILE, JSON.stringify(history, null, 2), 'utf8');
}

function getSentCountToday(history) {
  const today = new Date().toISOString().slice(0, 10);
  return Object.values(history).filter((ts) => String(ts || '').startsWith(today)).length;
}

function canSendEmail30Days(email, history, blacklistSet, now = Date.now()) {
  const key = String(email || '').trim().toLowerCase();
  if (!key || !key.includes('@') || blacklistSet.has(key)) return false;

  let prev = history[email] || history[key];
  if (!prev) {
    for (const [k, v] of Object.entries(history)) {
      if (String(k).trim().toLowerCase() === key) {
        prev = v;
        break;
      }
    }
  }
  if (!prev) return true;
  const diffMs = now - new Date(prev).getTime();
  return diffMs >= 30 * 24 * 60 * 60 * 1000;
}

/**
 * استخراج كل الإيميلات المؤهلة من شيتات الإكسل المحلية + العملاء الدوليين المستكشفين
 */
function loadEmailCampaignTargets(rootDir = ROOT_DIR) {
  const targets = [];
  const seen = new Set();

  const pushTarget = (t) => {
    const email = String(t.email || '').trim().toLowerCase();
    if (!email || !email.includes('@') || /\s/.test(email) || seen.has(email)) return;
    seen.add(email);
    targets.push({ ...t, email });
  };

  // 1. شيت إيميلات الفنادق المعتمد
  const hotelsEmailXlsx = path.join(rootDir, 'ايميلات_فنادق_بدون_تكرار.xlsx');
  if (fs.existsSync(hotelsEmailXlsx)) {
    const wb = XLSX.readFile(hotelsEmailXlsx);
    const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]]);
    for (const r of rows) {
      pushTarget({
        email: r['البريد الإلكتروني'] || r.email,
        name: r['اسم المنشأة / الشركة'] || r['اسم الجهة'] || r['الاسم'] || '',
        sector: r['الفئة المستهدفة'] || r['القطاع'] || 'hotels',
        country: 'Egypt',
        region: 'arab',
        source: path.basename(hotelsEmailXlsx),
      });
    }
  }

  // 2. شيت خط السير / الإيميلات الشامل (ترويسة بالصف الرابع أو الأول)
  for (const fname of ['الايميلات _نظافة_وفنادق_ومطاعم_ومستشفيات.xlsx', 'عملاء _ منظفات _ فنادق _ مطاعم _ مستشفيات.xlsx']) {
    const fp = path.join(rootDir, fname);
    if (!fs.existsSync(fp)) continue;
    const wb = XLSX.readFile(fp);
    const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: '' });
    for (const r of rows) {
      const rowText = r.join(' | ');
      const found = rowText.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g);
      if (!found) continue;
      for (const em of found) {
        pushTarget({
          email: em,
          name: String(r[5] || r[11] || '').trim(),
          sector: String(r[4] || r[7] || 'hotels').trim(),
          country: 'Egypt',
          region: 'arab',
          source: fname,
        });
      }
    }
  }

  // 3. العملاء الدوليون المستكشفون (الدول العربية، أفريقيا، أمريكا اللاتينية)
  const intlList = loadJsonArray(path.join(rootDir, '.runtime', 'agents', 'international_procurement_leads.json'));
  for (const item of intlList) {
    if (!item.email) continue;
    pushTarget({
      email: item.email,
      name: item.name,
      sector: item.sector || 'distribution',
      country: item.country || '',
      region: item.region || '',
      language: item.language,
      source: 'international_discovery',
    });
  }

  return targets;
}

function wrapHtmlEmail({ subject, body, language }) {
  const dir = language === 'en' ? 'ltr' : 'rtl';
  const htmlBody = body
    .split('\n')
    .map((line) => (line.trim() ? `<p style="margin:0 0 12px 0;">${line}</p>` : ''))
    .join('');

  const signature = language === 'en'
    ? `<p><strong>Best regards,</strong><br>Abdellatif Farrag<br>Export & Institutional Procurement Division<br><strong>Zomoroda Cosmetics — Egypt</strong><br>📧 a.farag@beautyhealtheg.com</p>`
    : `<p><strong>أطيب التحيات،</strong><br>عبد اللطيف فراج<br>إدارة التصدير والمبيعات المؤسسية<br><strong>شركة الزمردة كوزماتيكس — مصر</strong><br>📧 البريد الإلكتروني: a.farag@beautyhealtheg.com</p>`;

  return `<!DOCTYPE html><html lang="${language}" dir="${dir}"><head><meta charset="UTF-8"><title>${subject}</title></head>
  <body style="font-family:'Segoe UI',Tahoma,sans-serif;line-height:1.8;color:#1e293b;background:#f8fafc;padding:20px;">
  <div style="max-width:650px;margin:0 auto;background:#ffffff;border-radius:10px;padding:28px;border:1px solid #e2e8f0;">
    <div style="border-bottom:2px solid #065f46;padding-bottom:12px;margin-bottom:20px;">
      <h2 style="color:#065f46;margin:0;">${language === 'en' ? 'Zomoroda Cosmetics — Egypt' : 'شركة الزمردة كوزماتيكس'}</h2>
    </div>
    ${htmlBody}
    <div style="margin-top:24px;padding-top:16px;border-top:1px solid #e2e8f0;font-size:14px;color:#475569;">${signature}</div>
  </div></body></html>`;
}

async function runEmailCycle({ once = false, dryRun = false } = {}) {
  loadEnvSafe();
  const targets = loadEmailCampaignTargets();
  const history = loadJsonObject(HISTORY_FILE);
  const blacklist = new Set(loadJsonArray(BLACKLIST_EMAILS_FILE).map((e) => String(e).toLowerCase()));

  console.log(`📧 [وكيل الإيميل المستقل]: إجمالي الإيميلات الفريدة المحملة: ${targets.length}`);
  if (dryRun) {
    const sampleAr = exportMod.buildExportWelcomeMessage({ name: 'فندق الرياض', sector: 'hotels', country: 'Saudi Arabia' }, 0);
    const sampleEn = exportMod.buildExportWelcomeMessage({ name: 'Serena Hotel Nairobi', sector: 'hotels', country: 'Kenya', region: 'africa_non_arab' }, 1);
    console.log('🧪 [DryRun][AR]:', sampleAr.subject, '| PDF:', sampleAr.catalogPdfPath ? path.basename(sampleAr.catalogPdfPath) : 'none');
    console.log('🧪 [DryRun][EN]:', sampleEn.subject, '| PDF:', sampleEn.catalogPdfPath ? path.basename(sampleEn.catalogPdfPath) : 'none');
    return { mode: 'dryRun', totalTargets: targets.length };
  }

  const transporter = createTransporter();
  const senderEmail = process.env.EMAIL_FROM || process.env.SMTP_USER;
  let sentInSession = 0;

  for (let i = 0; i < targets.length; i++) {
    const work = exportMod.isWhatsAppAlignedWorkingHours();
    if (!work.allowed && !once) {
      console.log(`⏳ [وكيل الإيميل]: ${work.reason} — التزاماً بساعات الواتساب.`);
      return { sentInSession, pausedReason: work.reason };
    }

    const profile = work.profile || exportMod.getWhatsAppAlignedProfile();
    const dailyCap = profile ? profile.dailyTargetCap : 25;
    const sentToday = getSentCountToday(history);
    if (sentToday >= dailyCap && !once) {
      console.log(`🛑 [سقف أمان الإيميل]: تم إرسال ${sentToday}/${dailyCap} إيميلات اليوم (نفس سقف الواتساب).`);
      return { sentInSession, reachedDailyCap: true };
    }

    const target = targets[i];
    if (!canSendEmail30Days(target.email, history, blacklist)) {
      continue;
    }

    const msgData = exportMod.buildExportWelcomeMessage(target, sentInSession);
    const attachments = msgData.catalogPdfPath
      ? [{ filename: path.basename(msgData.catalogPdfPath), path: msgData.catalogPdfPath }]
      : [];

    try {
      await transporter.sendMail({
        from: `"عبد اللطيف فراج - الزمردة كوزماتيكس" <${senderEmail}>`,
        to: target.email,
        replyTo: senderEmail,
        subject: msgData.subject,
        text: msgData.body,
        html: wrapHtmlEmail(msgData),
        attachments,
      });

      history[target.email] = new Date().toISOString();
      saveHistory(history);
      sentInSession++;

      console.log(`✅ [إيميل ${sentInSession} | ${getSentCountToday(history)}/${dailyCap} اليوم | ${msgData.language.toUpperCase()}] -> ${target.email} (${target.name || 'بدون اسم'}) | كتالوج: ${attachments[0]?.filename || 'نصي'}`);

      if (once) break;

      const batchSize = profile?.batchSize || 5;
      if (sentInSession % batchSize === 0) {
        const breakMs = exportMod.getAlignedBreakMs(profile);
        console.log(`🛡️ [استراحة أمان الإيميل]: إتمام ${batchSize} إيميلات — راحة ${(breakMs / 60000).toFixed(1)} دقيقة...`);
        await sleep(breakMs);
      } else {
        const delayMs = exportMod.getAlignedDelayMs(profile);
        console.log(`⏳ [فاصل الإيميل]: انتظار ${(delayMs / 1000).toFixed(0)} ثانية قبل الإيميل التالي...`);
        await sleep(delayMs);
      }
    } catch (err) {
      console.error(`⚠️ تعذر الإرسال إلى (${target.email}):`, err.message);
      await sleep(5000);
    }
  }

  return { sentInSession };
}

async function startEmailDaemon() {
  loadEnvSafe();
  console.log('======================================================');
  console.log('📧 تشغيل وكيل الإيميل المستقل (بنفس معايير الواتساب الصارمة)');
  console.log('⏱️ العمل: الأحد–الخميس (9 ص–6 م) | فاصل: 2–5 دق | راحة كل 5 رسائل: 20–30 دق');
  console.log('======================================================');

  for (;;) {
    try {
      const work = exportMod.isWhatsAppAlignedWorkingHours();
      if (!work.allowed) {
        console.log(`🌙 [وكيل الإيميل]: ${work.reason}. الفحص القادم بعد 30 دقيقة...`);
        await sleep(30 * 60 * 1000);
        continue;
      }
      await runEmailCycle({ once: false, dryRun: false });
    } catch (err) {
      console.error('❌ [وكيل الإيميل] خطأ:', err.message);
    }
    await sleep(30 * 60 * 1000);
  }
}

if (require.main === module) {
  const once = process.argv.includes('--once');
  const dryRun = process.argv.includes('--dry-run');
  if (once || dryRun) {
    runEmailCycle({ once: true, dryRun })
      .then((r) => {
        console.log('✅ [وكيل الإيميل] اكتمل الفحص:', JSON.stringify(r));
        process.exit(0);
      })
      .catch((err) => {
        console.error('❌ فشل:', err.message);
        process.exit(1);
      });
  } else {
    startEmailDaemon();
  }
}

module.exports = {
  loadEmailCampaignTargets,
  canSendEmail30Days,
  runEmailCycle,
};
