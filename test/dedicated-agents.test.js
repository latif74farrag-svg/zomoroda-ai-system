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
