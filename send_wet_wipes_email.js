// إرسال عرض شركة الزمردة كوزماتيكس إلى شركات الاستيراد المهتمة بمناديل مبللة
// الاستهداف: .runtime/agents/export_importers.json -> شركة إذا وردت في نشاطها "المناديل المبللة" أو "wet wipes" أو في اسمها
const fs = require('fs');
const path = require('path');
const nodemailer = require('nodemailer');

const ROOT = __dirname;
const DRY_RUN = process.argv.includes('--dry-run');

function loadEnv(file) {
    const env = {};
    if (!fs.existsSync(file)) return env;
    for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
        const m = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*)$/);
        if (m) env[m[1]] = m[2].trim();
    }
    return env;
}
const env = loadEnv(path.join(ROOT, '.env'));

// --- اختيار الهدف من ملف البحث ---
const raw = JSON.parse(fs.readFileSync(path.join(ROOT, '.runtime/agents/export_importers.json'), 'utf8'));
const WET_RE = /مبللة|wet.?wipe/i;
const targets = raw.filter(entry => (WET_RE.test(entry.activity || '') || WET_RE.test(entry.name || '')) && entry.email && !entry.email.includes(' '));
if (!targets.length) { console.error('لا توجد شركات مطابقة'); process.exit(1); }

// --- بناء الإيميل ---
const FROM_ADDRESS = env.EMAIL_FROM || env.SMTP_USER || 'a.farag@beautyhealtheg.com';
const FROM_NAME = 'عبد اللطيف فراج - إدارة التوريدات والمبيعات المؤسسية';

function renderEmail(company) {
    const lang = company.language === 'en' ? 'en' : 'ar';
    const subject = lang === 'en'
        ? 'Zomoroda Egypt: Wet Wipes & Private Label supply offer for your import business'
        : 'عرض شركة الزمردة كوزماتيكس: مناديل مبللة وأسعار مصانعية للاستيراد';
    const text = lang === 'en'
        ? `Dear ${company.name},\n\nWe are Zomoroda Egypt (الزمردة كوزماتيكس), a manufacturer and supplier of hygiene products specializing in wipes, detergents and disposable items (Ronza brand).\nWe found that you are an import/distribution company interested in wet wipes. We offer:\n- Factory-direct pricing for bulk import orders\n- Private Label printing (hotels, restaurants, malls)\n- Reliable supply chain with Egypt-based production\n\nPlease contact us to receive our catalog and price list.\n\nBest regards,\n${FROM_NAME}`
        : `السيد / ${company.name} المحترم،\n\nنحن شركة الزمردة كوزماتيكس، المصنعة والمورّدة لمستلزمات النظافة والمناديل (علامة رونزا).\nوجدنا أنك شركة استيراد/توزيع مهتمة بمناديل مبللة. نقدم لكم:\n- أسعار مصانعية مباشرة للطلبات الكبيرة\n- خدمة Private Label (للفنادق والمطاعم والمراكز التجارية)\n- شبكة توريد موثوقة ومصنعة في مصر\n\nيرجى التواصل معنا لتلقي كتالوج الأسعار.\n\nأطيب التحيات،\n${FROM_NAME}`;
    return { subject, text };
}

async function main() {
    if (!env.SMTP_HOST || !env.SMTP_USER || !env.SMTP_PASS) {
        console.error('خطأ: إعدادات SMTP غير مكتملة (SMTP_HOST, SMTP_USER, SMTP_PASS).');
        process.exit(1);
    }
    console.log(`الهدف: ${targets.length} شركة`);
    for (const t of targets) console.log(` - ${t.name} | ${t.email}`);

    if (DRY_RUN) { console.log('DRY RUN: لم يتم الإرسال.'); return; }

    const transporter = nodemailer.createTransport({
        host: env.SMTP_HOST,
        port: Number(env.SMTP_PORT || 465),
        secure: env.SMTP_SECURE ? env.SMTP_SECURE === 'true' : Number(env.SMTP_PORT || 465) === 465,
        auth: { user: env.SMTP_USER, pass: env.SMTP_PASS },
        connectionTimeout: 15000,
        socketTimeout: 20000
    });

    let sent = 0, failed = 0;
    for (const t of targets) {
        const { subject, text } = renderEmail(t);
        try {
            await transporter.sendMail({
                from: `"${FROM_NAME}" <${FROM_ADDRESS}>`,
                to: t.email,
                subject,
                text
            });
            console.log(`✅ تم الإرسال إلى: ${t.email}`);
            sent++;
        } catch (e) {
            console.error(`❌ فشل الإرسال إلى ${t.email}: ${e.message}`);
            failed++;
        }
    }
    console.log(`انتهى. sent=${sent} failed=${failed}`);
}
main().catch(e => { console.error(e); process.exit(1); });
