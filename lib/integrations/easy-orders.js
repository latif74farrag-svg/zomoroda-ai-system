// Easy Orders integration. Free intake path: staff export CSV/JSON from the Easy Orders dashboard
// (app.easy-orders.net) and upload it; orders then flow through the Order Aggregator + Guardian
// like every other channel. A future live adapter can follow lib/integrations/shopify.js when the
// merchant provides the public-API base URL and token — it must stay off by default and never
// invent prices, contacts or order ids.
const { parseJson, parseCsv, splitCsv } = require('./file-channel');

function configured(env = process.env) {
    return Boolean(env.EASY_ORDERS_API_URL && env.EASY_ORDERS_API_TOKEN);
}
function parseExport(text, format) {
    if (format === 'json') return parseJson(text);
    if (format === 'csv') return parseCsv(text);
    return parseCsv(text);
}
module.exports = { configured, parseExport, parseJson, parseCsv, splitCsv };
