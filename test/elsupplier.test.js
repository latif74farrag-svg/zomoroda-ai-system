const test = require('node:test');
const assert = require('node:assert/strict');
const elsupplier = require('../lib/integrations/elsupplier');

test('loads hypermarket Excel with corrected offer carton counts (9 rolls & 16 protection)', () => {
  const items = elsupplier.loadHypermarketPriceList();
  assert.ok(items.length >= 60, `expected >= 60 hypermarket items, got ${items.length}`);

  const protectOffer = items.find((i) => i.barcode === '6223014540186');
  assert.ok(protectOffer, 'expected 3x20 protection offer item');
  assert.equal(protectOffer.qtyPerCarton, 16);
  assert.equal(protectOffer.cartonPostVat, 570);

  const familyRollOffer = items.find((i) => i.barcode === '6223014540193');
  assert.ok(familyRollOffer, 'expected 2-roll family offer item');
  assert.equal(familyRollOffer.qtyPerCarton, 9);
  assert.equal(familyRollOffer.cartonPostVat, 1510.5);
});

test('computes carton VAT prices, +10% markup on all remaining items, and -10% special offer prices', () => {
  const items = elsupplier.loadHypermarketPriceList();
  const samplePortal = [
    { id: 30482, name: '330 مللى مياه معدنيه بيرتي *40', price: 125 },
    { id: 29747, name: 'مناديل ورقيه سحب 3 طبقه ديلفا 550 منديل برو *18 قطعه', price: 475 },
    { id: 29746, name: 'رونزا 120منديل *12', price: 385 },
    { id: 29835, name: 'عرض 2 قطعة رونزا 120 منديل *6', price: 325 },
    { id: 29836, name: 'عرض 3 قطعه رونزا 72 منديل *8', price: 425 },
    { id: 29762, name: 'مناديل ورقيه سحب 3 طبقه لى لى 550 سحب اقتصادى *18', price: 340 },
    { id: 29776, name: 'جرانت منديل مبلل غطاء عدد 120 - 12 بالكرتونة 3 عطور مختلفه', price: 267.9 },
  ];

  const plan = elsupplier.computePricePlan(samplePortal, items);
  assert.equal(plan.length, 7);

  assert.equal(plan.find((p) => p.id === 30482).newPrice, 137.5);
  assert.equal(plan.find((p) => p.id === 29747).newPrice, 522.5);
  assert.equal(plan.find((p) => p.id === 29746).newPrice, 684);
  assert.equal(plan.find((p) => p.id === 29835).offerPrice, 554.04);
  assert.equal(plan.find((p) => p.id === 29836).offerPrice, 718.2);
  assert.equal(plan.find((p) => p.id === 29762).newPrice, 374);
  assert.equal(plan.find((p) => p.id === 29776).newPrice, 294.69);
});

test('biweekly rotation rotates 10 products every 14 days and cancels prior active offers', () => {
  const products = Array.from({ length: 25 }, (_, i) => ({
    id: 100 + i,
    name: `منتج ${i + 1}`,
    base_price: 500,
  }));

  const now = Date.UTC(2026, 11, 1);
  assert.equal(elsupplier.isOfferRotationDue({}, now), true);
  assert.equal(elsupplier.isOfferRotationDue({ lastOfferRotationAt: now - 13 * 86400000 }, now), false);
  assert.equal(elsupplier.isOfferRotationDue({ lastOfferRotationAt: now - 14 * 86400000 }, now), true);

  const batch1 = elsupplier.selectBiweeklyOfferBatch(products, { offerCursor: 0, activeOfferProducts: [] });
  assert.equal(batch1.toCreate.length, 10);
  assert.equal(batch1.toCreate[0].productId, 100);
  assert.equal(batch1.toCreate[0].offerPrice, 450);
  assert.equal(batch1.nextCursor, 10);

  const batch2 = elsupplier.selectBiweeklyOfferBatch(products, {
    offerCursor: batch1.nextCursor,
    activeOfferProducts: batch1.toCreate.map((x, idx) => ({ productId: x.productId, promotionId: 900 + idx })),
  });
  assert.equal(batch2.toRemove.length, 10);
  assert.equal(batch2.toCreate.length, 10);
  assert.equal(batch2.toCreate[0].productId, 110);
  assert.equal(batch2.nextCursor, 20);

  // Batch 3 wraps smoothly around end of list
  const batch3 = elsupplier.selectBiweeklyOfferBatch(products, { offerCursor: batch2.nextCursor, activeOfferProducts: [] });
  assert.equal(batch3.toCreate.length, 10);
  assert.equal(batch3.toCreate[0].productId, 120);
  assert.equal(batch3.toCreate[5].productId, 100);
  assert.equal(batch3.nextCursor, 5);
});

test('missing hypermarket catalog items all have existing local product images', () => {
  const items = elsupplier.loadHypermarketPriceList();
  const missing = elsupplier.buildMissingCatalogProducts(items);
  assert.ok(missing.length >= 12, `expected >= 12 missing catalog items, got ${missing.length}`);
  for (const m of missing) {
    assert.equal(m.imageExists, true, `missing image file for ${m.barcode}: ${m.imagePath}`);
    assert.ok(m.cartonPostVat > 0);
  }
});

test('draftCustomerReply returns polite hypermarket-scoped Arabic reply', () => {
  const items = elsupplier.loadHypermarketPriceList();
  const reply1 = elsupplier.draftCustomerReply('عاوز 1 باله', { senderName: 'محمد', hypermarketItems: items });
  assert.match(reply1, /ديلفا/);
  assert.match(reply1, /محمد/);

  const reply2 = elsupplier.draftCustomerReply('عاوز 1 كرتونه عرض', { hypermarketItems: items });
  assert.match(reply2, /554\.04/);
});

test('addPromotion posts exact ElSupplier schema { productId, price, current_price, minimum_quantity }', async () => {
  let captured = null;
  const mockFetch = async (url, init) => {
    captured = { url, method: init.method, body: JSON.parse(init.body) };
    return { ok: true, json: async () => ({ data: { promotionId: 777 } }) };
  };
  await elsupplier.addPromotion(29835, 554.04, 1, {
    token: 'test-token',
    currentPrice: 615.6,
    fetcher: mockFetch,
  });
  assert.equal(captured.method, 'POST');
  assert.match(captured.url, /\/products\/add\/promotion$/);
  assert.deepEqual(captured.body, {
    productId: 29835,
    price: 554.04,
    current_price: 615.6,
    minimum_quantity: 1,
  });
});

test('removePromotion posts FormData with promotionId and sendChatMessage posts { userId, message }', async () => {
  const calls = [];
  const mockFetch = async (url, init) => {
    calls.push({ url, method: init.method, body: init.body });
    return { ok: true, json: async () => ({ code: 200, message: 'ok' }) };
  };

  await elsupplier.removePromotion(1945, { token: 'test-token', fetcher: mockFetch });
  assert.equal(calls[0].method, 'POST');
  assert.match(calls[0].url, /\/products\/delete\/promotion$/);
  assert.ok(calls[0].body instanceof FormData);
  assert.equal(calls[0].body.get('promotionId'), '1945');

  await elsupplier.sendChatMessage(555, 'مرحباً', { token: 'test-token', fetcher: mockFetch });
  assert.equal(calls[1].method, 'POST');
  assert.match(calls[1].url, /\/reports\/sendMessage$/);
  assert.deepEqual(JSON.parse(calls[1].body), { userId: 555, message: 'مرحباً' });
});
