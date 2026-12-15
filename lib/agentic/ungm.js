// UNGM agent: searches UN Global Marketplace procurement notices for our product lines (wipes,
// tissues, hygiene/sanitation, cleaning) — EGYPT ONLY. Each match is priced at the FULL
// hypermarket list (no discount) and converted to USD when the tender asks for USD. Any
// quantity is acceptable. Searching itself is done by the standalone Playwright script
// (scripts/agents/ungm_agent.js), which writes the observed notices into system_state;
// submitting a bid needs the logged-in vendor session, so approved bids are queued in
// system_state (ungm_pending_submissions) for that script to post. This agent never posts.
const { BaseAgent } = require('./base-agent');
const { fail } = require('../commerce');
const { priceQuoteRequest } = require('./verquote');

const SEARCH_URL = 'https://www.ungm.org/Public/Notice';
const VENDOR_HOME_URL = 'https://www.ungm.org/Vendor/Home';
const STATE_KEY = 'ungm_tenders'; // system_state key written by the standalone search script
const PENDING_KEY = 'ungm_pending_submissions'; // approved bids waiting for the browser script
const HYPERMARKET_LIST = 'hypermarkets';
const TARGET_COUNTRY = 'Egypt'; // staff decision 2026-12-15: Egypt-only opportunities
const FX_URL = 'https://open.er-api.com/v6/latest/USD'; // live EGP-per-USD rate (no key needed)
const FX_FALLBACK_RATE = 54.257702; // last observed rate, used only if the fetch fails

// EGP piasters -> USD cents at the given rate (EGP per USD): (piastres/100) EGP / rate * 100 = piastres/rate.
function toUsdCents(egpMinor, rate) { return Math.round(Number(egpMinor) / Number(rate)); }

const tools = [{
    name: 'review_tenders', kind: 'propose', action: 'ungm.review',
    validate(args) {
        if (!Array.isArray(args.tenders) || !args.tenders.length || args.tenders.length > 50) fail(400, 'Invalid tenders list');
        for (const tender of args.tenders) {
            if (!tender.id || !tender.title) fail(400, 'Each tender needs an id and a title');
        }
        return args;
    },
    async run(ctx, args) {
        // Execution only records the tenders as seen; staff follow up on the UNGM vendor portal.
        const { audit } = require('../commerce');
        for (const tender of args.tenders) {
            await ctx.db.execute({ sql: "INSERT INTO system_state(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", args: [`ungm_seen:${tender.id}`, String(ctx.now)] });
        }
        await audit(ctx.db, `agent:ungm`, 'ungm.reviewed', args.tenders.map(t => t.id).join(','), { count: args.tenders.length });
        return { ok: true };
    }
}, {
    // Approved at either checkpoint, the bid jumps the queue: it joins system_state as a pending
    // submission; the standalone browser script posts it through the logged-in vendor session.
    name: 'submit_bid', kind: 'propose', action: 'ungm.submit',
    validate(args) {
        if (!args.tenderId || args.list !== 'hypermarkets' || Number(args.discountBps) !== 0) fail(400, 'Invalid bid submission');
        if (args.country && args.country !== 'Egypt') fail(400, 'UNGM bids are Egypt-only');
        if (!['EGP', 'USD'].includes(String(args.currency || 'EGP').toUpperCase())) fail(400, 'Unsupported bid currency');
        if (String(args.currency || 'EGP').toUpperCase() === 'USD' && (!Number.isFinite(Number(args.fxRate)) || Number(args.fxRate) <= 0)) fail(400, 'USD bids need an exchange rate');
        if (!Array.isArray(args.lines) || !args.lines.length || args.lines.length > 50) fail(400, 'Invalid bid lines');
        for (const line of args.lines) {
            if (!line.item_key || !Number.isSafeInteger(Number(line.unit_minor)) || Number(line.unit_minor) <= 0) fail(400, 'Invalid bid line');
        }
        return args;
    },
    async run(ctx, args) {
        const { audit } = require('../commerce');
        const row = (await ctx.db.execute({ sql: 'SELECT value FROM system_state WHERE key = ?', args: [PENDING_KEY] })).rows[0];
        const queue = row ? JSON.parse(row.value) : [];
        if (!queue.some(entry => entry.taskId === ctx.task.id)) {
            queue.push({
                tenderId: String(args.tenderId), list: args.list, discountBps: 0, country: 'Egypt',
                currency: String(args.currency || 'EGP').toUpperCase(), fxRate: args.fxRate || null,
                tenderUrl: args.tenderUrl || '',
                lines: args.lines.map(line => ({
                    item_key: line.item_key, name: line.name || line.item_key,
                    base_minor: line.base_minor, unit_minor: line.unit_minor,
                    unit: line.unit || 'ج.م', pack: line.pack || ''
                })),
                taskId: ctx.task.id, approvedBy: ctx.task.approved_by, queuedAt: ctx.now
            });
            await ctx.db.execute({ sql: "INSERT INTO system_state(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", args: [PENDING_KEY, JSON.stringify(queue.slice(-200))] });
        }
        await ctx.db.execute({ sql: "INSERT INTO system_state(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", args: [`ungm_seen:${args.tenderId}`, String(ctx.now)] });
        await audit(ctx.db, 'agent:ungm', 'ungm.queued', String(args.tenderId), { taskId: ctx.task.id, approvedBy: ctx.task.approved_by, lines: args.lines.length, queued: queue.length });
        return { ok: true };
    }
}];

// Deadline (ms) of a scraped notice, or null when the scraper could not parse one.
function deadlineTs(tender) {
    const ts = Date.parse(tender.deadlineISO || tender.deadline || '');
    return Number.isFinite(ts) ? ts : null;
}

const EGYPT_RE = /egypt|مصر/i;
function tenderCountry(tender) {
    return String(tender.country || tender.deliveryCountry || tender.buyerCountry || tender.location || '').trim();
}
// Egypt-only (staff decision): an explicitly non-Egypt tender is out of scope and skipped.
// A tender with no country captured is kept (Guardian does not block it) until the browser
// script's country column is calibrated on the real search page.
function isOutOfScopeCountry(tender) {
    const country = tenderCountry(tender);
    return Boolean(country) && !EGYPT_RE.test(country);
}
async function fetchFxRate() {
    try {
        const res = await fetch(FX_URL);
        const json = await res.json();
        const rate = Number(json && json.rates && json.rates.EGP);
        if (Number.isFinite(rate) && rate > 0) return { rate, source: 'live' };
    } catch (_) { /* fall through to the last observed rate */ }
    return { rate: FX_FALLBACK_RATE, source: 'fallback' };
}

class UngmAgent extends BaseAgent {
    constructor() { super({ name: 'ungm', version: 'rules-v2', tools }); }
    async plan(ctx, job) {
        const row = (await ctx.db.execute({ sql: 'SELECT value FROM system_state WHERE key = ?', args: [STATE_KEY] })).rows[0];
        if (!row) return; // the search script has not run yet
        const tenders = JSON.parse(row.value);
        if (!Array.isArray(tenders) || !tenders.length) return;
        const { audit } = require('../commerce');
        const fresh = [];
        for (const tender of tenders) {
            const seen = (await ctx.db.execute({ sql: 'SELECT value FROM system_state WHERE key = ?', args: [`ungm_seen:${tender.id}`] })).rows[0];
            if (seen) continue;
            // An expired notice can never be bid on; record it as seen so it is not reprocessed.
            const deadline = deadlineTs(tender);
            if (deadline && deadline < ctx.now) {
                await ctx.db.execute({ sql: "INSERT INTO system_state(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", args: [`ungm_seen:${tender.id}`, String(ctx.now)] });
                await audit(ctx.db, 'agent:ungm', 'ungm.expired_skipped', String(tender.id), { deadline: tender.deadlineISO || tender.deadline });
                continue;
            }
            // Egypt-only: tenders with an explicitly non-Egypt delivery/buyer country are skipped.
            // Any quantity is acceptable, so there is deliberately no minimum-size filter here.
            if (isOutOfScopeCountry(tender)) {
                await ctx.db.execute({ sql: "INSERT INTO system_state(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", args: [`ungm_seen:${tender.id}`, String(ctx.now)] });
                await audit(ctx.db, 'agent:ungm', 'ungm.out_of_scope_country', String(tender.id), { country: tenderCountry(tender), title: tender.title });
                continue;
            }
            fresh.push(tender);
        }
        if (!fresh.length) return;
        const items = (await ctx.db.execute({ sql: 'SELECT * FROM price_list_items WHERE list = ?', args: [HYPERMARKET_LIST] })).rows;
        const unpriced = [];
        let fx = null; // fetched lazily, once per run, only when a tender needs USD
        for (const tender of fresh) {
            // priceQuoteRequest applies the Verquote 10% cash discount; UNGM is FULL price
            // (staff decision), so override unit_minor with the EGP base (or its USD cents).
            const matched = priceQuoteRequest({ id: tender.id, title: tender.title, unitType: tender.unitType || '' }, items);
            if (!matched) { unpriced.push(tender); continue; }
            const baseMinor = Number(matched.base_minor);
            const requestedCurrency = String(tender.currency || 'EGP').toUpperCase();
            const currency = requestedCurrency === 'EGP' ? 'EGP' : 'USD';
            if (currency === 'USD' && !fx) fx = await fetchFxRate();
            const line = { ...matched, unit_minor: currency === 'USD' ? toUsdCents(baseMinor, fx.rate) : baseMinor };
            const outcome = await this.submit(ctx, {
                sourceId: `ungm-submit:${tender.id}`, action: 'ungm.submit', subject: `ungm:${tender.id}`,
                evidence: { tender, line, list: HYPERMARKET_LIST, discountBps: 0, country: TARGET_COUNTRY, currency, fxRate: currency === 'USD' ? fx.rate : null, fxSource: currency === 'USD' ? fx.source : null, url: tender.href || SEARCH_URL },
                proposal: { tool: 'submit_bid', tenderId: String(tender.id), list: HYPERMARKET_LIST, discountBps: 0, country: TARGET_COUNTRY, currency, fxRate: currency === 'USD' ? fx.rate : null, tenderUrl: tender.href || '', lines: [line], title: `تقديم عرض UNGM بسعر الهايبر الكامل (${currency === 'USD' ? 'بالدولار' : 'بالجنيه'}) — ${tender.id}` }
            });
            if (outcome.blocked) {
                const { transaction } = require('../storage');
                await transaction(ctx.db, tx => audit(tx, 'agent:ungm', 'ungm.blocked', outcome.verdict.reasons.map(r => r.code).join(','), { tenderId: tender.id }));
            }
        }
        // Notices that could not be priced from the hypermarket list still go to staff for manual review.
        if (unpriced.length) {
            const outcome = await this.submit(ctx, {
                sourceId: `ungm:${ctx.now}`, action: 'ungm.review', subject: `ungm:${unpriced.map(t => t.id).join(',')}`,
                evidence: { tenders: unpriced, url: SEARCH_URL, count: unpriced.length, reason: 'no_hypermarket_match' },
                proposal: { tool: 'review_tenders', title: `مراجعة يدوية: ${unpriced.length} فرصة UNGM بدون مطابقة في قائمة الهايبر`, tenders: unpriced }
            });
            if (outcome.blocked) {
                const { transaction } = require('../storage');
                await transaction(ctx.db, tx => audit(tx, 'agent:ungm', 'ungm.blocked', outcome.verdict.reasons.map(r => r.code).join(','), {}));
            }
        }
    }
}
module.exports = new UngmAgent();
module.exports.deadlineTs = deadlineTs;
module.exports.toUsdCents = toUsdCents;
module.exports.fetchFxRate = fetchFxRate;
module.exports.isOutOfScopeCountry = isOutOfScopeCountry;
module.exports.TARGET_COUNTRY = TARGET_COUNTRY;
module.exports.HYPERMARKET_LIST = HYPERMARKET_LIST;
module.exports.SEARCH_URL = SEARCH_URL;
module.exports.VENDOR_HOME_URL = VENDOR_HOME_URL;
module.exports.STATE_KEY = STATE_KEY;
module.exports.PENDING_KEY = PENDING_KEY;

