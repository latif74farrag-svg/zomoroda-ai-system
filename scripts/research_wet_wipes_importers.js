/**
 * One-shot public-web research for potential wet-wipes importers and distributors.
 * Search results are leads to verify, not proof of import activity or permission to contact.
 */
const fs = require('node:fs');
const path = require('node:path');
const XLSX = require('xlsx');
const { ROOT_DIR, RUNTIME_DIR, searchPublicPlatformTargets } = require('../lib/agents/social-agent-base');

const SEARCHES = [
  { country: 'Saudi Arabia', region: 'GCC', query: 'wet wipes importer distributor Saudi Arabia personal care products' },
  { country: 'United Arab Emirates', region: 'GCC', query: 'wet wipes importer distributor UAE baby care wholesale' },
  { country: 'Jordan', region: 'Middle East', query: 'wet wipes importer distributor Jordan hygiene products' },
  { country: 'Iraq', region: 'Middle East', query: 'wet wipes importer distributor Iraq tissue hygiene products' },
  { country: 'Kenya', region: 'East Africa', query: 'wet wipes importer distributor Kenya baby care wholesaler' },
  { country: 'Ghana', region: 'West Africa', query: 'wet wipes importer distributor Ghana personal care products' },
  { country: 'Qatar', region: 'GCC', query: 'wet wipes importer distributor Qatar hygiene products' },
  { country: 'Kuwait', region: 'GCC', query: 'wet wipes importer distributor Kuwait baby wipes wholesale' },
  { country: 'South Africa', region: 'Southern Africa', query: 'wet wipes importer distributor South Africa FMCG hygiene' },
  { country: 'Nigeria', region: 'West Africa', query: 'wet wipes importer distributor Nigeria baby care FMCG' },
  { country: 'Morocco', region: 'North Africa', query: 'wet wipes importer distributor Morocco hygiene personal care' },
  { country: 'Tunisia', region: 'North Africa', query: 'wet wipes importer distributor Tunisia hygiene wholesale' },
  { country: 'Lebanon', region: 'Middle East', query: 'wet wipes importer distributor Lebanon personal care wholesale' },
  { country: 'Oman', region: 'GCC', query: 'wet wipes importer distributor Oman hygiene FMCG' },
  { country: 'Bahrain', region: 'GCC', query: 'wet wipes importer distributor Bahrain personal care' },
  { country: 'Egypt', region: 'North Africa', query: 'wet wipes importer distributor Egypt hygiene FMCG' },
  { country: 'Turkey', region: 'Middle East / Europe', query: 'wet wipes importer distributor Turkey hygiene personal care' },
  { country: 'Malaysia', region: 'Southeast Asia', query: 'wet wipes importer distributor Malaysia personal care hygiene' },
  { country: 'Singapore', region: 'Southeast Asia', query: 'wet wipes importer distributor Singapore baby care' },
  { country: 'Indonesia', region: 'Southeast Asia', query: 'wet wipes importer distributor Indonesia baby hygiene' },
  { country: 'Philippines', region: 'Southeast Asia', query: 'wet wipes importer distributor Philippines hygiene FMCG' },
  { country: 'Vietnam', region: 'Southeast Asia', query: 'wet wipes importer distributor Vietnam baby care wholesale' },
  { country: 'Thailand', region: 'Southeast Asia', query: 'wet wipes importer distributor Thailand personal care' },
  { country: 'India', region: 'South Asia', query: 'wet wipes importer distributor India baby hygiene wholesale' },
  { country: 'Pakistan', region: 'South Asia', query: 'wet wipes importer distributor Pakistan personal care' },
  { country: 'Bangladesh', region: 'South Asia', query: 'wet wipes importer distributor Bangladesh FMCG' },
  { country: 'Colombia', region: 'Latin America', query: 'wet wipes importer distributor Colombia hygiene products' },
  { country: 'Mexico', region: 'Latin America', query: 'wet wipes importer distributor Mexico personal care' },
  { country: 'Brazil', region: 'Latin America', query: 'wet wipes importer distributor Brazil hygiene FMCG' },
  { country: 'Chile', region: 'Latin America', query: 'wet wipes importer distributor Chile personal care' },
  { country: 'Peru', region: 'Latin America', query: 'wet wipes importer distributor Peru baby care' },
  { country: 'Argentina', region: 'Latin America', query: 'wet wipes importer distributor Argentina hygiene wholesale' },
  { country: 'Germany', region: 'Europe', query: 'wet wipes importer distributor Germany hygiene wholesale' },
  { country: 'Netherlands', region: 'Europe', query: 'wet wipes importer distributor Netherlands personal care' },
  { country: 'Italy', region: 'Europe', query: 'wet wipes importer distributor Italy baby hygiene' },
  { country: 'Portugal', region: 'Europe', query: 'wet wipes importer distributor Portugal hygiene FMCG' },
  { country: 'France', region: 'Europe', query: 'wet wipes importer distributor France personal care' },
  { country: 'Spain', region: 'Europe', query: 'wet wipes importer distributor Spain baby wipes wholesale' },
  { country: 'United Kingdom', region: 'Europe', query: 'wet wipes importer distributor UK baby care hygiene' },
  { country: 'Poland', region: 'Europe', query: 'wet wipes importer distributor Poland personal care wholesale' },
  { country: 'United States', region: 'North America', query: 'wet wipes importer distributor USA baby hygiene wholesale' },
];

// First-party company pages reviewed for this initial run. These prove category fit,
// not that the company currently imports from abroad or will buy a new supplier.
const VERIFIED_CANDIDATES = [
  { company: 'Sam West Distributors Ltd', country: 'Kenya', region: 'East Africa', website: 'https://samwest.co.ke/catalogue/group/wet-wipes', public_email: '', evidence: 'Official wholesale catalogue lists 33 wet-wipe SKUs and carton ordering.' },
  { company: 'IVO Ghana Limited', country: 'Ghana', region: 'West Africa', website: 'https://www.ivogh.com/', public_email: 'info@ivogh.com', evidence: 'Official site describes nationwide distribution and lists multiple baby wet-wipe products.' },
  { company: 'LOJ Trading', country: 'Jordan', region: 'Middle East', website: 'https://loj-trading.com/', public_email: '', evidence: 'Official site describes FMCG distribution across Jordan and lists ENJOY wet wipes among distributed brands.' },
  { company: 'uCare', country: 'Saudi Arabia', region: 'GCC', website: 'https://info.ucare.sa/', public_email: 'procurement@ucare.sa', evidence: 'Official site describes personal-care wholesale/distribution, direct sourcing, and B2B supplier partnerships.' },
  { company: 'Mezzan Holding', country: 'Kuwait', region: 'GCC', website: 'https://www.mezzan.com/our-company/our-brands/', public_email: '', evidence: 'Official brand page identifies Mezzan as Kuwait distributor for Huggies, a wipes brand.' },
  { company: 'RFI Hygiene General Trading LLC', country: 'United Arab Emirates', region: 'GCC', website: 'https://www.rfigt.com/', public_email: '', evidence: 'Official site describes a Dubai-based hygiene supplier with wet wipes and GCC retail/distributor coverage.' },
];

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const COMTRADE_MARKETS = [
  ['Saudi Arabia', 682], ['United Arab Emirates', 784], ['Jordan', 400], ['Iraq', 368],
  ['Kenya', 404], ['Ghana', 288], ['Qatar', 634], ['Kuwait', 414],
  ['South Africa', 710], ['Nigeria', 566], ['Morocco', 504], ['Tunisia', 788],
  ['Lebanon', 422], ['Oman', 512], ['Bahrain', 48], ['Egypt', 818],
  ['Turkey', 792], ['Malaysia', 458], ['Singapore', 702], ['Indonesia', 360],
  ['Philippines', 608], ['Vietnam', 704], ['Thailand', 764], ['India', 356],
  ['Pakistan', 586], ['Bangladesh', 50], ['Colombia', 170], ['Mexico', 484],
  ['Brazil', 76], ['Chile', 152], ['Peru', 604], ['Argentina', 32],
  ['Germany', 276], ['Netherlands', 528], ['Italy', 380], ['Portugal', 620],
  ['France', 250], ['Spain', 724], ['United Kingdom', 826], ['Poland', 616],
  ['United States', 840],
];
const COMTRADE_FALLBACK = {
  'Saudi Arabia': { '5603': { cif_usd: 130735704.998, quantity: 38482651.797, period: '2024' }, '330790': { cif_usd: 34312243.409, quantity: 10495739.15, period: '2024' } },
  'United Arab Emirates': { '5603': { cif_usd: 35962247.599, quantity: 8071985.686, period: '2024' } },
  'Malaysia': { '5603': { cif_usd: 131101244.377, quantity: 43121142.761, period: '2024' } },
  'South Africa': { '5603': { cif_usd: 89662463.882, quantity: 28856138.58, period: '2024' } },
  'Portugal': { '5603': { cif_usd: 80900814.236, quantity: 18329521.877, period: '2024' } },
  'Jordan': { '5603': { cif_usd: 17098089.864, quantity: 7664798.64, period: '2024' } },
  'Qatar': { '330790': { cif_usd: 7209509.876, quantity: 1425231.64, period: '2024' } },
  'Pakistan': { '4818': { cif_usd: 5948499.518, quantity: 3493694.591, period: '2024' } },
  'Tunisia': { '330790': { cif_usd: 5284483.904, quantity: 457392.625, period: '2024' } },
  'Lebanon': { '330790': { cif_usd: 1126888, quantity: 97536.537, period: '2024' } },
  'Nigeria': { '4818': { cif_usd: 904611.133, quantity: 643046.032, period: '2024' } },
  'Ghana': { '4818': { cif_usd: 6428975.298, quantity: 7693779.639, period: '2024' } },
  'Germany': { '6307': { cif_usd: 1479837150.562, quantity: 206670242.455, period: '2024' } },
  'Netherlands': { '330790': { cif_usd: 101839772.552, quantity: 11995136, period: '2024' } },
  'Italy': { '330790': { cif_usd: 95947652.678, quantity: 11915952, period: '2024' } },
};
const decode = (value) => value
  .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&#x27;/g, "'")
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>');

async function extractPublicEmail(website) {
  if (!/^https?:\/\//i.test(website || '')) return '';
  try {
    const response = await fetch(website, {
      headers: { 'User-Agent': 'ZomorodaExportResearch/1.0' },
      signal: AbortSignal.timeout(7000),
    });
    if (!response.ok) return '';
    const html = await response.text();
    const emails = html.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g) || [];
    return emails.find((email) => !/example|sentry|wixpress|\.png|\.jpg/i.test(email)) || '';
  } catch {
    return '';
  }
}

async function extractPublicContact(website) {
  if (!/^https?:\/\//i.test(website || '')) return { email: '', phone: '' };
  try {
    const response = await fetch(website, {
      headers: { 'User-Agent': 'ZomorodaExportResearch/1.0' },
      signal: AbortSignal.timeout(7000),
    });
    if (!response.ok) return { email: '', phone: '' };
    const html = await response.text();
    const emails = html.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g) || [];
    const email = emails.find((value) => !/example|sentry|wixpress|\.png|\.jpg/i.test(value)) || '';
    const phones = html
      .replace(/<[^>]+>/g, ' ')
      .match(/(?:\+\d{1,4}[\s().-]*)?(?:\(?\d{2,4}\)?[\s.-]*){2,5}\d{3,4}/g) || [];
    const phone = [...new Set(phones.map((value) => value.replace(/\s+/g, ' ').trim()))]
      .find((value) => value.replace(/\D/g, '').length >= 8) || '';
    return { email, phone };
  } catch {
    return { email: '', phone: '' };
  }
}

async function queryComtradeMarket(country, reporterCode) {
  const values = {};
  for (const cmdCode of ['5603', '330790', '4818']) {
    for (const period of ['2024', '2023', '2022']) {
      try {
        const url = `https://comtradeapi.un.org/public/v1/preview/C/A/HS?period=${period}&reporterCode=${reporterCode}&flowCode=M&partnerCode=0&partner2Code=0&cmdCode=${cmdCode}&customsCode=C00&motCode=0&maxRecords=500`;
        const response = await fetch(url, { signal: AbortSignal.timeout(15000) });
        if (!response.ok) continue;
        const payload = await response.json();
        const row = (payload.data || [])[0];
        if (row && (row.primaryValue || row.qty)) {
          values[cmdCode] = {
            cif_usd: row.primaryValue || 0,
            quantity: row.qty || 0,
            unit: row.qtyUnitAbbr || '',
            period,
          };
          break;
        }
      } catch {}
    }
  }
  if (!Object.keys(values).length && COMTRADE_FALLBACK[country]) {
    Object.assign(values, COMTRADE_FALLBACK[country]);
  }
  await sleep(100);
  return { country, reporterCode, ...values };
}

function mergeExistingGreenLeads(prospects) {
  const existingPath = path.join(ROOT_DIR, 'exports', 'GREEN_EMERALD_export_leads.xlsx');
  if (!fs.existsSync(existingPath)) return prospects;
  try {
    const workbook = XLSX.readFile(existingPath);
    if (!workbook.Sheets['Market Leads']) return prospects;
    const existing = XLSX.utils.sheet_to_json(workbook.Sheets['Market Leads']);
    const merged = [...prospects];
    const keys = new Set(prospects.map((p) => p.website.toLowerCase()));
    for (const lead of existing) {
      const website = lead['Website'] || lead['Source URL'] || '';
      const key = website.toLowerCase();
      if (!key || keys.has(key)) continue;
      keys.add(key);
      merged.push({
        company: lead['Company / company page'] || '',
        country: lead['Country'] || '',
        region: lead['Region'] || '',
        website,
        public_email: lead['Public email (unverified)'] || '',
        public_phone: lead['Public phone / contact'] || '',
        evidence: lead['Evidence'] || '',
        search_query: lead['Research query'] || '',
        source_url: lead['Source URL'] || website,
        import_status: lead['Import status'] || 'Potential buyer; import activity unconfirmed',
        discovered_at: lead['Found at'] || new Date().toISOString(),
      });
    }
    return merged;
  } catch (error) {
    console.warn(`Could not merge existing Green Emerald leads: ${error.message}`);
    return prospects;
  }
}

async function research() {
  const byUrl = new Map();
  for (const market of SEARCHES) {
    const results = await searchPublicPlatformTargets({
      query: market.query,
      audienceTag: 'Potential wet wipes importer / distributor',
      platform: 'web_search',
      maxResults: 8,
    });
    for (const result of results) {
      if (!/^https:\/\//i.test(result.url)) continue;
      const key = result.url.toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '');
      if (byUrl.has(key)) continue;
      byUrl.set(key, {
        company: decode(result.name),
        country: market.country,
        region: market.region,
        website: result.url,
        search_query: market.query,
        source_url: result.url,
        evidence: 'Search-result candidate; verify company role and import activity directly.',
        import_status: 'Unverified potential buyer',
        public_email: '',
        discovered_at: new Date().toISOString(),
      });
    }
    await sleep(1200);
  }

  let prospects = [...byUrl.values()];
  for (const candidate of VERIFIED_CANDIDATES) {
    const key = candidate.website.toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/$/, '');
    if (byUrl.has(key)) continue;
    prospects.push({
      ...candidate,
      search_query: 'First-party company site checked for wet wipes and distributor/import buyer fit',
      source_url: candidate.website,
      import_status: 'Potential buyer; import activity unconfirmed',
      discovered_at: new Date().toISOString(),
    });
  }
  prospects = mergeExistingGreenLeads(prospects);
  for (const prospect of prospects) {
    if (!prospect.public_email || !prospect.public_phone) {
      const contact = await extractPublicContact(prospect.website);
      if (!prospect.public_email) prospect.public_email = contact.email;
      if (!prospect.public_phone) prospect.public_phone = contact.phone;
    }
  }

  const jsonPath = path.join(RUNTIME_DIR, 'wet_wipes_importer_prospects.json');
  const xlsxPath = path.join(ROOT_DIR, 'exports', 'wet_wipes_importer_prospects.xlsx');
  fs.mkdirSync(path.dirname(jsonPath), { recursive: true });
  fs.mkdirSync(path.dirname(xlsxPath), { recursive: true });
  fs.writeFileSync(jsonPath, `${JSON.stringify(prospects, null, 2)}\n`, 'utf8');

  const rows = prospects.map((p, i) => ({
    '#': i + 1,
    'Company / company page': p.company,
    Country: p.country,
    Region: p.region,
    'Potential buyer type': 'Wet wipes importer / distributor — verify',
    Evidence: p.evidence || 'Search-result candidate; verify company role and import activity directly.',
    'Public email (unverified)': p.public_email,
    'Public phone / contact': p.public_phone || '',
    Website: p.website,
    'Research query': p.search_query,
    'Import status': p.import_status,
    'Source URL': p.source_url,
    'Found at': p.discovered_at,
  }));
  const sheet = XLSX.utils.json_to_sheet(rows.length ? rows : [{ Status: 'No results returned; check network/search availability.' }]);
  sheet['!cols'] = [{ wch: 5 }, { wch: 42 }, { wch: 22 }, { wch: 18 }, { wch: 42 }, { wch: 34 }, { wch: 48 }, { wch: 55 }, { wch: 30 }, { wch: 48 }, { wch: 22 }];
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, sheet, 'Importer prospects');

  const marketRows = [];
  for (const [country, reporterCode] of COMTRADE_MARKETS) {
    marketRows.push(await queryComtradeMarket(country, reporterCode));
  }
  marketRows.sort((a, b) => (
    ((b['5603']?.cif_usd || 0) + (b['330790']?.cif_usd || 0))
    - ((a['5603']?.cif_usd || 0) + (a['330790']?.cif_usd || 0))
  ));
  const marketSheet = XLSX.utils.json_to_sheet(marketRows.map((row, index) => ({
    Rank: index + 1,
    Market: row.country,
    'UN Comtrade reporter code': row.reporterCode,
    'HS 5603 CIF USD': row['5603']?.cif_usd || 0,
    'HS 5603 quantity': row['5603']?.quantity || 0,
    'HS 330790 CIF USD': row['330790']?.cif_usd || 0,
    'HS 330790 quantity': row['330790']?.quantity || 0,
    'HS 4818 CIF USD': row['4818']?.cif_usd || 0,
    'HS 4818 quantity': row['4818']?.quantity || 0,
    'Latest available period': row['5603']?.period || row['330790']?.period || row['4818']?.period || 'No data',
    'Data source': 'https://comtradeapi.un.org/',
    'Result status': (row['5603'] || row['330790'] || row['4818']) ? 'Value returned or verified fallback; HS scope must be reviewed.' : 'No public value returned for tested codes/years.',
    'Interpretation': 'Import market signal; not proof of wet-wipe demand or buyer interest.',
  })));
  marketSheet['!cols'] = [{ wch: 8 }, { wch: 24 }, { wch: 24 }, { wch: 18 }, { wch: 18 }, { wch: 20 }, { wch: 20 }, { wch: 18 }, { wch: 18 }, { wch: 10 }, { wch: 36 }, { wch: 55 }];
  XLSX.utils.book_append_sheet(workbook, marketSheet, 'Import market demand');
  XLSX.writeFile(workbook, xlsxPath);

  console.log(JSON.stringify({ total: prospects.length, withPublicEmail: prospects.filter((p) => p.public_email).length, jsonPath, xlsxPath }, null, 2));
  return prospects;
}

if (require.main === module) {
  research().catch((error) => {
    console.error(`Importer research failed: ${error.message}`);
    process.exitCode = 1;
  });
}

module.exports = { SEARCHES, VERIFIED_CANDIDATES, research };
