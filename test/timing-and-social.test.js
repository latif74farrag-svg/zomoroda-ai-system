const test = require('node:test');
const assert = require('node:assert/strict');
const timing = require('../utils/timing');
const { buildHumanReply, detectIntentAndSector } = require('../lib/marketing/human-social-reply');
const { loadTemplates, formatForPlatform } = require('../scripts/run_social_campaign');

test('social posting hours cover 12:00 PM through 01:00 AM', () => {
  assert.equal(timing.isSocialPostingHours(new Date('2026-11-29T12:00:00')), true);
  assert.equal(timing.isSocialPostingHours(new Date('2026-11-29T23:59:00')), true);
  assert.equal(timing.isSocialPostingHours(new Date('2026-11-30T00:30:00')), true);
  assert.equal(timing.isSocialPostingHours(new Date('2026-11-30T01:00:00')), false);
  assert.equal(timing.isSocialPostingHours(new Date('2026-11-29T11:59:00')), false);
});

test('WhatsApp working hours cover 10:00 AM through 06:00 PM', () => {
  assert.equal(timing.isWhatsAppWorkingHours(new Date('2026-11-29T10:00:00')), true);
  assert.equal(timing.isWhatsAppWorkingHours(new Date('2026-11-29T17:59:00')), true);
  assert.equal(timing.isWhatsAppWorkingHours(new Date('2026-11-29T18:00:00')), false);
  assert.equal(timing.isWhatsAppWorkingHours(new Date('2026-11-29T09:59:00')), false);
});

test('social delay and batch pause stay strictly within anti-ban bounds', () => {
  for (let i = 0; i < 50; i++) {
    const delay = timing.getSocialDelay();
    assert.ok(delay >= 120000 && delay <= 300000, `delay out of range: ${delay}`);
    const pause = timing.getSocialBatchPause();
    assert.ok(pause >= 1200000 && pause <= 1800000, `pause out of range: ${pause}`);
  }
});

test('auto-reply delay respects 1-5 min work hours and 2-8 min off hours', () => {
  const workDate = new Date('2026-11-29T14:00:00');
  const offDate = new Date('2026-11-29T22:00:00');
  for (let i = 0; i < 50; i++) {
    const workDelay = timing.getAutoReplyDelay(workDate);
    assert.ok(workDelay >= 60000 && workDelay <= 300000, `work auto-reply delay out of range: ${workDelay}`);
    const offDelay = timing.getAutoReplyDelay(offDate);
    assert.ok(offDelay >= 120000 && offDelay <= 480000, `off auto-reply delay out of range: ${offDelay}`);
  }
});

test('social_templates.json has 10 distinct messages for all 4 sectors', () => {
  const templates = loadTemplates();
  for (const sector of ['moms', 'hotels', 'salons', 'companies']) {
    assert.ok(Array.isArray(templates[sector]), `missing sector ${sector}`);
    assert.equal(templates[sector].length, 10, `sector ${sector} should have 10 messages`);
  }
  const igFormatted = formatForPlatform('instagram', templates.moms[0], 'moms');
  assert.ok(igFormatted.includes('#الزمردة_كوزماتيكس'));
});

test('human social reply enforces sector isolation and non-repeating phrasing', () => {
  assert.equal(detectIntentAndSector('ممكن تفاصيل مناديل الصيدلية؟'), 'pharmacy');
  assert.equal(detectIntentAndSector('عايز مناديل بشعار المطعم private label'), 'hotels');

  const pharmacyReply = buildHumanReply({ incomingText: 'أنا صيدلية عايز تفاصيل', senderName: 'دكتور أحمد' });
  assert.ok(pharmacyReply.includes('رونزا'), 'pharmacy reply must mention Ronza only');
  assert.ok(!pharmacyReply.includes('معطرات'), 'pharmacy reply must not include air fresheners');

  const first = buildHumanReply({ incomingText: 'عايزة تفاصيل الشغل من البيت', senderName: 'سارة' });
  const second = buildHumanReply({ incomingText: 'عايزة تفاصيل الشغل من البيت', senderName: 'سارة' });
  assert.notEqual(first, second, 'consecutive human replies should vary');
});

test('WhatsApp delay, 20-30 min batch pause after 5 messages, and 10 AM window wait', () => {
  const workDate = new Date('2026-11-29T12:00:00');
  const offDate = new Date('2026-11-29T20:00:00');
  assert.equal(timing.config.WHATSAPP.BREAK_AFTER, 5);
  assert.equal(timing.msUntilWhatsAppWindow(workDate), 0);
  assert.ok(timing.msUntilWhatsAppWindow(offDate) > 0);
  for (let i = 0; i < 50; i++) {
    const delay = timing.getWhatsAppDelay(workDate);
    assert.ok(delay >= 120000 && delay <= 300000, `WhatsApp delay out of range: ${delay}`);
    const pause = timing.getWhatsAppBatchPause();
    assert.ok(pause >= 1200000 && pause <= 1800000, `WhatsApp pause out of range: ${pause}`);
  }
});
