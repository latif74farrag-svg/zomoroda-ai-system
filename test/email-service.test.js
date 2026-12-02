const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { resolveHotelEmailExcelPath } = require('../email_service');

test('resolveHotelEmailExcelPath resolves existing hotel email workbook even if legacy filename is missing', () => {
  const resolved = resolveHotelEmailExcelPath(path.join(__dirname, '..', 'ايميلات فنادق.xlsx'));
  assert.ok(fs.existsSync(resolved), `expected resolved file to exist: ${resolved}`);
  assert.match(path.basename(resolved), /ايميلات_فنادق_بدون_تكرار\.xlsx/);
});
