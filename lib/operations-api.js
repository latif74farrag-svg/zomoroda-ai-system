const crypto = require('node:crypto');
const multer = require('multer');
const { getDatabase, transaction, production } = require('./storage');
const { fail, audit, enqueue, adjustStockInTransaction, reconcileStockInTransaction, setMinimumCartonStockInTransaction } = require('./commerce');
const { requirePermission } = require('./staff');
const { enforceLimit } = require('./security');
const { review } = require('./agents');

function cronAuthorized(req) {
    const secret = process.env.CRON_SECRET || '';
    const expected = `Bearer ${secret}`;
    const actual = String(req.headers.authorization || '');
    if (!secret || actual.length !== expected.length) return false;
    return crypto.timingSafeEqual(Buffer.from(actual), Buffer.from(expected));
}

function install(app, store, { invalidateCatalog = () => {} } = {}) {
    const legacyCampaignUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024, files: 1 } }).single('database');
    const route = handler => async (req, res, next) => {
        try { await store.initializeStoreDatabase(); await handler(req, res, await getDatabase()); }
        catch (error) { next(error); }
    };
    require('./purchasing-api').install(app, route);
    require('./commander-api').install(app, route);
    app.get('/health/live', (req, res) => res.json({ status: 'ok' }));
    app.post('/api/v1/admin/worker/run', requirePermission('agents'), route(async (req, res, db) => {
        await enforceLimit(db, 'manual-worker-run', 1, 60000);
        const result = await require('./cron-worker').run(db, { batchSize: 1, source: 'manual' });
        await transaction(db, tx => audit(tx, req.staff.id, 'worker.manual_run', 'queue', result));
        res.json({ success: true, ...result, message: `اكتملت دفعة المعالجة. المهام التي جرت محاولة معالجتها: ${result.processed}. راجع المقترحات والطابور لمعرفة النتيجة.` });
    }));
    // Vercel Cron invokes this protected, bounded pass on the deployment schedule. It is
    // intentionally separate from staff authentication and never accepts a body.
    app.get('/api/cron/worker', route(async (req, res, db) => {
        if (!process.env.CRON_SECRET) fail(503, 'Cron worker is not configured');
        if (!cronAuthorized(req)) fail(401, 'Unauthorized cron request');
        res.json({ success: true, ...(await require('./cron-worker').run(db)) });
    }));
    app.get('/api/cron/facebook-publish', route(async (req, res) => {
        if (!process.env.CRON_SECRET) fail(503, 'Cron worker is not configured');
        if (!cronAuthorized(req)) fail(401, 'Unauthorized cron request');
        const { runAutopilotCycle } = require('../scripts/facebook_autopilot');
        await runAutopilotCycle(false);
        res.json({ success: true, timestamp: new Date().toISOString() });
    }));
    const shell = require('../views/admin-shell');
    app.get('/store/purchasing', (req, res) => res.send(shell.wrap(require('../views/purchasing').getPurchasingHtml(), 'purchasing')));
    app.get('/store/operations', (req, res) => {
        const html = require('../views/operations').getOperationsHtml()
            .replace('</head>', `<style>${require('../views/operationsTheme').css}</style></head>`);
        res.send(shell.wrap(html, 'operations'));
    });
    app.get('/store/manager', (req, res) => res.send(shell.wrap(require('../views/manager').getManagerHtml(), 'manager')));
    app.get('/store/agents', (req, res) => res.send(shell.wrap(require('../views/agents').getAgentsHtml(), 'agents')));
    app.get('/store/channels', (req, res) => {
        const status = req.staff?.role === 'admin' ? require('./channels').getChannelStatus() : null;
        res.send(shell.wrap(require('../views/channels').getChannelsHtml(status), 'channels'));
    });
    app.get(['/store/campaigns', '/store/marketing'], (req, res) => res.send(shell.wrap(require('../views/marketing').getMarketingHtml(), 'campaigns')));
    app.get('/store/users', (req, res) => res.send(shell.wrap(require('../views/users').getUsersHtml(), 'users')));
    app.get('/store/leads', (req, res) => res.send(shell.wrap(require('../views/leads').getLeadsHtml(), 'leads')));
    app.get('/store/tenders', (req, res) => res.send(shell.wrap(require('../views/tenders').getTendersHtml(), 'tenders')));
    app.get('/store/affiliates', (req, res) => res.send(shell.wrap(require('../views/affiliates').getAffiliatesHtml(), 'affiliates')));
    app.get('/store/campaign-history', (req, res) => res.send(shell.wrap(require('../views/campaign-center').getCampaignCenterHtml(), 'history')));
    app.get('/api/v1/admin/channels', requirePermission('agents'), (req, res) => {
        res.json({ success: true, ...require('./channels').getChannelStatus() });
    });
    app.get('/api/v1/admin/leads/summary', requirePermission('agents'), route(async (req, res, db) => {
        res.json({ success: true, ...(await require('./leads').leadSummary(db)) });
    }));
    app.get('/api/v1/admin/leads', requirePermission('agents'), route(async (req, res, db) => {
        res.json({ success: true, leads: await require('./leads').listLeads(db, { sector: req.query.sector, stage: req.query.stage, limit: req.query.limit }) });
    }));
    app.post('/api/v1/admin/leads', requirePermission('agents'), route(async (req, res, db) => {
        const leads = require('./leads');
        const input = Array.isArray(req.body?.rows) ? req.body.rows : [];
        if (!input.length || input.length > 500) fail(400, 'أضف من 1 إلى 500 جهة اتصال.');
        const rows = input.map(row => ({ contact: row.contact, name: row.name, notes: row.notes, source: 'manual', sector: row.sector || leads.classifySector(`${row.name || ''} ${row.notes || ''}`) }));
        res.status(201).json({ success: true, ...(await leads.importLeads(db, rows, req.staff.id, { apply: true })) });
    }));
    app.get('/api/v1/admin/tenders', requirePermission('agents'), route(async (req, res, db) => {
        const rows = (await db.execute("SELECT * FROM tenders ORDER BY CASE status WHEN 'closed' THEN 1 ELSE 0 END, deadline ASC LIMIT 100")).rows;
        res.json({ success: true, tenders: rows });
    }));
    app.post('/api/v1/admin/tenders', requirePermission('agents'), route(async (req, res, db) => {
        const title = String(req.body?.title || '').trim().slice(0, 180);
        const issuer = String(req.body?.issuer || '').trim().slice(0, 180);
        const deadline = String(req.body?.deadline || '');
        const requirements = String(req.body?.requirements || '').trim().slice(0, 4000);
        if (!title || !issuer || !/^\d{4}-\d{2}-\d{2}$/.test(deadline) || !Number.isFinite(Date.parse(deadline + 'T00:00:00Z')) || new Date(deadline + 'T00:00:00Z').toISOString().slice(0, 10) !== deadline) fail(400, 'أدخل العنوان والجهة وتاريخاً صحيحاً.');
        const id = crypto.randomUUID(), now = Date.now();
        await transaction(db, async tx => { await tx.execute({ sql: 'INSERT INTO tenders(id,title,issuer,deadline,requirements,created_by,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)', args: [id,title,issuer,deadline,requirements,req.staff.id,now,now] }); await audit(tx,req.staff.id,'tender.created',id,{ title, issuer, deadline }); });
        res.status(201).json({ success: true, id });
    }));
    app.patch('/api/v1/admin/tenders/:id', requirePermission('agents'), route(async (req, res, db) => {
        const status = req.body?.status;
        if (!['new','reviewing','pursuing','closed'].includes(status)) fail(400, 'حالة المناقصة غير صالحة.');
        await transaction(db, async tx => { const result = await tx.execute({ sql: 'UPDATE tenders SET status = ?, updated_at = ? WHERE id = ?', args: [status,Date.now(),req.params.id] }); if (!Number(result.rowsAffected)) fail(404,'المناقصة غير موجودة.'); await audit(tx,req.staff.id,'tender.status',req.params.id,{status}); });
        res.json({ success: true });
    }));
    app.post('/api/v1/admin/sales/reply', requirePermission('support'), route(async (req, res, db) => {
        await enforceLimit(db, `sales:${req.staff.id}`, 60, 600000);
        res.json({ success: true, ...(await require('./sales').handleMessage(db, { senderId: req.body?.senderId, message: req.body?.message, channel: 'whatsapp' }, req.staff.id)) });
    }));
    app.get('/api/v1/admin/price-lists', requirePermission('agents'), route(async (req, res, db) => {
        res.json({ success: true, lists: await require('./price-lists').overview(db) });
    }));
    app.get('/api/v1/admin/price-lists/:list', requirePermission('agents'), route(async (req, res, db) => {
        res.json({ success: true, items: await require('./price-lists').listItems(db, req.params.list, { search: req.query.q, limit: req.query.limit }) });
    }));
    app.get('/api/v1/admin/users', requirePermission('users'), route(async (req, res, db) => {
        res.json({ success: true, users: await require('./staff').listStaff(db), currentId: req.staff.id });
    }));
    app.post('/api/v1/admin/users', requirePermission('users'), route(async (req, res, db) => {
        res.status(201).json({ success: true, ...(await require('./staff').addStaff(db, { email: req.body?.email, name: req.body?.name, role: req.body?.role, password: req.body?.password }, req.staff.id)) });
    }));
    app.patch('/api/v1/admin/users/:id', requirePermission('users'), route(async (req, res, db) => {
        if (typeof req.body?.password === 'string') {
            await require('./staff').resetPassword(db, req.params.id, req.body.password, req.staff.id);
            return res.json({ success: true, id: req.params.id, message: 'تم تغيير كلمة المرور.' });
        }
        res.json({ success: true, ...(await require('./staff').updateStaff(db, req.params.id, req.body || {}, req.staff.id)) });
    }));
    app.get('/api/v1/admin/templates', requirePermission('agents'), route(async (req, res, db) => {
        res.json({ success: true, templates: await require('./templates').listTemplates(db, req.query.sector) });
    }));
    app.get('/api/v1/admin/affiliates', requirePermission('agents'), route(async (req, res, db) => {
        res.json({ success: true, ...(await require('./affiliates').affiliateOverview(db)) });
    }));
    app.post('/api/v1/admin/affiliates', requirePermission('agents'), route(async (req, res, db) => {
        res.status(201).json({ success: true, ...(await require('./affiliates').registerAffiliate(db, { phone: req.body?.phone, name: req.body?.name, supervisorPhone: req.body?.supervisor_phone }, req.staff.id)) });
    }));
    app.post('/api/v1/admin/affiliates/sales', requirePermission('agents'), route(async (req, res, db) => {
        res.status(201).json({ success: true, ...(await require('./affiliates').recordSale(db, { repPhone: req.body?.phone, amountMinor: req.body?.amount_minor }, req.staff.id)) });
    }));
    app.post('/api/v1/admin/agents/tick', requirePermission('agents'), route(async (req, res, db) => {
        res.json({ success: true, ...(await require('./manager-agent').tick(db)) });
    }));
    // Agentic foundation: outside-channel orders (Order Aggregator #13) and on-demand lead cleanup (Data Refinement #2).
    app.post('/api/v1/admin/channel-orders/import', requirePermission('orders'), route(async (req, res, db) => {
        await enforceLimit(db, `channel-import:${req.staff.id}`, 20, 600000);
        const files = require('./integrations/file-channel');
        const easy = require('./integrations/easy-orders');
        const channel = typeof req.body?.channel === 'string' ? req.body.channel : 'manual';
        let orders;
        if (channel === 'easy-orders') {
            // Easy Orders exports: Arabic/English headers, or JSON rows normalized by the adapter.
            orders = typeof req.body?.csv === 'string' ? easy.parseCsvEasy(req.body.csv)
                : typeof req.body?.json === 'string' ? easy.parseJsonEasy(req.body.json)
                : Array.isArray(req.body?.orders) ? easy.normalizeOrders(req.body.orders)
                : fail(400, 'أرسل قائمة طلبات أو ملف CSV لـ Easy Orders.');
        } else {
            orders = typeof req.body?.csv === 'string' ? files.parseCsv(req.body.csv) : Array.isArray(req.body?.orders) ? req.body.orders : fail(400, 'أرسل قائمة طلبات أو ملف CSV.');
        }
        res.status(201).json({ success: true, ...(await require('./agentic/order-aggregator').ingest(db, channel, orders, req.staff.id)) });
    }));
    app.get('/api/v1/admin/channel-orders', requirePermission('orders'), route(async (req, res, db) => {
        const status = req.query.status;
        const rows = (await db.execute({ sql: `SELECT id, channel, external_id, status, reason, order_number, received_at FROM channel_orders ${status ? 'WHERE status = ?' : ''} ORDER BY updated_at DESC LIMIT 100`, args: status ? [String(status)] : [] })).rows;
        res.json({ success: true, orders: rows });
    }));
    app.post('/api/v1/admin/channel-sku-map', requirePermission('orders'), route(async (req, res, db) => {
        res.status(201).json({ success: true, ...(await require('./agentic/order-aggregator').mapSku(db, { channel: req.body?.channel, externalSku: String(req.body?.external_sku || '').trim(), productId: req.body?.product_id, variant: req.body?.variant || '' }, req.staff.id)) });
    }));
    app.post('/api/v1/admin/agents/refine', requirePermission('agents'), route(async (req, res, db) => {
        await transaction(db, tx => enqueue(tx, `refine:manual:${Date.now()}`, 'leads.refine', {}));
        res.status(202).json({ success: true });
    }));
    app.get('/api/v1/admin/guardian/decisions', requirePermission('audit'), route(async (req, res, db) => {
        res.json({ success: true, decisions: (await db.execute("SELECT agent, action, subject, verdict, reasons, created_at FROM guardian_decisions WHERE verdict != 'pass' ORDER BY created_at DESC LIMIT 100")).rows });
    }));
    app.get('/api/v1/admin/legacy/campaigns', requirePermission('agents'), route(async (req, res, db) => {
        res.json({ success: true, ...(await require('./legacy-campaigns').campaignArchive(db)) });
    }));
    app.post('/api/v1/admin/legacy/campaigns/import', requirePermission('agents'), legacyCampaignUpload, route(async (req, res, db) => {
        if (!req.file?.buffer) fail(400, 'اختر ملف قاعدة البيانات القديمة أولاً.');
        const report = await require('./legacy-campaigns').importLegacyCampaigns(db, req.file.buffer, req.staff.id, { apply: req.body.apply === 'true' });
        res.json({ success: true, ...report });
    }));
    app.get('/health/ready', route(async (req, res, db) => {
        require('./commerce').shippingFee();
        if (production() && (!(process.env.STORE_ADMIN_SESSION_SECRET?.length >= 32) || !(process.env.STAFF_MFA_KEY?.length >= 32) || !/^https:\/\//.test(process.env.BASE_URL || ''))) fail(503, 'Production identity or origin configuration missing');
        await db.execute('SELECT 1');
        res.json({ status: 'ready' });
    }));
    app.post('/api/v1/carts/quote', route(async (req, res, db) => {
        await enforceLimit(db, `quote:${req.ip}`, 120, 60000);
        res.json({ success: true, quote: await require('./commerce').quote(db, req.body.items) });
    }));
    app.get('/api/v1/admin/inventory', requirePermission('inventory'), route(async (req, res, db) => {
        res.json({ success: true, inventory: (await db.execute('SELECT inventory.*, store_products.name, store_products.unit FROM inventory JOIN store_products ON store_products.id = inventory.product_id ORDER BY store_products.name LIMIT 1000')).rows });
    }));
    app.post('/api/v1/admin/inventory/:id/adjustments', requirePermission('inventory'), route(async (req, res, db) => {
        const key = req.headers['idempotency-key'];
        if (!/^[A-Za-z0-9_-]{16,128}$/.test(key || '')) fail(400, 'Idempotency-Key required');
        const recount = Object.hasOwn(req.body, 'on_hand');
        if (recount && Object.hasOwn(req.body, 'delta')) fail(400, 'اختر الجرد الفعلي أو حركة إضافة وخصم، وليس الاثنين معاً.');
        // A shared receipt table protects manual adjustments against repeated HTTP submissions.
        const payload = JSON.stringify({ id: req.params.id, delta: req.body.delta, reason: req.body.reason, actor: req.staff.id, ...(recount ? { on_hand: req.body.on_hand, expected_on_hand: req.body.expected_on_hand } : {}) });
        const hash = crypto.createHash('sha256').update(payload).digest('hex');
        // The stock adjustment service supports execution in an existing transaction.
        await transaction(db, async tx => {
            const existing = (await tx.execute({ sql: 'SELECT request_hash FROM operation_receipts WHERE key = ?', args: [key] })).rows[0];
            if (existing) { if (existing.request_hash !== hash) fail(409, 'Idempotency conflict'); return; }
            if (recount) await reconcileStockInTransaction(tx, req.params.id, req.body.on_hand, req.body.expected_on_hand, req.body.reason, req.staff.id);
            else await adjustStockInTransaction(tx, req.params.id, req.body.delta, req.body.reason, req.staff.id);
            await tx.execute({ sql: 'INSERT INTO operation_receipts VALUES (?, ?)', args: [key, hash] });
        });
        invalidateCatalog();
        res.json({ success: true });
    }));
    app.post('/api/v1/admin/inventory/bulk-cartons', requirePermission('inventory'), route(async (req, res, db) => {
        const key = req.headers['idempotency-key'];
        if (!/^[A-Za-z0-9_-]{16,128}$/.test(key || '')) fail(400, 'Idempotency-Key required');
        const cartons = req.body?.cartons === undefined ? 100 : Number(req.body.cartons);
        const reason = String(req.body?.reason || `تعبئة رصيد كل الأصناف إلى ${cartons} كرتونة`).trim();
        const payload = JSON.stringify({ action: 'bulk-cartons', cartons, reason, actor: req.staff.id });
        const hash = crypto.createHash('sha256').update(payload).digest('hex');
        let result = null;
        await transaction(db, async tx => {
            const existing = (await tx.execute({ sql: 'SELECT request_hash FROM operation_receipts WHERE key = ?', args: [key] })).rows[0];
            if (existing) { if (existing.request_hash !== hash) fail(409, 'Idempotency conflict'); result = { replayed: true }; return; }
            result = await setMinimumCartonStockInTransaction(tx, cartons, { reason, actor: req.staff.id });
            await tx.execute({ sql: 'INSERT INTO operation_receipts VALUES (?, ?)', args: [key, hash] });
        });
        invalidateCatalog();
        res.json({ success: true, ...result });
    }));
    app.get('/api/v1/admin/operations', requirePermission('audit'), route(async (req, res, db) => {
        const jobs = (await db.execute('SELECT status, COUNT(*) AS count FROM jobs GROUP BY status')).rows;
        const campaigns = (await db.execute('SELECT status, COUNT(*) AS count FROM marketing_campaigns GROUP BY status')).rows;
        const oldest = (await db.execute("SELECT MIN(created_at) AS created_at FROM jobs WHERE status IN ('pending', 'running')")).rows[0];
        const stock = (await db.execute('SELECT COUNT(*) AS count FROM inventory WHERE on_hand - reserved <= low_stock')).rows[0];
        const heartbeat = (await db.execute("SELECT value FROM system_state WHERE key = 'worker_heartbeat'")).rows[0];
        // created_at is stored in UTC, so the sales window is a rolling 24 hours rather than a calendar day.
        const sales = (await db.execute(`SELECT
            COUNT(CASE WHEN created_at >= datetime('now', '-1 day') AND status <> 'cancelled' THEN 1 END) AS orders24h,
            COALESCE(SUM(CASE WHEN created_at >= datetime('now', '-1 day') AND status <> 'cancelled' THEN COALESCE(total_minor, CAST(ROUND(total * 100) AS INTEGER)) END), 0) AS value24hMinor,
            COUNT(CASE WHEN status = 'pending' THEN 1 END) AS pendingOrders,
            COUNT(CASE WHEN status NOT IN ('delivered', 'returned', 'cancelled') THEN 1 END) AS openOrders
            FROM store_orders`)).rows[0];
        res.json({
            success: true, jobs, campaigns, worker: await require('./worker-status').status(db), oldestJobAgeMs: oldest.created_at ? Date.now() - oldest.created_at : 0, workerHeartbeatAgeMs: heartbeat ? Date.now() - heartbeat.value : null, lowStockProducts: stock.count,
            orders: { last24h: Number(sales.orders24h), valueLast24hMinor: Number(sales.value24hMinor), pending: Number(sales.pendingOrders), open: Number(sales.openOrders) }
        });
    }));
    app.get('/api/v1/admin/audit', requirePermission('audit'), route(async (req, res, db) => {
        const formatter = require('./audit-format');
        const rows = (await db.execute('SELECT * FROM audit_log ORDER BY id DESC LIMIT 100')).rows;
        res.json({ success: true, entries: await formatter.formatEntries(db, rows) });
    }));
    // Live activity feed: readable entries, optional category filter and "newer than id" polling.
    app.get('/api/v1/admin/activity', requirePermission('audit'), route(async (req, res, db) => {
        const formatter = require('./audit-format');
        const limit = Math.min(Math.max(Number(req.query.limit) || 60, 1), 200);
        const afterId = Number(req.query.after) || 0;
        const rows = (await db.execute({ sql: 'SELECT * FROM audit_log WHERE id > ? ORDER BY id DESC LIMIT ?', args: [afterId, limit * (req.query.agent || (req.query.category && req.query.category !== 'all') ? 10 : 3)] })).rows;
        let entries = await formatter.formatEntries(db, rows);
        if (req.query.category && req.query.category !== 'all') entries = entries.filter(entry => entry.category === req.query.category);
        if (req.query.agent) entries = entries.filter(entry => entry.actor === `agent:${req.query.agent}` || (entry.action === 'agent.control' && entry.resource === req.query.agent));
        entries = entries.slice(0, limit);
        const since = Date.now() - 86400000;
        const sentToday = (await db.execute({ sql: "SELECT COUNT(*) AS count FROM audit_log WHERE action = 'agent.whatsapp.sent' AND created_at > ?", args: [since] })).rows[0].count;
        const searchesToday = (await db.execute({ sql: "SELECT COUNT(*) AS count FROM audit_log WHERE action IN ('agent.search', 'staff.search') AND created_at > ?", args: [since] })).rows[0].count;
        const heartbeat = (await db.execute("SELECT value FROM system_state WHERE key = 'worker_heartbeat'")).rows[0];
        const agents = (await require('./agent-roster').overview(db)).agents; // same source as the agents page
        res.json({ success: true, entries, agents, stats: { sentToday: Number(sentToday), searchesToday: Number(searchesToday), workerHeartbeatAgeMs: heartbeat ? Date.now() - heartbeat.value : null } });
    }));
    // Records staff page navigation and searches for quality assurance and security review.
    app.post('/api/v1/admin/activity/track', requirePermission('support'), route(async (req, res, db) => {
        const kind = req.body?.kind;
        if (!['page_view', 'search'].includes(kind)) fail(400, 'Invalid activity kind');
        await enforceLimit(db, 'activity-track:' + req.staff.id, 120, 60000);
        const page = String(req.body.page || '').slice(0, 120);
        const query = String(req.body.query || '').slice(0, 200);
        await transaction(db, tx => audit(tx, req.staff.id, kind === 'search' ? 'staff.search' : 'staff.page_view', kind === 'search' ? query || '-' : page || '-', kind === 'search' ? { page } : {}));
        res.json({ success: true });
    }));
    // The live feed now lives inside the unified agents page; the old address keeps working.
    app.get('/store/activity', (req, res) => res.redirect(302, '/store/agents#activity'));
    app.get('/api/v1/admin/jobs', requirePermission('audit'), route(async (req, res, db) => {
        res.json({ success: true, jobs: (await db.execute("SELECT id, type, status, attempts, available_at, last_error FROM jobs WHERE status != 'done' ORDER BY created_at LIMIT 100")).rows });
    }));
    app.post('/api/v1/admin/jobs/:id/retry', requirePermission('agents'), route(async (req, res, db) => {
        await transaction(db, async tx => {
            const result = await tx.execute({ sql: "UPDATE jobs SET status = 'pending', attempts = 0, available_at = ?, last_error = NULL WHERE id = ? AND status = 'dead'", args: [Date.now(), req.params.id] });
            if (!Number(result.rowsAffected)) fail(409, 'Job is not dead');
            await audit(tx, req.staff.id, 'job.retried', req.params.id);
        });
        res.json({ success: true });
    }));
    app.get('/api/v1/admin/marketing/campaigns', requirePermission('agents'), route(async (req, res, db) => {
        const campaigns = (await db.execute('SELECT * FROM marketing_campaigns ORDER BY updated_at DESC LIMIT 200')).rows;
        res.json({ success: true, campaigns });
    }));
    app.post('/api/v1/admin/marketing/campaigns', requirePermission('agents'), route(async (req, res, db) => {
        const campaign = require('./marketing').validateCampaign(req.body || {});
        const id = crypto.randomUUID();
        const now = Date.now();
        await transaction(db, async tx => {
            await tx.execute({ sql: "INSERT INTO marketing_campaigns(id, title, sector, channel, product_type, message, status, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'draft', ?, ?, ?)", args: [id, campaign.title, campaign.sector, campaign.channel, campaign.product_type, campaign.message, req.staff.id, now, now] });
            await audit(tx, req.staff.id, 'marketing.campaign.created', id, { sector: campaign.sector, channel: campaign.channel });
        });
        res.status(201).json({ success: true, id });
    }));
    app.patch('/api/v1/admin/marketing/campaigns/:id', requirePermission('agents'), route(async (req, res, db) => {
        const id = req.params.id;
        const body = req.body || {};
        const existing = (await db.execute({ sql: 'SELECT * FROM marketing_campaigns WHERE id = ?', args: [id] })).rows[0];
        if (!existing) fail(404, 'Campaign not found');
        const hasContent = ['title', 'sector', 'channel', 'product_type', 'message'].some(key => Object.hasOwn(body, key));
        if (hasContent && existing.status !== 'draft') fail(409, 'Only draft campaigns can be edited');
        const campaign = hasContent ? require('./marketing').validateCampaign({ ...existing, ...body }) : existing;
        const nextStatus = body.status ?? existing.status;
        const allowed = { draft: ['draft', 'ready'], ready: ['ready', 'draft', 'archived'], archived: ['archived'] };
        if (!allowed[existing.status]?.includes(nextStatus)) fail(400, 'Invalid campaign status transition');
        await transaction(db, async tx => {
            await tx.execute({ sql: 'UPDATE marketing_campaigns SET title = ?, sector = ?, channel = ?, product_type = ?, message = ?, status = ?, updated_at = ? WHERE id = ?', args: [campaign.title, campaign.sector, campaign.channel, campaign.product_type, campaign.message, nextStatus, Date.now(), id] });
            await audit(tx, req.staff.id, hasContent ? 'marketing.campaign.updated' : 'marketing.campaign.status', id, { status: nextStatus });
        });
        res.json({ success: true });
    }));
    app.post('/api/v1/admin/marketing/proposals', requirePermission('agents'), route(async (req, res, db) => {
        const marketing = require('./marketing');
        const campaign = marketing.validateCampaign({ ...req.body, message: marketing.draftMessage(req.body?.sector, req.body?.product_type) });
        const taskId = await require('./agents').propose(db, 'marketing', `campaign:${crypto.randomUUID()}`, { sector: campaign.sector, channel: campaign.channel, product_type: campaign.product_type }, { tool: 'campaign_draft', ...campaign }, 'marketing-v1');
        res.status(201).json({ success: true, taskId });
    }));
    app.get('/api/v1/admin/agents', requirePermission('agents'), route(async (req, res, db) => {
        res.json({ success: true, controls: (await db.execute('SELECT * FROM agent_controls')).rows, tasks: (await db.execute('SELECT * FROM agent_tasks ORDER BY created_at DESC LIMIT 100')).rows });
    }));
    // ---- Public channel endpoints (no staff session: authenticated by signature / secret / signed link) ----
    const social = require('./channels/social');
    app.get('/webhooks/meta', route(async (req, res, db) => {
        const env = await require('./integration-settings').environment(db);
        const ok = req.query['hub.mode'] === 'subscribe' && env.META_VERIFY_TOKEN && social.safeEqual(req.query['hub.verify_token'], env.META_VERIFY_TOKEN);
        ok ? res.status(200).type('text/plain').send(String(req.query['hub.challenge'] || '')) : res.sendStatus(403);
    }));
    app.post('/webhooks/meta', route(async (req, res, db) => {
        const env = await require('./integration-settings').environment(db);
        if (!social.verifyMetaSignature(req.rawBody, req.headers['x-hub-signature-256'], env.META_APP_SECRET)) return res.sendStatus(403);
        await social.ingest(db, social.parseMeta(req.body));
        res.sendStatus(200); // Meta retries anything that is not 200, and duplicates are ignored by external id
    }));
    app.post('/webhooks/telegram', route(async (req, res, db) => {
        const env = await require('./integration-settings').environment(db);
        if (!social.verifyTelegramSecret(req.headers['x-telegram-bot-api-secret-token'], env.TELEGRAM_WEBHOOK_SECRET)) return res.sendStatus(403);
        await social.ingest(db, social.parseTelegram(req.body));
        res.sendStatus(200);
    }));
    const unsubscribe = require('./unsubscribe');
    const unsubscribePage = (title, body, token) => `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><style>body{font-family:Tahoma,Arial,sans-serif;background:#f1f5f9;display:grid;place-items:center;min-height:100vh;margin:0}main{background:#fff;border-radius:16px;padding:28px;max-width:420px;width:calc(100% - 32px);text-align:center;box-shadow:0 12px 32px #0f172a14}button{background:#047857;color:#fff;border:0;border-radius:10px;padding:11px 22px;font:inherit;font-weight:700;cursor:pointer}</style></head><body><main><h1 style="font-size:20px;color:#064e3b">${title}</h1><p>${body}</p>${token ? `<form method="post" action="/unsubscribe"><input type="hidden" name="t" value="${token}"><button>تأكيد إيقاف الرسائل</button></form>` : ''}</main></body></html>`;
    const tokenFrom = value => /^[A-Za-z0-9_.-]{1,400}$/.test(String(value || '')) ? String(value) : '';
    app.get('/unsubscribe', (req, res) => {
        const token = tokenFrom(req.query.t);
        unsubscribe.readToken(token) ? res.send(unsubscribePage('إيقاف رسائل الزمردة', 'اضغط للتأكيد وسنتوقف عن مراسلتك نهائياً.', token)) : res.status(400).send(unsubscribePage('رابط غير صالح', 'الرابط غير صحيح أو منتهي.'));
    });
    app.post('/unsubscribe', route(async (req, res, db) => {
        const contact = unsubscribe.readToken(tokenFrom(req.body?.t || req.query.t)); // one-click mail clients POST with the token in the query
        if (!contact) return res.status(400).send(unsubscribePage('رابط غير صالح', 'الرابط غير صحيح أو منتهي.'));
        await unsubscribe.optOut(db, contact);
        res.send(unsubscribePage('تم الإيقاف', 'لن نراسلك مرة أخرى. نعتذر عن أي إزعاج.'));
    }));
    // ---- Staff: outbox ----
    app.get('/api/v1/admin/outbox', requirePermission('agents'), route(async (req, res, db) => {
        res.json({ success: true, messages: await require('./outbox').list(db, { status: req.query.status ? String(req.query.status) : undefined }) });
    }));
    app.post('/api/v1/admin/outbox/:id/cancel', requirePermission('agents'), route(async (req, res, db) => {
        await require('./outbox').cancel(db, req.params.id, req.staff.id); res.json({ success: true });
    }));
    app.post('/api/v1/admin/outbox/:id/retry', requirePermission('agents'), route(async (req, res, db) => {
        await require('./outbox').retry(db, req.params.id, req.staff.id); res.json({ success: true });
    }));
    // Unified agent management: one overview feeds the whole agents page (state, controls, queue, counts).
    app.get('/api/v1/admin/integrations', requirePermission('agents'), route(async (req, res, db) => {
        res.json({ success: true, ...(await require('./integration-settings').describe(db)) });
    }));
    app.put('/api/v1/admin/integrations', requirePermission('agents'), route(async (req, res, db) => {
        res.json({ success: true, ...(await require('./integration-settings').save(db, req.body?.values || {}, req.body?.remove || [], req.staff.id)) });
    }));
    app.post('/api/v1/admin/integrations/telegram/register', requirePermission('agents'), route(async (req, res, db) => {
        await enforceLimit(db, `integration-register:${req.staff.id}`, 3, 60000);
        res.json(await require('./integration-settings').registerTelegram(db, req.staff.id));
    }));
    app.get('/api/v1/admin/agents/overview', requirePermission('agents'), route(async (req, res, db) => {
        res.json({ success: true, ...(await require('./agent-roster').overview(db)) });
    }));
    app.post('/api/v1/admin/commander/ask', requirePermission('agents'), route(async (req, res, db) => {
        const question = req.body?.question;
        if (typeof question !== 'string' || !question.trim() || question.length > 300) return res.status(400).json({ error: 'اكتب سؤالاً من 1 إلى 300 حرف.' });
        const overview = await require('./agent-roster').overview(db);
        res.json({ success: true, answer: require('./commander-assistant').answer(overview, question) });
    }));
    app.get('/api/v1/admin/agents/:agent/settings', requirePermission('agents'), route(async (req, res, db) => {
        const roster = require('./agent-roster');
        if (!roster.KEYS.has(req.params.agent) || req.params.agent === 'global') fail(404, 'Agent not found');
        const settings = require('./agent-settings');
        const config = await settings.get(db, req.params.agent);
        res.json({ success: true, fields: settings.describe(req.params.agent, config) });
    }));
    app.put('/api/v1/admin/agents/:agent/settings', requirePermission('agents'), route(async (req, res, db) => {
        const roster = require('./agent-roster');
        if (!roster.KEYS.has(req.params.agent) || req.params.agent === 'global') fail(404, 'Agent not found');
        res.json({ success: true, settings: await require('./agent-settings').save(db, req.params.agent, req.body?.settings || {}, req.staff.id) });
    }));
    app.patch('/api/v1/admin/agents/:agent', requirePermission('agents'), route(async (req, res, db) => {
        await require('./agent-roster').setPaused(db, req.params.agent, req.body?.paused, req.staff.id, req.body?.reason);
        res.json({ success: true });
    }));
    app.post('/api/v1/admin/agents/run-all', requirePermission('agents'), route(async (req, res, db) => {
        await enforceLimit(db, `agent-run-all:${req.staff.id}`, 1, 60000);
        res.json({ success: true, ...(await require('./agent-roster').runAllNow(db, req.staff.id)) });
    }));
    app.post('/api/v1/admin/agents/:agent/run', requirePermission('agents'), route(async (req, res, db) => {
        await enforceLimit(db, `agent-run:${req.staff.id}`, 20, 600000);
        res.json({ success: true, ...(await require('./agent-roster').runNow(db, req.params.agent, req.staff.id, String(req.body?.option || 'default'))) });
    }));
    app.post('/api/v1/admin/agents/:agent/review-all', requirePermission('agents'), route(async (req, res, db) => {
        res.json({ success: true, ...(await require('./agent-roster').reviewAll(db, req.params.agent, req.body?.decision, req.staff.id)) });
    }));
    app.post('/api/v1/admin/agent-tasks/:id/review', requirePermission('agents'), route(async (req, res, db) => {
        await review(db, req.params.id, req.body.decision, req.staff.id);
        res.json({ success: true });
    }));
    app.post('/api/v1/support/tickets', route(async (req, res, db) => {
        await enforceLimit(db, `support:${req.ip}`, 5, 600000);
        const message = req.body.message;
        if (typeof message !== 'string' || message.trim().length < 3 || message.length > 2000) fail(400, 'Invalid support message');
        const id = crypto.randomUUID();
        await transaction(db, async tx => {
            await tx.execute({ sql: 'INSERT INTO support_tickets(id, message, created_at) VALUES (?, ?, ?)', args: [id, message.trim(), Date.now()] });
            await enqueue(tx, `support:${id}`, 'support.created', { ticketId: id });
        });
        res.status(201).json({ success: true, ticketId: id });
    }));
    app.get('/api/v1/admin/support', requirePermission('support'), route(async (req, res, db) => {
        res.json({ success: true, tickets: (await db.execute('SELECT * FROM support_tickets ORDER BY created_at DESC LIMIT 100')).rows });
    }));
    app.post('/api/v1/admin/customer-recovery', requirePermission('support'), route(async (req, res, db) => {
        await enforceLimit(db, `recovery:staff:${req.staff.id}`, 10, 3600000);
        const token = await require('./recovery').issue(db, req.body, req.staff.id);
        res.json({ success: true, token });
    }));
    app.post('/api/store/customer/password-reset', route(async (req, res, db) => {
        await enforceLimit(db, `recovery:ip:${req.ip}`, 10, 900000);
        await require('./recovery').reset(db, req.body);
        res.json({ success: true });
    }));
    app.patch('/api/v1/admin/support/:id', requirePermission('support'), route(async (req, res, db) => {
        if (!['open', 'resolved'].includes(req.body.status)) fail(400, 'Invalid status');
        await transaction(db, async tx => {
            const result = await tx.execute({ sql: 'UPDATE support_tickets SET status = ? WHERE id = ?', args: [req.body.status, req.params.id] });
            if (!Number(result.rowsAffected)) fail(404, 'Ticket not found');
            await audit(tx, req.staff.id, 'support.status', req.params.id, { status: req.body.status });
        });
        res.json({ success: true });
    }));
    app.post('/api/v1/admin/orders/:number/collection', requirePermission('orders'), route(async (req, res, db) => {
        const { amount_minor: amount, reference } = req.body;
        if (!Number.isSafeInteger(amount) || amount < 0 || typeof reference !== 'string' || reference.length < 3 || reference.length > 120) fail(400, 'Invalid collection');
        await transaction(db, async tx => {
            const order = (await tx.execute({ sql: 'SELECT status, total_minor FROM store_orders WHERE order_number = ?', args: [req.params.number] })).rows[0];
            if (!order || order.status !== 'delivered' || order.total_minor !== amount) fail(409, 'Collection must match a delivered order total');
            const existing = (await tx.execute({ sql: 'SELECT * FROM cod_collections WHERE order_number = ?', args: [req.params.number] })).rows[0];
            if (existing) { if (existing.reference !== reference || existing.amount_minor !== amount) fail(409, 'Collection already recorded'); return; }
            await tx.execute({ sql: 'INSERT INTO cod_collections VALUES (?, ?, ?, ?, ?)', args: [req.params.number, amount, reference, req.staff.id, Date.now()] });
            await audit(tx, req.staff.id, 'cod.collected', req.params.number, { amount_minor: amount, reference });
        });
        res.json({ success: true });
    }));
}
module.exports = { install };
