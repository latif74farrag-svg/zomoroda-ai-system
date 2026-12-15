/**
 * استخراج كل روابط جروبات فيسبوك المنضم إليها دفعة واحدة (قراءة فقط — بدون نشر)
 * --------------------------------------------------------------------------
 * يفتح صفحة «جروباتك» (facebook.com/groups/joins) بالجلسات المسجّلة أصلًا
 * (moms_session للفئة «ماميز» و supply_session للفئة «توريدات»)، يمرّر لأسفل
 * الصفحة حتى نهاية القائمة، ويسحب اسم ورابط كل جروب، ثم يحفظها في:
 *   config/facebook_groups_extracted.json
 *
 * الاستخدام:
 *   node scripts/extract_facebook_groups.js             (الجلساتان معًا)
 *   node scripts/extract_facebook_groups.js --moms      (جلسة الماميز فقط)
 *   node scripts/extract_facebook_groups.js --supply    (جلسة التوريدات فقط)
 *   node scripts/extract_facebook_groups.js --visible   (متصفح مرئي للمراقبة)
 *   node scripts/extract_facebook_groups.js --moms --login  (تسجيل دخول يدوي مرئي لحساب الماميز وحفظ الجلسة)
 *   node scripts/extract_facebook_groups.js --moms --page-id 61596440741975  (التبديل لهوية صفحة ثم الاستخراج من تحتها)
 *   node scripts/extract_facebook_groups.js --merge     (يدمج في config/user_facebook_groups.json بدون تكرار)
 */

const puppeteer = require('puppeteer-core');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const CHROME_PATH = process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const OUTPUT_FILE = path.join(ROOT, 'config', 'facebook_groups_extracted.json');
const REGISTRY_FILE = path.join(ROOT, 'config', 'user_facebook_groups.json');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const getRandomInt = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min;

/** أحدث مجلد جلسة لكل فئة (moms_session* / supply_session*) — الجلسات القديمة المرقّمة تبقى كما هي */
function latestSessionDir(prefix) {
    try {
        const candidates = fs.readdirSync(ROOT)
            .filter((name) => name.startsWith(prefix))
            .map((name) => ({ name, full: path.join(ROOT, name), mtime: fs.statSync(path.join(ROOT, name)).mtimeMs }))
            .filter((c) => fs.statSync(c.full).isDirectory())
            .sort((a, b) => b.mtime - a.mtime);
        if (candidates.length) return candidates[0].full;
    } catch (_) { }
    return path.join(ROOT, prefix);
}

const AUDIENCES = [
    { key: 'moms', label: 'جروبات الماميز', sessionDir: latestSessionDir('moms_session') },
    { key: 'supply', label: 'جروبات التوريدات', sessionDir: latestSessionDir('supply_session') },
];

function extractGroupId(url) {
    const m = String(url || '').match(/facebook\.com\/groups\/(\d+)/i);
    return m ? m[1] : null;
}

/** استخراج روابط الجروبات الظاهرة حاليًا في صفحة «جروباتك» من الـDOM */
async function scrapeVisibleGroups(page) {
    return page.evaluate(() => {
        const results = [];
        const seen = new Set();
        const anchors = Array.from(document.querySelectorAll('a[href*="/groups/"]'));
        for (const a of anchors) {
            const href = a.getAttribute('href') || '';
            const m = href.match(/\/groups\/(\d+)/);
            if (!m) continue;
            const id = m[1];
            if (seen.has(id)) continue;

            let name = (a.innerText || a.textContent || '')
                .replace(/آخر نشاط.*$/u, '')
                .replace(/^غير مقروءة\s*/u, '')
                .trim().replace(/\s+/g, ' ');
            if (!name || name.length < 2) name = (a.getAttribute('aria-label') || '').trim();
            if (!name || name.length < 2) continue;

            seen.add(id);
            results.push({ id, name: name.slice(0, 200), url: `https://www.facebook.com/groups/${id}` });
        }
        return results;
    });
}

async function launchWithSession(sessionDir, headless) {
    if (!fs.existsSync(sessionDir)) throw new Error(`مجلد الجلسة غير موجود: ${sessionDir}`);
    const browser = await puppeteer.launch({
        executablePath: CHROME_PATH,
        userDataDir: sessionDir,
        headless,
        defaultViewport: null,
        args: [
            '--no-sandbox',
            '--disable-setuid-sandbox',
            '--disable-blink-features=AutomationControlled',
            '--disable-notifications',
            '--start-maximized',
        ],
    });
    const pages = await browser.pages();
    const page = pages.length > 0 ? pages[0] : await browser.newPage();
    await page.evaluateOnNewDocument(() => {
        Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
    });
    return { browser, page };
}


async function isLoggedIn(page) {
    const cookies = await page.cookies();
    return cookies.some((c) => c.name === 'c_user');
}

/**
 * التبديل إلى هوية صفحة داخل نفس جلسة الحساب الشخصي:
 * فتح profile.php?id=<pageId> يجعل طلب groups/joins التالي يُعرض تحت هوية الصفحة،
 * فيظهر انضمامات الصفحة (مثل جروبات الماميز) بدل انضمامات الملف الشخصي.
 * تحققنَا تجريبيًا في 2026-12-16 أن هذه الآلية تعمل على الجلسة الحية.
 */
async function switchToPageIdentity(page, pageId) {
    console.log(`🔀 [${pageId}] التبديل إلى هوية الصفحة عبر profile.php?id=${pageId}...`);
    await page.goto(`https://www.facebook.com/profile.php?id=${pageId}`, { waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => {});
    await sleep(5000);
    console.log(`🔀 [${pageId}] الرابط الحالي: ${page.url()}`);
}

/** تجربة جلسات الفئة من الأحدث للأقدم حتى واحدة مسجّلة دخول */
async function extractFromSession(audience, headless, pageId = null) {
    const prefix = audience.key === 'moms' ? 'moms_session' : 'supply_session';
    let candidates = [];
    try {
        candidates = fs.readdirSync(ROOT)
            .filter((name) => name.startsWith(prefix))
            .map((name) => ({ name, full: path.join(ROOT, name), mtime: fs.statSync(path.join(ROOT, name)).mtimeMs }))
            .filter((c) => fs.statSync(c.full).isDirectory())
            .sort((a, b) => b.mtime - a.mtime)
            .map((c) => c.full);
    } catch (_) { }
    if (!candidates.length) candidates = [audience.sessionDir];
    // الجلسة الأساسية (moms_session / supply_session) التي تُحفظ فيها تسجيلات الدخول
    // الجديدة تُجرَّب أولًا دائمًا — قبل أي مجلدات قديمة مرقّمة مهما كان تاريخها.
    const primaryDir = path.join(ROOT, audience.key === 'moms' ? 'moms_session' : 'supply_session');
    candidates = [primaryDir, ...candidates.filter((dir) => dir !== primaryDir)];

    for (const dir of candidates) {
        console.log(`\n🤖 [${audience.label}] تجربة الجلسة: ${dir}`);
        const { browser, page } = await launchWithSession(dir, headless);
        try {
            await page.goto('https://www.facebook.com/groups/joins', { waitUntil: 'domcontentloaded', timeout: 60000 });
            await sleep(5000);
            if (!await isLoggedIn(page)) {
                console.log(`⚠️ [${audience.label}] الجلسة غير مسجّلة دخول — التالي.`);
                await browser.close().catch(() => {});
                continue;
            }
            console.log(`✅ [${audience.label}] الجلسة مسجّلة دخول. الرابط الحالي: ${page.url()}`);
            if (pageId) {
                await switchToPageIdentity(page, pageId);
                await page.goto('https://www.facebook.com/groups/joins', { waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => {});
                await sleep(5000);
                if (!await isLoggedIn(page)) {
                    console.log(`⚠️ [${audience.label}] فقدت الجلسة بعد التبديل للصفحة — التالي.`);
                    await browser.close().catch(() => {});
                    continue;
                }
            }

        const collected = new Map();
        let stallRounds = 0;
        for (let round = 0; round < 80; round++) {
            const visible = await scrapeVisibleGroups(page);
            let added = 0;
            for (const g of visible) {
                if (!collected.has(g.id)) { collected.set(g.id, g); added++; }
            }
            console.log(`   📜 [${audience.label}] جولة ${round + 1}: إجمالي ${collected.size} جروب (+${added} جديد)`);
            if (added === 0) stallRounds++; else stallRounds = 0;
            if (stallRounds >= 3 && round > 4) break;

            await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight)).catch(() => {});
            await sleep(getRandomInt(1800, 3200));
        }
            return Array.from(collected.values());
        } catch (err) {
            console.error(`⚠️ [${audience.label}] فشل أثناء استخراج ${dir}:`, err.message);
        } finally {
            await browser.close().catch(() => {});
        }
    }
    console.log(`⚠️ [${audience.label}] لا توجد جلسة مسجّلة دخول في أي مجلد متاح.`);
    return [];
}

function loadJsonArray(file) {
    if (!fs.existsSync(file)) return [];
    try {
        const data = JSON.parse(fs.readFileSync(file, 'utf8'));
        return Array.isArray(data) ? data : (data.groups || []);
    } catch (_) {
        return [];
    }
}

function mergeIntoRegistry(extractedByAudience) {
    const registry = loadJsonArray(REGISTRY_FILE);
    const existingKeys = new Set();
    for (const g of registry) {
        const id = extractGroupId(g.url) || String(g.id || '');
        if (id) existingKeys.add(id);
    }

    let added = 0;
    const perAudience = { moms: 0, supply: 0 };
    const sectorByAudience = { moms: 'moms', supply: 'hotels' };
    for (const [audienceKey, groups] of Object.entries(extractedByAudience)) {
        for (const g of groups) {
            if (existingKeys.has(g.id)) continue;
            existingKeys.add(g.id);
            registry.push({
                id: g.id,
                name: g.name,
                url: g.url,
                category: audienceKey === 'moms' ? 'moms' : 'supplies',
                sector: sectorByAudience[audienceKey] || 'hotels',
                source: 'extracted:facebook_groups_joins',
                discoveredAt: new Date().toISOString(),
            });
            added++;
            perAudience[audienceKey]++;
        }
    }
    fs.writeFileSync(REGISTRY_FILE, JSON.stringify(registry, null, 2), 'utf8');
    return { added, perAudience, total: registry.length };
}


/**
 * تسجيل دخول يدوي مرئي لفئة واحدة وحفظ الجلسة في مجلدها الأساسي
 * (moms_session أو supply_session) حتى تستخدمها حملات النشر لاحقًا.
 * لا يُطلب أي بيانات اعتماد من الشات: المستخدم يكتبها بنفسه داخل المتصفح.
 */
async function loginAudience(audience, timeoutMinutes = 10) {
    const sessionDir = path.join(ROOT, audience.key === 'moms' ? 'moms_session' : 'supply_session');
    fs.mkdirSync(sessionDir, { recursive: true });
    console.log(`\n🔐 [${audience.label}] فتح المتصفح المرئي لتسجيل الدخول يدويًا...`);
    console.log(`💾 ستُحفظ الجلسة في: ${sessionDir}`);
    console.log(`👤 سجّل دخول بحساب ${audience.label} بنفسك داخل النافذة (لا ترسل كلمات المرور في الشات).`);
    const { browser, page } = await launchWithSession(sessionDir, false);
    const startedAt = Date.now();
    const deadline = startedAt + timeoutMinutes * 60 * 1000;
    try {
        await page.goto('https://www.facebook.com/login', { waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => {});
        while (Date.now() < deadline) {
            if (await isLoggedIn(page)) {
                const cookies = await page.cookies('https://www.facebook.com');
                const cUser = cookies.find((c) => c.name === 'c_user');
                console.log(`✅ [${audience.label}] تم اكتشاف تسجيل الدخول بنجاح (c_user متاح${cUser ? ` — الحساب: ${cUser.value}` : ''}).`);
                await sleep(3000);
                return true;
            }
            await sleep(5000);
        }
        console.error(`⚠️ [${audience.label}] انتهت مهلة تسجيل الدخول (${timeoutMinutes} دقائق).`);
        return false;
    } finally {
        await browser.close().catch(() => {});
    }
}

async function main() {
    const args = process.argv.slice(2);
    const headless = !args.includes('--visible');
    let audiences = AUDIENCES;
    if (args.includes('--moms')) audiences = AUDIENCES.filter((a) => a.key === 'moms');
    if (args.includes('--supply')) audiences = AUDIENCES.filter((a) => a.key === 'supply');

    if (args.includes('--login')) {
        for (const audience of audiences) {
            const ok = await loginAudience(audience);
            if (!ok) process.exitCode = 1;
        }
        return;
    }

    const pageIdIndex = args.indexOf('--page-id');
    const pageId = pageIdIndex >= 0 ? String(args[pageIdIndex + 1] || '').trim() || null : null;
    if (pageId) console.log(`🔀 وضع هوية الصفحة مفعّل: ${pageId} (groups/joins سيُستخرج تحت هوية الصفحة).`);

    const extracted = {};
    for (const audience of audiences) {
        try {
            const groups = await extractFromSession(audience, headless, pageId);
            extracted[audience.key] = groups;
            console.log(`🏁 [${audience.label}] انتهى الاستخراج: ${groups.length} جروب`);
        } catch (err) {
            console.error(`❌ [${audience.label}] فشل الاستخراج:`, err.message);
            extracted[audience.key] = [];
        }
    }

    const payload = {
        extractedAt: new Date().toISOString(),
        pageIdentity: pageId,
        audiences: Object.fromEntries(
            Object.entries(extracted).map(([key, groups]) => [key, {
                count: groups.length,
                groups: groups.map((g) => ({ id: g.id, name: g.name, url: g.url })),
            }])
        ),
    };
    fs.mkdirSync(path.dirname(OUTPUT_FILE), { recursive: true });
    fs.writeFileSync(OUTPUT_FILE, JSON.stringify(payload, null, 2), 'utf8');
    console.log(`\n💾 تم حفظ الناتج في: ${OUTPUT_FILE}`);
    for (const [key, data] of Object.entries(payload.audiences)) {
        console.log(`   - ${key}: ${data.count} جروب`);
    }

    if (args.includes('--merge')) {
        const merged = mergeIntoRegistry(extracted);
        console.log(`🔗 الدمج في ${REGISTRY_FILE}: أُضيف ${merged.added} جروب جديد (moms +${merged.perAudience.moms} / supply +${merged.perAudience.supply}) — الإجمالي الآن ${merged.total}`);
    } else {
        console.log(`ℹ️ للدمج في قائمة النشر أعد التشغيل مع --merge`);
    }
}

if (require.main === module) {
    main().catch((err) => {
        console.error('❌ خطأ فادح:', err.message);
        process.exit(1);
    });
}

module.exports = { extractGroupId, scrapeVisibleGroups, mergeIntoRegistry };
