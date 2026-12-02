const { processExcelAndSendEmails, resolveHotelEmailExcelPath } = require('./email_service');
const path = require('path');

async function run() {
    const targetFile = resolveHotelEmailExcelPath(path.join(__dirname, 'ايميلات_فنادق_بدون_تكرار.xlsx'));
    console.log(`🚀 جاري بدء حملة الإرسال لملف إيميلات الفنادق (${path.basename(targetFile)})...`);

    await processExcelAndSendEmails(targetFile);

    console.log("\n🎉 تمت حملة إيميلات الفنادق بنجاح!");
}

run();