import { spawnSync } from 'node:child_process';
import { mkdir, copyFile, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const root = path.dirname(fileURLToPath(import.meta.url));
const campaigns = JSON.parse(await readFile(path.join(root, 'config/social_ad_creatives.json'), 'utf8'));
const whatsapp = process.env.BUSINESS_WHATSAPP || process.env.WHATSAPP_BUSINESS_NUMBER || '01010997511';

function run(script, args) {
  const result = spawnSync(process.execPath, [path.join(root, script), ...args], {
    cwd: root,
    env: process.env,
    stdio: 'inherit',
    windowsHide: true,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${script} exited with status ${result.status ?? 'unknown'}.`);
}

async function main() {
  const args = process.argv.slice(2);
  const refreshSectors = [];
  for (let index = 0; index < args.length; index += 1) {
    if (args[index] !== '--refresh-sector' || !campaigns[args[index + 1]]) {
      throw new Error('Use --refresh-sector <known-sector> to regenerate a specific photo.');
    }
    refreshSectors.push(args[index + 1]);
    index += 1;
  }
  const phoneDigits = whatsapp.replace(/\D/g, '');
  if (phoneDigits.length < 7) throw new Error('Set a valid BUSINESS_WHATSAPP number in .env.');

  for (const sector of refreshSectors) run('generate-image.mjs', ['--force', '--sector', sector]);
  run('generate-image.mjs', ['--all']);
  const postDirectory = path.join(root, 'assets/social-campaign-kit/posts');
  const brochureDirectory = path.join(root, 'assets/social-campaign-kit/brochures');
  await Promise.all([mkdir(postDirectory, { recursive: true }), mkdir(brochureDirectory, { recursive: true })]);

  for (const [sector, campaign] of Object.entries(campaigns)) {
    const pngName = `campaign-${sector}.png`;
    const pdfName = `brochure-${sector}.pdf`;
    run('compose-ad.mjs', [
      '--background', `${sector}.png`,
      '--headline', campaign.title,
      ...campaign.bullets.flatMap(bullet => ['--bullet', bullet]),
      '--whatsapp', whatsapp,
      '--output', pngName,
      '--pdf-output', pdfName,
    ]);

    await sharp(path.join(root, 'drafts', pngName))
      .jpeg({ quality: 89, mozjpeg: true })
      .toFile(path.join(postDirectory, `${sector}.jpg`));
    await copyFile(path.join(root, 'drafts', pdfName), path.join(brochureDirectory, pdfName));
  }

  console.log(`Built ${Object.keys(campaigns).length} post images and brochures under assets/social-campaign-kit/.`);
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
