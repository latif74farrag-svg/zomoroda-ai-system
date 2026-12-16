/**
 * scripts/set_carton_stock.js
 * أداة وكيل المخزون لتعبئة رصيد كل الأصناف في المتجر إلى 100 كرتونة (أو العدد المحدد) لكل صنف
 * ------------------------------------------------------------------------
 * الاستخدام:
 *   node --env-file-if-exists=.env scripts/set_carton_stock.js 100
 *   node --env-file-if-exists=.env.production.local scripts/set_carton_stock.js 100
 */

const store = require('../store_data');
const storage = require('../lib/storage');
const { setMinimumCartonStock } = require('../lib/commerce');

async function main() {
  const arg = process.argv[2];
  const cartons = arg ? Number(arg) : 100;
  await store.initializeStoreDatabase();
  const db = await storage.getDatabase();

  try {
    const result = await setMinimumCartonStock(db, cartons, {
      reason: `تعبئة رصيد كل الأصناف لحد أدنى ${cartons} كرتونة لكل صنف`,
      actor: 'agent:inventory',
    });
    console.log(
      `📦 [وكيل المخزون] إجمالي الأصناف: ${result.totalProducts} | تم تحديث: ${result.updatedCount} | لم يتطلب زيادة: ${result.skippedCount} | الرصيد المستهدف: ${result.cartons} كرتونة`
    );
    result.details.slice(0, 10).forEach((d) => {
      console.log(`   ✅ ${d.name} (${d.carton}/كرتونة): ${d.previousOnHand} -> ${d.newOnHand} (+${d.delta})`);
    });
  } finally {
    await db.close();
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error('❌ فشل تحديث أرصدة المخزون:', err.message);
    process.exit(1);
  });
}

module.exports = { main };
