/**
 * scripts/agents/export_agent.js
 * وكيل التصدير المستقل (zomoroda-export)
 * ------------------------------------------------------------------------
 * المهام المخصصة:
 * 1. العمل على منصات التصدير الدولية:
 *    - بوابة تصدير: https://tassdir.com/store_profile.php
 *    - خريطة إمكانات التصدير ITC: https://exportpotential.intracen.org/ (أكواد 3307 / 3401 / wet wipes)
 *    - منصة Trade Map: https://www.trademap.org/ (كود 3307 / 330790 / 340119)
 * 2. البحث الدوري في أدلة التجارة والشركات عن مستوردي وموزعي المناديل المبللة
 * 3. تحديث شيت الإكسل المرتب من الأقرب إلى مصر فالأبعد:
 *    exports/مستوردي_المناديل_المبللة_حسب_القرب_من_مصر.xlsx
 * 4. مزامنة الجهات المكتشفة ذات البريد الإلكتروني مع ملف المشتريات الدولية
 *    ليتولى وكيل الإيميل مراسلتها بالكتالوج المناسب وفق قاعدة الـ 30 يوماً وساعات العمل
 */

const fs = require('fs');
const path = require('path');
const exportMod = require('../../lib/agents/export-procurement');
const exportAgentLib = require('../../lib/agents/export-agent');

const ROOT_DIR = path.join(__dirname, '..', '..');
const INTL_LEADS_JSON = path.join(ROOT_DIR, '.runtime', 'agents', 'international_procurement_leads.json');
const INTL_LEADS_XLSX = path.join(ROOT_DIR, 'exports', 'international_procurement_leads.xlsx');
const EXPORT_STATE_JSON = path.join(ROOT_DIR, '.runtime', 'agents', 'export_agent_state.json');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const IMPORTER_SEARCH_MARKETS = [
  { region: 'arab', country: 'Jordan', query: 'cosmetics hygiene distributor Amman Jordan', sector: 'distribution' },
  { region: 'arab', country: 'Saudi Arabia', query: 'cosmetics hygiene wholesale Riyadh Saudi Arabia', sector: 'distribution' },
  { region: 'arab', country: 'UAE', query: 'hotel supplies hygiene distributor Dubai UAE', sector: 'hotels' },
  { region: 'arab', country: 'Kuwait', query: 'personal care distributor Kuwait City Kuwait', sector: 'pharmacies' },
  { region: 'africa_non_arab', country: 'Kenya', query: 'wholesale cosmetics hygiene Nairobi Kenya', sector: 'distribution' },
  { region: 'africa_non_arab', country: 'South Africa', query: 'hygiene cleaning distributor Johannesburg South Africa', sector: 'distribution' },
  { region: 'latin_america', country: 'Brazil', query: 'cosmetics hygiene distributor Sao Paulo Brazil', sector: 'distribution' },
];

function loadEnvSafe() {
  try {
    const envPath = path.join(ROOT_DIR, '.env');
    if (fs.existsSync(envPath) && typeof process.loadEnvFile === 'function') {
      process.loadEnvFile(envPath);
    }
  } catch (_) {}
}

function loadJsonArray(filePath) {
  try {
    if (fs.existsSync(filePath)) {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      return Array.isArray(parsed) ? parsed : [];
    }
  } catch (_) {}
  return [];
}

function syncWithInternationalProcurementLeads(sortedCompanies) {
  const existing = loadJsonArray(INTL_LEADS_JSON);
  const byKey = new Map();

  for (const item of existing) {
    const key = (item.email || item.website || `${item.name}:${item.country}`).toLowerCase().trim();
    if (key) byKey.set(key, item);
  }

  let added = 0;
  for (const company of sortedCompanies) {
    if (!company.email) continue;
    const key = company.email.toLowerCase().trim();
    if (!byKey.has(key)) {
      byKey.set(key, {
        name: company.name,
        role: 'Import & Procurement Manager',
        region: company.region,
        country: company.rawCountry || company.country,
        sector: company.sector || 'distribution',
        email: company.email,
        phone: company.phone || '',
        website: company.website || '',
        language: company.language,
        source: company.source || 'export_agent',
        discoveredAt: new Date().toISOString(),
      });
      added++;
    }
  }

  const merged = Array.from(byKey.values());
  fs.mkdirSync(path.dirname(INTL_LEADS_JSON), { recursive: true });
  fs.writeFileSync(INTL_LEADS_JSON, JSON.stringify(merged, null, 2), 'utf8');
  exportMod.exportInternationalLeadsSheet(merged, INTL_LEADS_XLSX);
  return { totalProcurementLeads: merged.length, newlyAdded: added };
}

async function runExportCycle({ dryRun = false, once = false } = {}) {
  loadEnvSafe();
  const tassdirStatus = await exportAgentLib.checkTassdirPortalStatus();
  console.log(`🌐 [Tassdir] ${tassdirStatus.url} -> ${tassdirStatus.status}`);

  let storedImporters = loadJsonArray(exportAgentLib.DEFAULT_EXPORT_IMPORTERS_JSON);
  let newlyDiscovered = [];

  if (!dryRun) {
    try {
      newlyDiscovered = await exportMod.discoverInternationalTargets({
        markets: IMPORTER_SEARCH_MARKETS,
        limitPerMarket: 2,
      });
    } catch (err) {
      console.warn(`⚠️ [Export Discovery] تعذر الاستكشاف الشبكي الحالي: ${err.message}`);
    }
  }

  const result = exportAgentLib.buildSortedWetWipesImportersSheet(
    [...storedImporters, ...newlyDiscovered],
    exportAgentLib.DEFAULT_EXPORT_IMPORTERS_XLSX
  );

  fs.mkdirSync(path.dirname(exportAgentLib.DEFAULT_EXPORT_IMPORTERS_JSON), { recursive: true });
  fs.writeFileSync(
    exportAgentLib.DEFAULT_EXPORT_IMPORTERS_JSON,
    JSON.stringify(result.companies, null, 2),
    'utf8'
  );

  const synced = dryRun
    ? { totalProcurementLeads: 0, newlyAdded: 0 }
    : syncWithInternationalProcurementLeads(result.companies);

  const statePayload = {
    updatedAt: new Date().toISOString(),
    dryRun,
    tassdirStatus,
    hsCodes: exportAgentLib.WET_WIPES_HS_CODES.map((h) => h.code),
    totalImporters: result.totalCompanies,
    xlsxPath: result.outputPath,
    syncedProcurement: synced,
  };
  fs.writeFileSync(EXPORT_STATE_JSON, JSON.stringify(statePayload, null, 2), 'utf8');

  console.log(
    `📦 [Export Agent${dryRun ? ' DryRun' : ''}] تم تحديث ${result.totalCompanies} شركة مستوردة مرتبة من الأقرب لمصر فالأبعد في ${path.basename(result.outputPath)}`
  );
  if (!dryRun) {
    console.log(
      `✉️ [Export -> Email Sync] إجمالي جهات المشتريات الدولية: ${synced.totalProcurementLeads} (جديد: ${synced.newlyAdded})`
    );
  }

  if (once) return statePayload;
  return statePayload;
}

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  const once = process.argv.includes('--once');
  console.log(`🚢 بدء تشغيل وكيل التصدير المستقل (zomoroda-export) — Tassdir / ITC / Trade Map`);

  if (dryRun || once) {
    await runExportCycle({ dryRun, once: true });
    return;
  }

  while (true) {
    try {
      await runExportCycle({ dryRun: false, once: false });
    } catch (err) {
      console.error('❌ [Export Agent] خطأ في الدورة:', err.message);
    }
    // دورة بحث ومزامنة كل 6 ساعات لتجنب حظر الأدلة والمواقع
    await sleep(6 * 60 * 60 * 1000);
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error('❌ [Export Agent] فشل الإقلاع:', err.message);
    process.exit(1);
  });
}

module.exports = { runExportCycle, syncWithInternationalProcurementLeads, IMPORTER_SEARCH_MARKETS };
