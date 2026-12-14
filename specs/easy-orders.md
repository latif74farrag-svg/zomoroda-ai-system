# Easy Orders Channel — وكيل إيزي أوردرز

القناة `easy-orders` في منظومة الزمردة (Order Aggregator #13 + Guardian #20).
الحساب: `https://app.easy-orders.net/` (لوحة تاجر — تتطلب تسجيل دخول).

## كيف تشتغل الطلبات (الصورة الكاملة)

```
تصدير من لوحة Easy Orders (CSV/JSON)
  → POST /api/v1/admin/channel-orders/import  { channel: "easy-orders", csv | json | orders }
  → lib/integrations/easy-orders.js  (parseCsvEasy / parseJsonEasy / normalizeOrders)
  → lib/integrations/channel-adapter.js  validateOrder  (موبايل مصري، عنوان، SKU، كمية، سعر، دفع)
  → جدول channel_orders  (حالة received)  [idempotent: UNIQUE(channel, external_id)]
  → Order Aggregator #13 (lib/agentic/order-aggregator.js)
       • prepaid  → manual (prepaid_requires_manual) — معالجة يدوية
       • SKU غير مربوط → needs_mapping (unmapped_sku:...) — اربطه مرة واحدة بـ POST /channel-sku-map
       • مربوط  → اقتراح import_order مع فحص Guardian (propose)
  → موافقة الموظف في /store/agents
  → Guardian (execute، حد يومي) → commerce.placeOrder → store_orders + حجز مخزون
```

## الاستيراد

صلاحية `orders` مطلوبة. أي من الأشكال الثلاثة:

```http
POST /api/v1/admin/channel-orders/import
{ "channel": "easy-orders", "orders": [ /* صفوف عادية أو متداخلة، الأدابتر يطبّعها */ ] }
```
```http
POST /api/v1/admin/channel-orders/import
{ "channel": "easy-orders", "csv": "external_id,customer_name,...\n..." }
```
```http
POST /api/v1/admin/channel-orders/import
{ "channel": "easy-orders", "json": "{\"orders\":[...]}" }
```

**أعمدة CSV (سطر لكل بند طلب):** `external_id, customer_name, customer_phone, customer_address, payment, placed_at, sku, qty, unit_price`
الأدابتر يقبل أيضاً تسميات لوحة Easy Orders العربية: `رقم الطلب، اسم العميل، الهاتف/رقم الموبايل، العنوان/عنوان التوصيل، طريقة الدفع، كود المنتج، الكمية، السعر`.

**ربط المنتجات (مرة واحدة لكل SKU):**

```http
POST /api/v1/admin/channel-sku-map
{ "channel": "easy-orders", "external_sku": "RONZA-80", "product_id": "p1", "variant": "rose" }
```

**متابعة الحالات:** `GET /api/v1/admin/channel-orders?status=needs_mapping` يعرض الطلبات المعلقة وسببها.

## التكامل الحي (اختياري — مطفي افتراضياً)

عند ضبط المتغيرين التاليين يبدأ الـ worker في جلب الطلبات تلقائياً عبر `channel.poll`:

```env
EASY_ORDERS_API_URL=https://<نطاق الـ API>
EASY_ORDERS_API_TOKEN=<توكن التاجر>
EASY_ORDERS_ORDERS_PATH=/orders   # اختياري
```

الأدابتر (`fetchOrders` في `lib/integrations/easy-orders.js`) بنفس نمط `shopify.js`:
- HTTPS فقط، `Authorization: Bearer <token>`، مهلة 20 ثانية، حد 100 طلب لكل دورة.
- المؤشر `easy_orders_last_poll` في `system_state` — الطلب المُعاد جلبه تكرار غير ضار (idempotent).
- لو الـ API غير مُعدّ، لا يُجدوَل أي polling ولا يحدث أي أثر جانبي.

## قيود معروفة

- الدفع المسبق (`prepaid`) يتحول لحالة `manual` لعدم وجود دفتر مدفوعات بعد — معالجة يدوية من الموظف.
- سعر المتجر هو المرجع؛ لو سعر القناة مختلف، الـ Guardian يصدر `warn` (price_mismatch) ولا يمنع الطلب.
- مفيش مزامنة عكسية لحالات الشحن لصفحة Easy Orders حالياً (ذلك في اختصاص Fulfillment/Shipping Tracker لاحقاً).

## الاختبارات

`test/agentic.test.js`: تحويل CSV عربي/إنجليزي + JSON متداخل + API mock + تدفق كامل (intake → mapping → Guardian → اعتماد → store_order). التشغيل: `npm test`.
