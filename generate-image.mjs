import 'dotenv/config';
import sharp from 'sharp';
import { mkdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const campaigns = JSON.parse(await readFile(path.join(root, 'config/social_ad_creatives.json'), 'utf8'));
const model = '@cf/black-forest-labs/flux-1-schnell';

function parseSectors(args) {
  const force = args.includes('--force');
  const values = args.filter(argument => argument !== '--force');
  if (values.length === 1 && values[0] === '--all') return { sectors: Object.keys(campaigns), force };
  if (values.length === 2 && values[0] === '--sector' && Object.hasOwn(campaigns, values[1])) return { sectors: [values[1]], force };
  throw new Error(`Usage: node generate-image.mjs [--force] --all | [--force] --sector <${Object.keys(campaigns).join('|')}>`);
}

function safeErrorMessage(error, credentials) {
  let message = error instanceof Error ? error.message : String(error);
  for (const credential of credentials) {
    if (credential) message = message.split(credential).join('[REDACTED]');
  }
  return message;
}

async function generate(sector, accountId, apiToken, force) {
  const directory = path.join(root, 'generated');
  const output = path.join(directory, `${sector}.png`);
  if (!force) {
    try {
      await stat(output);
      console.log(`Using existing ${sector} background: ${path.relative(root, output)}`);
      return;
    } catch (_) {}
  }

  const campaign = campaigns[sector];
  const endpoint = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai/run/${model}`;
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt: campaign.visual, steps: 8 }),
    signal: AbortSignal.timeout(120_000),
  });
  const body = await response.json().catch(() => null);
  if (!response.ok || body?.success === false) {
    const message = Array.isArray(body?.errors) ? body.errors.map(item => item.message).filter(Boolean).join('; ') : '';
    throw new Error(`Cloudflare image request failed for ${sector} (${response.status})${message ? `: ${message}` : '.'}`);
  }

  const encoded = body?.result?.image ?? body?.image;
  if (typeof encoded !== 'string' || !encoded) throw new Error(`Cloudflare returned no image for ${sector}.`);
  const bytes = Buffer.from(encoded.replace(/^data:image\/[^;]+;base64,/, ''), 'base64');
  if (!bytes.length) throw new Error(`Cloudflare returned an empty image for ${sector}.`);

  await mkdir(directory, { recursive: true });
  await sharp(bytes).png().toFile(output);
  console.log(`Generated ${sector} background: ${path.relative(root, output)}`);
}

async function main() {
  const { sectors, force } = parseSectors(process.argv.slice(2));
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID?.trim();
  const apiToken = process.env.CLOUDFLARE_API_TOKEN?.trim();
  if (!accountId || !apiToken) throw new Error('Set CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN in .env.');
  for (const sector of sectors) await generate(sector, accountId, apiToken, force);
}

main().catch(error => {
  console.error(safeErrorMessage(error, [process.env.CLOUDFLARE_API_TOKEN, process.env.CLOUDFLARE_ACCOUNT_ID]));
  process.exitCode = 1;
});
