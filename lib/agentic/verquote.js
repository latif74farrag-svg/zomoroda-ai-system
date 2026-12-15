// Verquote agent: monitors the supplier quotes page on verquote.com, prices each new request at the
// hypermarket list with a 10% cash-payment discount, and proposes the offer for staff approval.
// The page needs a logged-in session, so scraping/submitting itself is done by the standalone
// Playwright script (scripts/agents/verquote_agent.js). Approved submissions are queued in
// system_state (verquote_pending_submissions) for that script to post; this agent never posts itself.
const { BaseAgent } = require('./base-agent');
const { fail } = require('../commerce');

const DEFAULT_QUOTES_URL = 'https://verquote.com/vendor-dashboard/supplier/quotes/3226';
const STATE_KEY = 'verquote_quotes'; // system_state key written by the standalone scraper

const tools = [{
    name: 'review_quotes', kind: 'propose', action: 'verquote.review',
    validate(args) {
        if (!Array.isArray(args.quotes) || !args.quotes.length || args.quotes.length > 50) fail(400, 'Invalid quotes list');
        for (const quote of args.quotes) {
            if (!quote.id || !quote.title) fail(400, 'Each quote needs an id and a title');
        }
        return args;
    },
    async run(ctx, args) {
        // Execution only records the review as seen; the staff member acts on the Verquote dashboard.
        const { audit } = require('../commerce');
        for (const quote of args.quotes) {
            await ctx.db.execute({ sql: "INSERT INTO system_state(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", args: [`verquote_seen:${quote.id}`, String(ctx.now)] });
        }
        await audit(ctx.db, `agent:verquote`, 'verquote.reviewed', args.quotes.map(q => q.id).join(','), { count: args.quotes.length });
        return { ok: true };
    }
}, {
    // Approved at either checkpoint, the offer joins system_state as a pending submission; the
    // standalone browser script posts it to Verquote (it needs the logged-in session).
    name: 'submit_quote', kind: 'propose', action: 'verquote.submit',
    validate(args) {
        if (!args.quoteId || args.list !== 'hypermarkets' || Number(args.discountBps) !== 1000) fail(400, 'Invalid quote submission');
        if (!Array.isArray(args.lines) || !args.lines.length || args.lines.length > 50) fail(400, 'Invalid quote lines');
        for (const line of args.lines) {
            if (!line.item_key || !Number.isSafeInteger(Number(line.unit_minor)) || Number(line.unit_minor) <= 0) fail(400, 'Invalid quote line');
        }
        return args;
    },
    async run(ctx, args) {
        const { audit } = require('../commerce');
        const key = 'verquote_pending_submissions';
        const row = (await ctx.db.execute({ sql: 'SELECT value FROM system_state WHERE key = ?', args: [key] })).rows[0];
        const queue = row ? JSON.parse(row.value) : [];
        if (!queue.some(entry => entry.taskId === ctx.task.id)) {
            queue.push({
                quoteId: String(args.quoteId), list: args.list, discountBps: 1000, paymentMethod: 'cash',
                lines: args.lines.map(line => ({
                    item_key: line.item_key, name: line.name || line.item_key,
                    base_minor: line.base_minor, unit_minor: line.unit_minor,
                    unit: line.unit || 'ج.م', pack: line.pack || ''
                })),
                taskId: ctx.task.id, approvedBy: ctx.task.approved_by, queuedAt: ctx.now
            });
            await ctx.db.execute({ sql: "INSERT INTO system_state(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", args: [key, JSON.stringify(queue.slice(-200))] });
        }
        await ctx.db.execute({ sql: "INSERT INTO system_state(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", args: [`verquote_seen:${args.quoteId}`, String(ctx.now)] });
        await audit(ctx.db, 'agent:verquote', 'verquote.queued', String(args.quoteId), { taskId: ctx.task.id, approvedBy: ctx.task.approved_by, lines: args.lines.length, queued: queue.length });
        return { ok: true };
    }
}];

const CASH_DISCOUNT_BPS = 1000; // 10% off for cash payment
const HYPERMARKET_LIST = 'hypermarkets';

// Price a scraped quote row from the hypermarket list: match the product, take its unit/carton
// price, apply the 10% cash discount. Returns null when the row cannot be matched or priced.
function priceQuoteRequest(quote, items) {
    const { findItem } = require('../price-lists');
    // Unit words (carton/pack) describe the quantity type, not the product name, so drop them
    // before matching or a carton request would never match any item.
    const request = String(quote.title || quote.name || '').replace(/كرتون|كرتونة|carton|كرتونه/gi, '').trim();
    const item = findItem(items, request);
    if (!item) return null;
    const carton = /كرتون|كرتونة|carton/i.test(`${quote.title || ''} ${quote.unitType || ''}`);
    const base = carton ? Number(item.carton_minor) : Number(item.unit_minor);
    if (!base) return null;
    const unitMinor = Math.round(base * (1 - CASH_DISCOUNT_BPS / 10000));
    return {
        item_key: item.item_key, name: item.name, base_minor: base, unit_minor: unitMinor,
        carton: Boolean(carton), pack: item.pack || '', list: HYPERMARKET_LIST
    };
}

class VerquoteAgent extends BaseAgent {
    constructor() { super({ name: 'verquote', version: 'rules-v2', tools }); }
    async plan(ctx, job) {
        const row = (await ctx.db.execute({ sql: 'SELECT value FROM system_state WHERE key = ?', args: [STATE_KEY] })).rows[0];
        if (!row) return; // the scraper has not run yet
        const quotes = JSON.parse(row.value);
        if (!Array.isArray(quotes) || !quotes.length) return;
        const fresh = [];
        for (const quote of quotes) {
            const seen = (await ctx.db.execute({ sql: 'SELECT value FROM system_state WHERE key = ?', args: [`verquote_seen:${quote.id}`] })).rows[0];
            if (!seen) fresh.push(quote);
        }
        if (!fresh.length) return;
        const items = (await ctx.db.execute({ sql: 'SELECT * FROM price_list_items WHERE list = ?', args: [HYPERMARKET_LIST] })).rows;
        const unpriced = [];
        for (const quote of fresh) {
            const line = priceQuoteRequest(quote, items);
            if (!line) { unpriced.push(quote); continue; }
            const outcome = await this.submit(ctx, {
                sourceId: `verquote-submit:${quote.id}`, action: 'verquote.submit', subject: `verquote:${quote.id}`,
                evidence: { quote, line, list: HYPERMARKET_LIST, discountBps: CASH_DISCOUNT_BPS, paymentMethod: 'cash', url: DEFAULT_QUOTES_URL },
                proposal: { tool: 'submit_quote', quoteId: String(quote.id), list: HYPERMARKET_LIST, discountBps: CASH_DISCOUNT_BPS, paymentMethod: 'cash', lines: [line], title: `تقديم عرض Verquote بسعر الهايبر (خصم كاش 10%) — #${quote.id}` }
            });
            if (outcome.blocked) {
                const { audit } = require('../commerce');
                const { transaction } = require('../storage');
                await transaction(ctx.db, tx => audit(tx, 'agent:verquote', 'verquote.blocked', outcome.verdict.reasons.map(r => r.code).join(','), { quoteId: quote.id }));
            }
        }
        // Rows that could not be priced from the hypermarket list still go to staff for manual review.
        if (unpriced.length) {
            const outcome = await this.submit(ctx, {
                sourceId: `verquote:${ctx.now}`, action: 'verquote.review', subject: `verquote:${unpriced.map(q => q.id).join(',')}`,
                evidence: { quotes: unpriced, url: DEFAULT_QUOTES_URL, count: unpriced.length, reason: 'no_hypermarket_match' },
                proposal: { tool: 'review_quotes', title: `مراجعة يدوية: ${unpriced.length} طلب Verquote بدون مطابقة في قائمة الهايبر`, quotes: unpriced }
            });
            if (outcome.blocked) {
                const { audit } = require('../commerce');
                const { transaction } = require('../storage');
                await transaction(ctx.db, tx => audit(tx, 'agent:verquote', 'verquote.blocked', outcome.verdict.reasons.map(r => r.code).join(','), {}));
            }
        }
    }
}
module.exports = new VerquoteAgent();
module.exports.priceQuoteRequest = priceQuoteRequest;
module.exports.CASH_DISCOUNT_BPS = CASH_DISCOUNT_BPS;
module.exports.HYPERMARKET_LIST = HYPERMARKET_LIST;
module.exports.DEFAULT_QUOTES_URL = DEFAULT_QUOTES_URL;
module.exports.STATE_KEY = STATE_KEY;
