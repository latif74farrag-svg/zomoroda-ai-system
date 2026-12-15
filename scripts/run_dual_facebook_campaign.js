// Prepare the daily 25-group batches (per audience) and publish them sequentially by audience.
// Usage: node scripts/run_dual_facebook_campaign.js

const { spawnSync } = require('child_process');
const path = require('path');
const { facebookWarmupManager } = require('../lib/marketing');

function cairoDate() {
  const parts = new Intl.DateTimeFormat('en', {
    timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

const DAILY_GROUP_LIMIT = facebookWarmupManager.DAILY_GROUP_LIMIT || 25;

function hasDailyBatches(posts) {
  const channels = new Map(posts.map(post => [post.channelId, post]));
  return ['100090392977665', '61596440741975'].every(id => {
    const post = channels.get(id);
    return post?.groupBatchLimit === DAILY_GROUP_LIMIT
      && (post.targetDestinations || []).filter(destination => destination.type === 'user_joined_group').length === DAILY_GROUP_LIMIT;
  });
}

function runAudience(publisherScript, channel, targetMode) {
  const env = {
    ...process.env,
    TARGET_MODE: targetMode,
    DAILY_GROUP_LIMIT: String(DAILY_GROUP_LIMIT),
    SESSION_DIR: path.join(__dirname, '..', `${targetMode}_session`),
  };
  const result = spawnSync(process.execPath, [publisherScript, '--publish-today', '--channel', channel], {
    stdio: 'inherit',
    env,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status || 1);
}

function checkAudienceLogin(publisherScript, targetMode) {
  const env = {
    ...process.env,
    TARGET_MODE: targetMode,
    SESSION_DIR: path.join(__dirname, '..', `${targetMode}_session`),
  };
  const result = spawnSync(process.execPath, [publisherScript, '--status'], {
    stdio: 'inherit',
    env,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`Facebook ${targetMode} session is not logged in; no group posts were sent.`);
  }
}

const today = cairoDate();
const todayPosts = facebookWarmupManager.getTodayPosts(today);
if (!hasDailyBatches(todayPosts)) {
  const batch = facebookWarmupManager.generateDailyPostsBatch(today, null, 'wholesale');
  console.log(`Prepared ${batch.posts.length} posts and up to ${DAILY_GROUP_LIMIT} group destinations per audience for ${today}.`);
} else {
  console.log(`Using the existing daily Facebook schedule for ${today}.`);
}

const publisherScript = path.join(__dirname, 'facebook_browser_publisher.js');
checkAudienceLogin(publisherScript, 'supply');
checkAudienceLogin(publisherScript, 'moms');
runAudience(publisherScript, 'zomoroda', 'supply');
runAudience(publisherScript, 'moms', 'moms');
