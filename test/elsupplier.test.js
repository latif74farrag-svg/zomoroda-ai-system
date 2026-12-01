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

test('computes carton VAT prices, +10% Delva/Water markup, and -10% special offer prices', () => {
  const items = elsupplier.loadHypermarketPriceList();
  const samplePortal = [
    { id: 30482, name: '330 مللى مياه معدنيه بيرتي *40', price: 125 },
    { id: 29747, name: 'مناديل ورقيه سحب 3 طبقه ديلفا 550 منديل برو *18 قطعه', price: 475 },
    { id: 29746, name: 'رونزا 120منديل *12', price: 385 },
    { id: 29835, name: 'عرض 2 قطعة رونزا 120 منديل *6', price: 325 },
    { id: 29836, name: 'عرض 3 قطعه رونزا 72 منديل *8', price: 425 },
    { id: 29762, name: 'مناديل ورقيه سحب 3 طبقه لى لى 550 سحب اقتصادى *18', price: 340 },
  ];

  const plan = elsupplier.computePricePlan(samplePortal, items);
  assert.equal(plan.length, 5, 'لی لي should be left untouched');

  const water = plan.find((p) => p.id === 30482);
  assert.equal(water.newPrice, 137.5);
  assert.equal(water.source, 'mineral_water_plus_10pct');

  const delva = plan.find((p) => p.id === 29747);
  assert.equal(delva.newPrice, 522.5);
  assert.equal(delva.source, 'delva_plus_10pct');

  const ronza120 = plan.find((p) => p.id === 29746);
  assert.equal(ronza120.newPrice, 684);
  assert.equal(ronza120.qtyPerCarton, 12);

  const offer2 = plan.find((p) => p.id === 29835);
  assert.equal(offer2.newPrice, 615.6);
  assert.equal(offer2.isOffer, true);
  assert.equal(offer2.offerPrice, 554.04);

  const offer3 = plan.find((p) => p.id === 29836);
  assert.equal(offer3.newPrice, 798);
  assert.equal(offer3.qtyPerCarton, 8);
  assert.equal(offer3.offerPrice, 718.2);
});

test('draftCustomerReply returns polite hypermarket-scoped Arabic reply', () => {
  const items = elsupplier.loadHypermarketPriceList();
  const reply1 = elsupplier.draftCustomerReply('عاوز 1 باله', { senderName: 'محمد', hypermarketItems: items });
  assert.match(reply1, /ديلفا/);
  assert.match(reply1, /محمد/);

  const reply2 = elsupplier.draftCustomerReply('عاوز 1 كرتونه عرض', { hypermarketItems: items });
  assert.match(reply2, /554\.04/);
});
