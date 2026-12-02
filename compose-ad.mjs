import { chromium } from 'playwright';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = path.dirname(fileURLToPath(import.meta.url));
const templatePath = path.join(projectRoot, 'ad-template.html');

function parseArguments(argv) {
  const options = { bullets: [] };

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === '--help' || argument === '-h') {
      options.help = true;
      continue;
    }

    if (!['--background', '--headline', '--bullet', '--whatsapp', '--output', '--pdf-output'].includes(argument)) {
      throw new Error(`Unknown argument: ${argument}`);
    }

    const value = argv[index + 1];
    if (!value || value.startsWith('--')) {
      throw new Error(`Missing value for ${argument}`);
    }

    index += 1;
    if (argument === '--bullet') {
      options.bullets.push(value);
    } else {
      const name = argument.slice(2).replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
      options[name] = value;
    }
  }

  return options;
}

function printUsage() {
  console.log(
    'Usage: node compose-ad.mjs --background <file-in-generated> --headline <Arabic headline> --bullet <text> --bullet <text> --bullet <text> --whatsapp <number> [--output <filename.png>] [--pdf-output <filename.pdf>]',
  );
}

function getImageMimeType(filePath) {
  const extension = path.extname(filePath).toLowerCase();
  const mimeTypes = {
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.png': 'image/png',
    '.webp': 'image/webp',
  };

  const mimeType = mimeTypes[extension];
  if (!mimeType) {
    throw new Error('Background image must be a PNG, JPEG, or WebP file.');
  }

  return mimeType;
}

function validateOptions(options) {
  if (options.help) {
    printUsage();
    return false;
  }

  for (const name of ['background', 'headline', 'whatsapp']) {
    if (!options[name]?.trim()) {
      throw new Error(`Missing required option: --${name}`);
    }
  }

  if (options.bullets.length !== 3 || options.bullets.some(bullet => !bullet.trim())) {
    throw new Error('Provide exactly three non-empty --bullet arguments.');
  }

  if (!/^[+\d\s().-]+$/.test(options.whatsapp) || options.whatsapp.replace(/\D/g, '').length < 7) {
    throw new Error('Provide a valid WhatsApp number with at least seven digits.');
  }

  if (path.basename(options.background) !== options.background) {
    throw new Error('Use only a filename for --background; images are read from generated/.');
  }

  if (options.output && (path.basename(options.output) !== options.output || path.extname(options.output).toLowerCase() !== '.png')) {
    throw new Error('--output must be a PNG filename without a directory path.');
  }
  if (options.pdfOutput && (path.basename(options.pdfOutput) !== options.pdfOutput || path.extname(options.pdfOutput).toLowerCase() !== '.pdf')) {
    throw new Error('--pdf-output must be a PDF filename without a directory path.');
  }

  return true;
}

async function composeAd(options) {
  const backgroundPath = path.join(projectRoot, 'generated', options.background);
  const background = await readFile(backgroundPath);
  const backgroundDataUrl = `data:${getImageMimeType(backgroundPath)};base64,${background.toString('base64')}`;
  const outputName = options.output ?? `ad-${new Date().toISOString().replace(/[:.]/g, '-')}.png`;
  const outputDirectory = path.join(projectRoot, 'drafts');
  const outputPath = path.join(outputDirectory, outputName);
  const template = await readFile(templatePath, 'utf8');
  const brochureTemplate = options.pdfOutput
    ? await readFile(path.join(projectRoot, 'brochure-template.html'), 'utf8')
    : null;
  const pdfPath = options.pdfOutput ? path.join(outputDirectory, options.pdfOutput) : null;

  await mkdir(outputDirectory, { recursive: true });

  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({
      viewport: { width: 1080, height: 1350 },
      deviceScaleFactor: 1,
    });

    await page.setContent(template, { waitUntil: 'load' });
    await page.locator('#background-image').evaluate(async (image, dataUrl) => {
      image.src = dataUrl;
      await image.decode();
    }, backgroundDataUrl);
    await page.locator('#headline').evaluate((element, value) => {
      element.textContent = value;
    }, options.headline);

    const bulletItems = page.locator('#bullet-list li > span:last-child');
    for (let index = 0; index < options.bullets.length; index += 1) {
      await bulletItems.nth(index).evaluate((element, value) => {
        element.textContent = value;
      }, options.bullets[index]);
    }

    await page.locator('#whatsapp-number').evaluate((element, value) => {
      element.textContent = value;
    }, options.whatsapp.trim());
    await page.evaluate(async () => {
      await document.fonts.ready;
      return true;
    });
    await page.screenshot({ path: outputPath, type: 'png' });

    if (brochureTemplate) {
      await page.setContent(brochureTemplate, { waitUntil: 'load' });
      await page.locator('#brochure-image').evaluate(async (image, dataUrl) => {
        image.src = dataUrl;
        await image.decode();
      }, backgroundDataUrl);
      await page.locator('#brochure-title').evaluate((element, value) => { element.textContent = value; }, options.headline);
      await page.locator('#brochure-products').evaluate((element, value) => { element.textContent = value; }, options.bullets[0]);
      const brochureItems = page.locator('#brochure-list li');
      for (let index = 0; index < options.bullets.length; index += 1) {
        await brochureItems.nth(index).evaluate((element, value) => { element.textContent = value; }, options.bullets[index]);
      }
      await page.locator('#brochure-whatsapp').evaluate((element, value) => { element.textContent = value; }, options.whatsapp.trim());
      await page.evaluate(() => document.fonts.ready);
      await page.pdf({ path: pdfPath, format: 'A4', printBackground: true, preferCSSPageSize: true });
    }
  } finally {
    await browser.close();
  }

  console.log(`Draft image saved to ${path.relative(projectRoot, outputPath)}`);
  if (pdfPath) console.log(`Draft brochure saved to ${path.relative(projectRoot, pdfPath)}`);
}

async function main() {
  const options = parseArguments(process.argv.slice(2));
  if (!validateOptions(options)) {
    return;
  }

  await composeAd(options);
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
