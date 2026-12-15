// Verquote agent: monitors the supplier quotes page on verquote.com and proposes a staff-review task
// for each new quote. The page needs a logged-in session, so the scraping itself is done by the
// standalone Playwright script (scripts/agents/verquote_agent.js), which writes the observed quotes
// into system_state. This agent only reads that state and proposes; it never posts anything itself.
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
}];

class VerquoteAgent extends BaseAgent {
    constructor() { super({ name: 'verquote', version: 'rules-v1', tools }); }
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
        const outcome = await this.submit(ctx, {
            sourceId: `verquote:${ctx.now}`, action: 'verquote.review', subject: `verquote:${fresh.map(q => q.id).join(',')}`,
            evidence: { quotes: fresh, url: DEFAULT_QUOTES_URL, count: fresh.length },
            proposal: { tool: 'review_quotes', title: `مراجعة ${fresh.length} عرض سعر جديد على Verquote`, quotes: fresh }
        });
        if (outcome.blocked) {
            const { audit } = require('../commerce');
            const { transaction } = require('../storage');
            await transaction(ctx.db, tx => audit(tx, 'agent:verquote', 'verquote.blocked', outcome.verdict.reasons.map(r => r.code).join(','), {}));
        }
    }
}
module.exports = new VerquoteAgent();
module.exports.DEFAULT_QUOTES_URL = DEFAULT_QUOTES_URL;
module.exports.STATE_KEY = STATE_KEY;
