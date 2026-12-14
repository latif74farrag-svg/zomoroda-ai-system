const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const XLSX = require('xlsx');

const whatsappLeads = require('../lib/agents/whatsapp-leads');
const socialBase = require('../lib/agents/social-agent-base');
const facebookAgent = require('../scripts/agents/facebook_agent');
const instagramAgent = require('../scripts/agents/instagram_agent');
const telegramAgent = require('../scripts/agents/telegram_agent');
const linkedinAgent = require('../scripts/agents/linkedin_agent');
const tiktokAgent = require('../scripts/agents/tiktok_agent');
const exportMod = require('../lib/agents/export-procurement');
const emailAgent = require('../scripts/agents/email_agent');

test('whatsapp-leads distinguishes positive interest, opt-out, and third-party auto-replies', () => {
  assert.equal(whatsappLeads.isPositiveInterestMessage('كتالوج'), true);
  assert.equal(whatsappLeads.isPositiveInterestMessage('ممكن الكتالوج والأسعار لو سمحت'), true);
  assert.equal(whatsappLeads.isPositiveInterestMessage('مهتم جدا عايز اعرف التفاصيل'), true);
  assert.equal(whatsappLeads.isPositiveInterestMessage('صباح الخير'), false);
  assert.equal(whatsappLeads.isPositiveInterestMessage('أهلاً بحضرتك في Baya Store\nشكرًا لتواصلك معنا'), false);

  assert.equal(whatsappLeads.isOptOutMessage('إيقاف'), true);
  assert.equal(whatsappLeads.isOptOutMessage('من فضلك وقف الرسايل مش مهتم'), true);
  assert.equal(whatsappLeads.isPositiveInterestMessage('إيقاف'), false);
});

test('exportInterestedLeadsToExcel aggregates interested leads and excludes opted-out numbers', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zomoroda-wa-leads-'));
  const contactedFile = path.join(tmpDir, 'contacted.json');
  const inboundFile = path.join(tmpDir, 'inbound.json');
  const interestedFile = path.join(tmpDir, 'interested.json');
  const blacklistFile = path.join(tmpDir, 'blacklist.json');
  const outputXlsxPath = path.join(tmpDir, 'interested.xlsx');

  fs.writeFileSync(contactedFile, JSON.stringify([
    { chatId: '201001112233@c.us', name: 'فندق النيل', sector: 'فنادق', lastSentDate: '2026-12-07T10:00:00.000Z' },
    { chatId: '201112223344@c.us', name: 'مطعم النخيل', sector: 'مطاعم', lastSentDate: '2026-12-07T10:05:00.000Z' },
  ]));
  fs.writeFileSync(inboundFile, JSON.stringify([
    { from: '201001112233@c.us', text: 'ممكن الكتالوج لو سمحت', timestamp: '2026-12-07T11:00:00.000Z' },
    { from: '201112223344@c.us', text: 'كتالوج', timestamp: '2026-12-07T11:05:00.000Z' },
    { from: '201112223344@c.us', text: 'ايقاف', timestamp: '2026-12-07T11:10:00.000Z' },
  ]));
  fs.writeFileSync(interestedFile, JSON.stringify([
    { chatId: '201112223344@c.us', name: 'مطعم النخيل', lastReply: 'كتالوج' },
  ]));
  fs.writeFileSync(blacklistFile, JSON.stringify([]));

  const res = whatsappLeads.exportInterestedLeadsToExcel({
    contactedFile,
    inboundFile,
    interestedFile,
    blacklistFile,
    outputXlsxPath,
  });

  assert.equal(res.count, 1);
  assert.equal(res.leads[0].chatId, '201001112233@c.us');
  assert.equal(res.leads[0].phone, '01001112233');
  assert.ok(fs.existsSync(outputXlsxPath));

  const wb = XLSX.readFile(outputXlsxPath);
  const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0]['الاسم / الجهة'], 'فندق النيل');
  assert.equal(rows[0]['رقم الهاتف'], '01001112233');

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('searchPublicPlatformTargets extracts real matching platform URLs only', async () => {
  const mockHtml = `
    <a class="result__a" href="https://duckduckgo.com/l/?uddg=${encodeURIComponent('https://www.facebook.com/groups/moms123/?ref=share')}">جروب ماميز القاهرة</a>
    <a class="result__a" href="https://example.com/unrelated">غير مرتبط</a>
    <a class="result__a" href="https://www.facebook.com/groups/students456/">فرص عمل للطلبة والخريجين</a>
  `;
  const results = await socialBase.searchPublicPlatformTargets({
    platform: 'facebook',
    audienceTag: 'جروبات الماميز',
    query: 'test',
    urlFilter: /facebook\.com\/groups\//i,
    fetcher: async () => ({ ok: true, text: async () => mockHtml }),
  });

  assert.equal(results.length, 2);
  assert.equal(results[0].url, 'https://www.facebook.com/groups/moms123');
  assert.equal(results[1].url, 'https://www.facebook.com/groups/students456');
});

test('all five dedicated social platform agents execute clean dry-run cycles independently', async () => {
  for (const agent of [facebookAgent, instagramAgent, telegramAgent, linkedinAgent, tiktokAgent]) {
    const res = await agent.runCycle({ once: true, dryRun: true });
    assert.ok(res && typeof res.platform === 'string');
  }
  assert.ok(facebookAgent.GROUP_SEARCH_QUERIES.some((q) => q.audience.includes('الماميز')));
  assert.ok(facebookAgent.GROUP_SEARCH_QUERIES.some((q) => q.audience.includes('الطلبة')));
  assert.ok(facebookAgent.GROUP_SEARCH_QUERIES.some((q) => q.audience.includes('العمل من المنزل')));
});

test('whatsapp-leads extracts targets from new multi-header customer sheet and normalizes spaced Salon numbers', () => {
  const { allTargets, fileStats } = whatsappLeads.loadCampaignTargets();
  assert.ok(fileStats.some((s) => s.file.includes('عملاء _ منظفات')), 'expected new customer Excel to load');
  assert.ok(allTargets.length >= 600, `expected >= 600 unique targets, got ${allTargets.length}`);
  assert.equal(whatsappLeads.normalizeWhatsAppChatId('0 11 10780550'), '201110780550@c.us');
});

test('export-procurement has 10 Arabic and 10 English messages covering 1-160 wipes, Private Label, 20+ countries, and sector catalog routing', () => {
  assert.equal(exportMod.EXPORT_TEMPLATES_AR.length, 10);
  assert.equal(exportMod.EXPORT_TEMPLATES_EN.length, 10);

  for (let i = 0; i < 10; i++) {
    const ar = exportMod.buildExportWelcomeMessage({ name: 'فندق الرياض', sector: 'hotels', country: 'Saudi Arabia' }, i);
    assert.equal(ar.language, 'ar');
    assert.match(ar.body, /1.*160|160/);
    assert.match(ar.body, /Private Label/i);
    assert.match(ar.body, /20/);
    assert.match(path.basename(ar.catalogPdfPath), /الفنادق/);

    const en = exportMod.buildExportWelcomeMessage({ name: 'Safari Distributors Ltd', sector: 'distribution', country: 'Kenya', region: 'africa_non_arab' }, i);
    assert.equal(en.language, 'en');
    assert.match(en.body, /1.*160|160/);
    assert.match(en.body, /Private Label/i);
    assert.match(en.body, /20/);
    assert.match(path.basename(en.catalogPdfPath), /شركات التوزيع/);
  }

  const pharmacy = exportMod.buildExportWelcomeMessage({ name: 'صيدلية الشفاء', sector: 'pharmacies', country: 'Jordan' }, 0);
  assert.match(path.basename(pharmacy.catalogPdfPath), /الصيدليات/);
});

test('emailAgent loads targets from local workbooks and enforces strict 30-day deduplication', () => {
  const targets = emailAgent.loadEmailCampaignTargets();
  assert.ok(targets.length >= 200, `expected >= 200 unique email targets, got ${targets.length}`);

  const now = Date.UTC(2026, 11, 8, 12, 0, 0);
  const history = {
    'recent@hotel.com': new Date(now - 29 * 86400000).toISOString(),
    'CAIGN_info@hilton.com': new Date(now - 6 * 86400000).toISOString(),
    'old@hotel.com': new Date(now - 31 * 86400000).toISOString(),
  };
  const bl = new Set(['optedout@hotel.com']);

  assert.equal(emailAgent.canSendEmail30Days('recent@hotel.com', history, bl, now), false);
  assert.equal(emailAgent.canSendEmail30Days('caign_info@hilton.com', history, bl, now), false);
  assert.equal(emailAgent.canSendEmail30Days('old@hotel.com', history, bl, now), true);
  assert.equal(emailAgent.canSendEmail30Days('optedout@hotel.com', history, bl, now), false);
  assert.equal(emailAgent.canSendEmail30Days('fresh@hotel.com', history, bl, now), true);
});

test('WhatsApp entity name detection rejects generic labels and omits unconfirmed names cleanly', () => {
  assert.equal(whatsappLeads.hasConfirmedEntityName('salon'), false);
  assert.equal(whatsappLeads.hasConfirmedEntityName(''), false);
  assert.equal(whatsappLeads.hasConfirmedEntityName('غير محدد'), false);
  assert.equal(whatsappLeads.hasConfirmedEntityName('فندق النيل'), true);
  assert.equal(whatsappLeads.hasConfirmedEntityName('جلامور بيوتي'), true);

  assert.equal(
    whatsappLeads.renderTemplateWithTargetName('إلى أصحاب صالون [اسم_الجهة] المميز،', 'salon'),
    'إلى أصحاب الصالونات ومراكز التجميل المميزة،'
  );
  assert.equal(
    whatsappLeads.renderTemplateWithTargetName('أهلاً بكم في [اسم_الجهة] الرائعة،', 'salon'),
    'أهلاً بحضراتكم،'
  );
  assert.equal(
    whatsappLeads.renderTemplateWithTargetName('[اسم_الجهة] — نتشرف بالتواصل معكم.', ''),
    'نتشرف بالتواصل معكم.'
  );
  assert.equal(
    whatsappLeads.renderTemplateWithTargetName('إلى أصحاب صالون [اسم_الجهة] المميز،', 'صالون لافندر'),
    'إلى أصحاب صالون لافندر المميز،'
  );
  assert.equal(
    whatsappLeads.renderTemplateWithTargetName('إلى أصحاب صالون [اسم_الجهة] المميز،', 'جلامور'),
    'إلى أصحاب صالون جلامور المميز،'
  );
});

test('export-agent sorts wet wipes importers from closest to Egypt to farthest and exports complete Excel schema', async () => {
  const os = require('os');
  const XLSX = require('xlsx');
  const exportAgentLib = require('../lib/agents/export-agent');
  const exportRunner = require('../scripts/agents/export_agent');

  assert.equal(exportAgentLib.TRADE_PORTALS.tassdir.profileUrl, 'https://tassdir.com/store_profile.php');
  assert.ok(exportAgentLib.WET_WIPES_HS_CODES.some((h) => h.code === '3307'));
  assert.ok(exportAgentLib.WET_WIPES_HS_CODES.some((h) => h.code === '3401'));

  const outPath = path.join(os.tmpdir(), `zomoroda-export-test-${Date.now()}.xlsx`);
  try {
    const built = exportAgentLib.buildSortedWetWipesImportersSheet([], outPath);
    assert.ok(built.totalCompanies >= 40);
    assert.equal(built.companies[0].rawCountry, 'Jordan');
    assert.ok(
      built.companies[0].distanceKmFromEgypt < built.companies[built.companies.length - 1].distanceKmFromEgypt
    );

    const wb = XLSX.readFile(outPath);
    assert.ok(wb.SheetNames.includes('مستوردو المناديل المبللة'));
    assert.ok(wb.SheetNames.includes('أكواد التصدير HS'));

    const rows = XLSX.utils.sheet_to_json(wb.Sheets['مستوردو المناديل المبللة']);
    assert.ok(rows.length >= 40);
    const first = rows[0];
    assert.ok('البلد' in first);
    assert.ok('اسم الشركة' in first);
    assert.ok('الويب سايت' in first);
    assert.ok('الإيميل' in first);
    assert.ok('رقم التواصل' in first);

    const distances = rows.map((r) => Number(r['المسافة التقريبية من مصر (كم)']));
    for (let i = 1; i < distances.length; i++) {
      assert.ok(distances[i] >= distances[i - 1], `Expected monotonic distance sort at row ${i}`);
    }

    const cycle = await exportRunner.runExportCycle({ dryRun: true, once: true });
    assert.ok(cycle.totalImporters >= 40);
  } finally {
    if (fs.existsSync(outPath)) fs.unlinkSync(outPath);
  }
});

test('easyorders integration normalizes orders for easy-orders channel and audits catalog health', async () => {
  const os = require('os');
  const easyorders = require('../lib/integrations/easyorders');
  const easyordersRunner = require('../scripts/agents/easyorders_agent');
  const channelAdapter = require('../lib/integrations/channel-adapter');

  const normalized = easyorders.normalizeOrder({
    id: 'eo-1001',
    full_name: 'عميل تجربة',
    phone: '+20 101 234 5678',
    government: 'القاهرة',
    address: 'مدينة نصر، شارع عباس العقاد',
    payment_method: 'cod',
    created_at: '2026-12-14T10:00:00Z',
    total_cost: 152,
    cart_items: [{ quantity: 4, price: 38, product: { sku: '6225000249950', price: 38 } }],
  });

  const validated = channelAdapter.validateOrder('easy-orders', normalized);
  assert.equal(validated.channel, 'easy-orders');
  assert.equal(validated.customer.phone, '01012345678');
  assert.equal(validated.lines[0].external_sku, '6225000249950');
  assert.equal(validated.lines[0].unit_minor, 3800);

  const audit = easyorders.auditCatalogHealth(
    [
      { id: 'p1', name: 'عرض 2 قطعة رونزا', sku: '6223014540094', price: 70.3, sale_price: 0, thumb: 'https://files.easy-orders.net/1780410297671167757.jpg', track_stock: false },
      { id: 'p2', name: 'رونزا 120', sku: '6225000249967', price: 38, sale_price: 0, thumb: 'https://files.easy-orders.net/real.jpg', track_stock: true },
    ],
    [
      { id: '164a8308-12e2-45d2-b28f-8400181cee54', name: 'رونزا', slug: 'rwnza-774826', show_in_header: false },
      { id: '0f7ac09f-bdf7-48c3-8a93-b84c056db019', name: 'ساعات', slug: 'watches', show_in_header: true },
    ]
  );

  assert.equal(audit.totalProducts, 2);
  assert.equal(audit.placeholderThumbCount, 1);
  assert.equal(audit.missingSalePriceOfferCount, 1);
  assert.equal(audit.hiddenCoreCategories.length, 1);
  assert.equal(audit.demoHeaderCategories.length, 1);

  const statePath = path.join(os.tmpdir(), `zomoroda-eo-state-${Date.now()}.json`);
  try {
    const fakeFetcher = async (url) => {
      if (url.includes('/products')) return new Response(JSON.stringify([{ id: 'p1', name: 'عرض 1', price: 50, sale_price: 0, thumb: 'https://files.easy-orders.net/1780410297671167757.jpg' }]), { status: 200 });
      if (url.includes('/categories')) return new Response(JSON.stringify([]), { status: 200 });
      if (url.includes('/orders')) return new Response(JSON.stringify([{ id: 'eo-2002', full_name: 'أحمد علي', phone: '01001122334', government: 'الجيزة', address: 'الدقي شارع التحرير', payment_method: 'cod', total_cost: 100, cart_items: [{ quantity: 2, price: 50, product: { sku: 'SKU1' } }] }]), { status: 200 });
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    };
    const res = await easyordersRunner.runCycle({ dryRun: false, fetcher: fakeFetcher, statePath, apiKey: 'test-key' });
    assert.equal(res.ordersCount, 1);
    assert.equal(res.newOrders.length, 1);
    assert.equal(res.newOrders[0].validated.customer.phone, '01001122334');

    const res2 = await easyordersRunner.runCycle({ dryRun: false, fetcher: fakeFetcher, statePath, apiKey: 'test-key' });
    assert.equal(res2.newOrders.length, 0);
  } finally {
    if (fs.existsSync(statePath)) fs.unlinkSync(statePath);
  }
});

test('easyorders maps Hypermarket catalog prices, 10% offer discounts, and local product images accurately', async () => {
  const easyorders = require('../lib/integrations/easyorders');

  assert.equal(easyorders.resolveImageFileForProduct('رونزا بيور اطفال غطاء عدد 54 - 28 بالكرتونة', '6223014540711'), 'ronza-newborn-54.jpg');
  assert.equal(easyorders.resolveImageFileForProduct('يونو منظف أطباق - ليمون أخضر - 650 غرام', '6223014540858'), 'nov-home-dish-650.jpg');
  assert.equal(easyorders.resolveImageFileForProduct('عرض (1 قطعه 120 +1 قطعه 72 ) يونو منديل', '6223014540162'), 'nov-off-noi-120-72.jpg');

  const offerPrices = easyorders.computeHypermarketRetailPrices({ name: 'عرض 2 قطعة رونزا 120 منديل', consumerPrice: 117.99 });
  assert.equal(offerPrices.price, 117.99);
  assert.equal(offerPrices.salePrice, 106.19);

  const regularPrices = easyorders.computeHypermarketRetailPrices({ name: 'رونزا اطفال ولد غطاء عدد 120', consumerPrice: 65.55 });
  assert.equal(regularPrices.price, 65.55);
  assert.equal(regularPrices.salePrice, null);

  const plan = await easyorders.syncHypermarketCatalogToEasyOrders({
    dryRun: true,
    apiKey: 'test-key',
    fetcher: async () => new Response(JSON.stringify([
      { id: '1', name: 'رونزا اطفال ولد غطاء عدد 120 - 12 بالكرتونة', price: 38, thumb: 'https://files.easy-orders.net/1780410297671167757.jpg' },
    ]), { status: 200 }),
  });

  assert.equal(plan.dryRun, true);
  assert.equal(plan.toUpdateCount, 1);
  assert.ok(plan.toCreateCount >= 40);
  assert.equal(plan.sampleUpdate.payload.price, 65.55);
  assert.ok(plan.sampleUpdate.payload.thumb.endsWith('/ronza-120-boy.jpg'));
});
