const { transaction } = require('./storage');

const migrations = [
    [1, [
        `ALTER TABLE store_orders ADD COLUMN total_minor INTEGER`,
        `ALTER TABLE store_orders ADD COLUMN idempotency_key TEXT`,
        `ALTER TABLE store_orders ADD COLUMN request_hash TEXT`,
        `ALTER TABLE store_orders ADD COLUMN reservation_expires_at INTEGER`,
        `ALTER TABLE store_orders ADD COLUMN stock_state TEXT NOT NULL DEFAULT 'legacy'`,
        `UPDATE store_orders SET total_minor = CAST(ROUND(total * 100) AS INTEGER)`,
        `CREATE UNIQUE INDEX store_order_idempotency ON store_orders(idempotency_key)`,
        `CREATE TABLE inventory (product_id TEXT PRIMARY KEY, on_hand INTEGER NOT NULL DEFAULT 0 CHECK(on_hand >= 0), reserved INTEGER NOT NULL DEFAULT 0 CHECK(reserved >= 0 AND reserved <= on_hand), low_stock INTEGER NOT NULL DEFAULT 5)`,
        `CREATE TABLE inventory_history (id INTEGER PRIMARY KEY AUTOINCREMENT, product_id TEXT NOT NULL, delta INTEGER NOT NULL, reason TEXT NOT NULL, actor TEXT NOT NULL, created_at INTEGER NOT NULL)`,
        `CREATE TABLE audit_log (id INTEGER PRIMARY KEY AUTOINCREMENT, actor TEXT NOT NULL, action TEXT NOT NULL, resource TEXT NOT NULL, details TEXT NOT NULL, created_at INTEGER NOT NULL)`,
        `CREATE TABLE jobs (id TEXT PRIMARY KEY, type TEXT NOT NULL, payload TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', attempts INTEGER NOT NULL DEFAULT 0, available_at INTEGER NOT NULL, lease_until INTEGER, lease_token TEXT, last_error TEXT, created_at INTEGER NOT NULL)`,
        `CREATE INDEX jobs_due ON jobs(status, available_at)`,
        `CREATE TABLE staff (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, name TEXT NOT NULL, role TEXT NOT NULL, password_hash TEXT NOT NULL, password_salt TEXT NOT NULL, totp_secret TEXT NOT NULL, last_totp_step INTEGER NOT NULL DEFAULT -1, disabled INTEGER NOT NULL DEFAULT 0)`,
        `CREATE TABLE staff_sessions (token_hash TEXT PRIMARY KEY, staff_id TEXT NOT NULL, csrf TEXT NOT NULL, expires_at INTEGER NOT NULL)`,
        `CREATE TABLE rate_limits (bucket TEXT PRIMARY KEY, hits INTEGER NOT NULL, reset_at INTEGER NOT NULL)`,
        `CREATE TABLE agent_controls (agent TEXT PRIMARY KEY, paused INTEGER NOT NULL DEFAULT 0)`,
        `INSERT INTO agent_controls(agent, paused) VALUES ('global', 1), ('inventory', 0), ('orders', 0), ('support', 0)`,
        `CREATE TABLE agent_tasks (id TEXT PRIMARY KEY, agent TEXT NOT NULL, source_id TEXT NOT NULL, version TEXT NOT NULL, evidence TEXT NOT NULL, proposal TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'proposed', approved_by TEXT, created_at INTEGER NOT NULL, UNIQUE(agent, source_id))`,
        `CREATE TABLE support_tickets (id TEXT PRIMARY KEY, customer_id TEXT, message TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open', created_at INTEGER NOT NULL)`,
        `CREATE TABLE customer_recovery (token_hash TEXT PRIMARY KEY, customer_id TEXT NOT NULL, expires_at INTEGER NOT NULL, used INTEGER NOT NULL DEFAULT 0)`,
        `CREATE TABLE cod_collections (order_number TEXT PRIMARY KEY, amount_minor INTEGER NOT NULL, reference TEXT NOT NULL UNIQUE, actor TEXT NOT NULL, created_at INTEGER NOT NULL)`,
        `CREATE TABLE operation_receipts (key TEXT PRIMARY KEY, request_hash TEXT NOT NULL)`
    ]],
    [2, [
        `ALTER TABLE store_orders ADD COLUMN subtotal_minor INTEGER`,
        `ALTER TABLE store_orders ADD COLUMN shipping_minor INTEGER NOT NULL DEFAULT 0`,
        `UPDATE store_orders SET subtotal_minor = total_minor`,
        `CREATE TABLE legacy_records (source_hash TEXT NOT NULL, table_name TEXT NOT NULL, row_number INTEGER NOT NULL, data TEXT NOT NULL, PRIMARY KEY(source_hash, table_name, row_number))`,
        `CREATE TABLE import_runs (source_hash TEXT PRIMARY KEY, report TEXT NOT NULL, created_at INTEGER NOT NULL)`,
        `CREATE TABLE system_state (key TEXT PRIMARY KEY, value INTEGER NOT NULL)`
    ]],
    [3, [
        `CREATE TABLE marketing_campaigns (id TEXT PRIMARY KEY, title TEXT NOT NULL, sector TEXT NOT NULL, channel TEXT NOT NULL, product_type TEXT NOT NULL, message TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'draft', created_by TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)`,
        `CREATE INDEX marketing_campaigns_recent ON marketing_campaigns(updated_at DESC)`,
        `INSERT INTO agent_controls(agent, paused) VALUES ('marketing', 0)`
    ]],
    [4, [
        `CREATE TABLE leads (id TEXT PRIMARY KEY, contact_key TEXT NOT NULL UNIQUE, channel TEXT NOT NULL, name TEXT NOT NULL DEFAULT '', sector TEXT NOT NULL DEFAULT 'unknown', source TEXT NOT NULL DEFAULT 'manual', stage TEXT NOT NULL DEFAULT 'new', notes TEXT NOT NULL DEFAULT '', consent INTEGER NOT NULL DEFAULT 0, opted_out INTEGER NOT NULL DEFAULT 0, last_contact_at INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)`,
        `CREATE INDEX leads_sector_stage ON leads(sector, stage)`,
        `CREATE TABLE message_templates (id TEXT PRIMARY KEY, sector TEXT NOT NULL, body TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL, UNIQUE(sector, body))`,
        `CREATE TABLE affiliates (phone TEXT PRIMARY KEY, name TEXT NOT NULL, supervisor_phone TEXT, role TEXT NOT NULL DEFAULT 'representative', sales_count INTEGER NOT NULL DEFAULT 0, commission_minor INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL)`,
        `CREATE TABLE affiliate_sales (id TEXT PRIMARY KEY, rep_phone TEXT NOT NULL, amount_minor INTEGER NOT NULL, direct_minor INTEGER NOT NULL, override_minor INTEGER NOT NULL, supervisor_phone TEXT, created_by TEXT NOT NULL, created_at INTEGER NOT NULL)`,
        `INSERT INTO agent_controls(agent, paused) VALUES ('manager', 0), ('ads', 0), ('sales', 0), ('affiliate', 0)`
    ]],
    [5, [
        `CREATE TABLE price_list_items (list TEXT NOT NULL, item_key TEXT NOT NULL, period TEXT NOT NULL, barcode TEXT, name TEXT NOT NULL, brand TEXT NOT NULL DEFAULT '', category TEXT NOT NULL DEFAULT '', pack TEXT NOT NULL DEFAULT '', units_per_carton INTEGER, unit_minor INTEGER, carton_minor INTEGER, unit_tax_minor INTEGER, carton_tax_minor INTEGER, consumer_minor INTEGER, source TEXT NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY(list, item_key))`,
        `CREATE INDEX price_list_barcode ON price_list_items(barcode)`
    ]],
    [6, [
        `ALTER TABLE staff ADD COLUMN login_mode TEXT NOT NULL DEFAULT 'totp'`,
        `CREATE TABLE email_login_codes (email TEXT PRIMARY KEY, code_hash TEXT NOT NULL, expires_at INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL)`
    ]],
    // Fallback image storage used when Vercel Blob is not configured.
    [7, [
        `CREATE TABLE product_images (id TEXT PRIMARY KEY, mime TEXT NOT NULL, data TEXT NOT NULL, created_at INTEGER NOT NULL)`
    ]],
    // Agentic foundation: Guardian (#20), Data Refinement (#2), Order Aggregator (#13).
    [8, [
        `CREATE TABLE do_not_contact (contact_key TEXT PRIMARY KEY, reason TEXT NOT NULL, source TEXT NOT NULL DEFAULT 'manual', created_by TEXT NOT NULL, created_at INTEGER NOT NULL)`,
        `INSERT OR IGNORE INTO do_not_contact(contact_key, reason, source, created_by, created_at) SELECT contact_key, 'opt_out', 'lead', 'migration', created_at FROM leads WHERE opted_out = 1`,
        `CREATE TABLE guardian_limits (agent TEXT NOT NULL, action TEXT NOT NULL, daily_limit INTEGER NOT NULL CHECK(daily_limit >= 0), PRIMARY KEY(agent, action))`,
        `CREATE TABLE guardian_usage (day TEXT NOT NULL, agent TEXT NOT NULL, action TEXT NOT NULL, count INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(day, agent, action))`,
        `CREATE TABLE guardian_decisions (id TEXT PRIMARY KEY, agent TEXT NOT NULL, action TEXT NOT NULL, subject TEXT NOT NULL, verdict TEXT NOT NULL, reasons TEXT NOT NULL, task_id TEXT, created_at INTEGER NOT NULL)`,
        `CREATE INDEX guardian_decisions_recent ON guardian_decisions(created_at)`,
        `CREATE INDEX guardian_decisions_agent ON guardian_decisions(agent, verdict)`,
        `CREATE TABLE channel_orders (id TEXT PRIMARY KEY, channel TEXT NOT NULL, external_id TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'received', payload TEXT NOT NULL, raw_hash TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '', order_number TEXT, received_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, UNIQUE(channel, external_id))`,
        `CREATE INDEX channel_orders_status ON channel_orders(status, updated_at)`,
        `CREATE TABLE channel_sku_map (channel TEXT NOT NULL, external_sku TEXT NOT NULL, product_id TEXT NOT NULL, variant TEXT NOT NULL DEFAULT '', PRIMARY KEY(channel, external_sku))`,
        `INSERT INTO agent_controls(agent, paused) VALUES ('refinement', 0), ('aggregator', 0)`,
        `INSERT INTO guardian_limits(agent, action, daily_limit) VALUES ('aggregator', 'import_order', 200), ('refinement', 'apply_fixes', 20), ('*', 'outreach_whatsapp', 30), ('*', 'outreach_email', 100)`
    ]],
    // Unified agent management: standalone agents (WhatsApp, scraper) get real controls, and every pause records who/why/when.
    [9, [
        `ALTER TABLE agent_controls ADD COLUMN paused_reason TEXT NOT NULL DEFAULT ''`,
        `ALTER TABLE agent_controls ADD COLUMN paused_by TEXT`,
        `ALTER TABLE agent_controls ADD COLUMN paused_at INTEGER`,
        `INSERT OR IGNORE INTO agent_controls(agent, paused) VALUES ('whatsapp', 0), ('scraper', 0)`
    ]],
    // Real channels: one durable outbox for WhatsApp, email and social replies; inbound messages from webhooks.
    [10, [
        `CREATE TABLE outbox (id TEXT PRIMARY KEY, channel TEXT NOT NULL, recipient TEXT NOT NULL, subject TEXT NOT NULL DEFAULT '', body TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'outreach', agent TEXT NOT NULL, sector TEXT NOT NULL DEFAULT '', product_type TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'queued', attempts INTEGER NOT NULL DEFAULT 0, last_error TEXT NOT NULL DEFAULT '', task_id TEXT, window_expires_at INTEGER, available_at INTEGER NOT NULL, sent_at INTEGER, created_at INTEGER NOT NULL, UNIQUE(task_id, recipient))`,
        `CREATE INDEX outbox_due ON outbox(channel, status, available_at)`,
        `CREATE TABLE inbound_messages (id TEXT PRIMARY KEY, channel TEXT NOT NULL, sender_id TEXT NOT NULL, text TEXT NOT NULL, external_id TEXT NOT NULL, received_at INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'new', UNIQUE(channel, external_id))`,
        `INSERT OR IGNORE INTO agent_controls(agent, paused) VALUES ('outreach', 0), ('email', 0), ('social', 0)`,
        `INSERT OR IGNORE INTO guardian_limits(agent, action, daily_limit) VALUES ('social', 'reply_social', 500)`
    ]],
    // Staff-managed, non-secret agent tuning. Credentials remain environment-only.
    [11, [
        `CREATE TABLE agent_settings (agent TEXT PRIMARY KEY, settings TEXT NOT NULL DEFAULT '{}', updated_by TEXT, updated_at INTEGER)`
    ]],
    [12, [
        `CREATE TABLE integration_secrets (name TEXT PRIMARY KEY, encrypted_value TEXT NOT NULL, updated_by TEXT NOT NULL, updated_at INTEGER NOT NULL)`
    ]],
    [13, [
        `CREATE TABLE tenders (id TEXT PRIMARY KEY, title TEXT NOT NULL, issuer TEXT NOT NULL, deadline TEXT NOT NULL, requirements TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'new' CHECK(status IN ('new','reviewing','pursuing','closed')), created_by TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)`,
        `CREATE INDEX tenders_deadline ON tenders(status, deadline)`
    ]],
    [14, [
        `ALTER TABLE leads ADD COLUMN sales_draft_stage TEXT`
    ]],
    [15, [
        `CREATE TABLE suppliers (id TEXT PRIMARY KEY, name TEXT NOT NULL, contact TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL)`,
        `CREATE TABLE purchase_orders (id TEXT PRIMARY KEY, supplier_id TEXT NOT NULL REFERENCES suppliers(id), status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','approved','received','cancelled')), total_minor INTEGER NOT NULL CHECK(total_minor >= 0), notes TEXT NOT NULL DEFAULT '', created_by TEXT NOT NULL, approved_by TEXT, received_by TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)`,
        `CREATE TABLE purchase_order_lines (order_id TEXT NOT NULL REFERENCES purchase_orders(id), product_id TEXT NOT NULL REFERENCES store_products(id), name_snapshot TEXT NOT NULL, quantity INTEGER NOT NULL CHECK(quantity > 0), unit_minor INTEGER NOT NULL CHECK(unit_minor >= 0), PRIMARY KEY(order_id, product_id))`,
        `CREATE TABLE goods_receipts (id TEXT PRIMARY KEY, order_id TEXT NOT NULL UNIQUE REFERENCES purchase_orders(id), reference TEXT NOT NULL UNIQUE, created_by TEXT NOT NULL, created_at INTEGER NOT NULL)`,
        `CREATE TABLE purchasing_requests (key TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, result TEXT NOT NULL)`,
        `CREATE INDEX purchase_orders_recent ON purchase_orders(created_at)`
    ]],
    // Repair only the known damaged seed text; preserve staff edits, prices and inventory.
    [16, [
        `UPDATE store_products SET name = 'رونزا حماية مزدوجة 20 منديل' WHERE id = 'care-protect-20' AND name = 'رونزا حماية مزدوج�� 20 منديل'`,
        `UPDATE store_products SET variants = replace(variants, 'أ��فال ولد', 'أطفال ولد') WHERE id = 'baby-120' AND variants LIKE '%أ��فال ولد%'`
    ]],
    [17, [
        `ALTER TABLE jobs ADD COLUMN priority INTEGER NOT NULL DEFAULT 0`,
        `CREATE TABLE commander_tasks (id TEXT PRIMARY KEY, idempotency_key TEXT NOT NULL UNIQUE, request_hash TEXT NOT NULL, created_by TEXT NOT NULL, creator_agent TEXT NOT NULL, assigned_agent TEXT NOT NULL, type TEXT NOT NULL, input TEXT NOT NULL, source TEXT NOT NULL, expected_outcome TEXT NOT NULL, priority INTEGER NOT NULL, due_at INTEGER NOT NULL, expires_at INTEGER, depends_on TEXT REFERENCES commander_tasks(id), status TEXT NOT NULL CHECK(status IN ('NEW','ASSIGNED','RUNNING','AWAITING_APPROVAL','APPROVED','EXECUTING','COMPLETED','FAILED','REJECTED','CANCELLED','EXPIRED')), attempts INTEGER NOT NULL DEFAULT 0, generation INTEGER NOT NULL DEFAULT 0, result TEXT, last_error TEXT, reviewed_by TEXT, reviewed_at INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)`,
        `CREATE INDEX commander_tasks_status_due ON commander_tasks(status, due_at)`,
        `CREATE TABLE commander_events (id INTEGER PRIMARY KEY AUTOINCREMENT, task_id TEXT NOT NULL REFERENCES commander_tasks(id), actor TEXT NOT NULL, from_status TEXT, to_status TEXT NOT NULL, details TEXT NOT NULL, created_at INTEGER NOT NULL)`,
        `CREATE INDEX commander_events_task ON commander_events(task_id, id)`,
        `CREATE TABLE crm_notes (id TEXT PRIMARY KEY REFERENCES commander_tasks(id), lead_id TEXT NOT NULL REFERENCES leads(id), note TEXT NOT NULL, created_by TEXT NOT NULL, created_at INTEGER NOT NULL)`,
        `CREATE INDEX crm_notes_lead ON crm_notes(lead_id, created_at)`,
        `CREATE TABLE crm_opportunities (id TEXT PRIMARY KEY, lead_id TEXT NOT NULL REFERENCES leads(id), title TEXT NOT NULL, stage TEXT NOT NULL CHECK(stage IN ('new','qualified','quoted','won','lost')), value_minor INTEGER NOT NULL CHECK(value_minor >= 0), owner TEXT NOT NULL, source_task_id TEXT NOT NULL UNIQUE REFERENCES commander_tasks(id), created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)`,
        `CREATE INDEX crm_opportunities_lead ON crm_opportunities(lead_id, stage)`,
        `INSERT OR IGNORE INTO agent_controls(agent, paused) VALUES ('pricing', 1), ('bi', 1), ('crm', 1), ('distribution', 1), ('procurement', 1)`
    ]],
    // Commander agents start paused until their tools were tested; staff asked for every agent to run, and the global switch still gates all of them.
    [18, [
        `UPDATE agent_controls SET paused = 0 WHERE agent IN ('pricing','bi','crm','distribution','procurement') AND paused_by IS NULL`
    ]],
    // Lead scoring and routing (rules-based; see lib/lead-scoring.js) and the indexes the forecast and scoring scans rely on.
    [19, [
        `ALTER TABLE leads ADD COLUMN score INTEGER NOT NULL DEFAULT 0`,
        `ALTER TABLE leads ADD COLUMN priority TEXT NOT NULL DEFAULT 'cold'`,
        `ALTER TABLE leads ADD COLUMN route TEXT NOT NULL DEFAULT 'nurture'`,
        `ALTER TABLE leads ADD COLUMN scored_at INTEGER`,
        `CREATE INDEX leads_score ON leads(score DESC)`,
        `CREATE INDEX store_orders_created ON store_orders(created_at)`,
        `CREATE INDEX store_orders_phone ON store_orders(customer_phone)`
    ]],
    // Verquote page agent: monitors the supplier quotes dashboard and proposes staff reviews.
    [20, [
        `INSERT OR IGNORE INTO agent_controls(agent, paused) VALUES ('verquote', 0)`,
        `INSERT OR IGNORE INTO guardian_limits(agent, action, daily_limit) VALUES ('verquote', 'verquote.review', 100)`
    ]],
    // Verquote submissions at hypermarket prices with the 10% cash-payment discount.
    [21, [
        `INSERT OR IGNORE INTO guardian_limits(agent, action, daily_limit) VALUES ('verquote', 'verquote.submit', 100)`
    ]],
    // UNGM agent: searches UN procurement notices for our product lines and proposes bids at
    // hypermarket prices with the 10% cash discount, for staff approval.
    [22, [
        `INSERT OR IGNORE INTO agent_controls(agent, paused) VALUES ('ungm', 0)`,
        `INSERT OR IGNORE INTO guardian_limits(agent, action, daily_limit) VALUES ('ungm', 'ungm.review', 100), ('ungm', 'ungm.submit', 100)`
    ]]
];

async function migrate(database) {
    await database.execute('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL)');
    for (const [version, statements] of migrations) {
        await transaction(database, async tx => {
            if ((await tx.execute({ sql: 'SELECT version FROM schema_migrations WHERE version = ?', args: [version] })).rows.length) return;
            for (const sql of statements) await tx.execute(sql);
            await tx.execute({ sql: 'INSERT INTO schema_migrations VALUES (?, ?)', args: [version, Date.now()] });
        });
    }
}
module.exports = { migrate, migrations };
