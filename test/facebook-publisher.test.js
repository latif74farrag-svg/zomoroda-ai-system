const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const { publishToPages } = require('../lib/marketing/auto_publisher');

test('Facebook publisher uploads a local image through the photos edge', async () => {
  const previousFetch = global.fetch;
  const previousEnv = {
    id: process.env.FB_PAGE_1_ID,
    token: process.env.FB_PAGE_1_TOKEN,
    name: process.env.FB_PAGE_1_NAME
  };
  let request;

  process.env.FB_PAGE_1_ID = 'page-test';
  process.env.FB_PAGE_1_TOKEN = 'token-test';
  process.env.FB_PAGE_1_NAME = 'Test page';
  global.fetch = async (url, options) => {
    request = { url, options };
    return { ok: true, async json() { return { id: 'post-test' }; } };
  };

  try {
    const result = await publishToPages({
      message: 'منشور اختباري',
      imagePath: path.join(__dirname, '..', 'generated', 'moms.png'),
      targetPageIds: ['page-test']
    });

    assert.equal(result[0].ok, true);
    assert.match(request.url, /\/page-test\/photos$/);
    assert.equal(request.options.body.get('caption'), 'منشور اختباري');
    assert.equal(request.options.body.get('source').type, 'image/png');
  } finally {
    global.fetch = previousFetch;
    for (const [key, value] of Object.entries({ FB_PAGE_1_ID: previousEnv.id, FB_PAGE_1_TOKEN: previousEnv.token, FB_PAGE_1_NAME: previousEnv.name })) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});
