// utils/timing.js - Locked timing utilities sourced strictly from config/timing.json
const path = require('path');
const timingConfig = require(path.join(__dirname, '..', 'config', 'timing.json'));

function randomSecondsMs(minSec, maxSec) {
  const sec = Math.floor(Math.random() * (maxSec - minSec + 1)) + minSec;
  return sec * 1000;
}

/**
 * Check if given date (default now) is within an hour window.
 * Supports overnight ranges where `to >= 24` (e.g. 12 to 25 means 12:00 to 01:00 next day).
 */
function isHourInRange(date, from, to) {
  const hour = date.getHours();
  if (to >= 24) {
    const wrappedTo = to - 24;
    return hour >= from || hour < wrappedTo;
  }
  return hour >= from && hour < to;
}

function isWhatsAppWorkingHours(date = new Date()) {
  const { from, to } = timingConfig.WHATSAPP.WORK_HOURS;
  return isHourInRange(date, from, to);
}

function isSocialPostingHours(date = new Date()) {
  const { from, to } = timingConfig.SOCIAL.POST_HOURS;
  return isHourInRange(date, from, to);
}

function isAutoReplyWorkingHours(date = new Date()) {
  const workHours = timingConfig.AUTO_REPLY?.WORK_HOURS || timingConfig.WHATSAPP.WORK_HOURS;
  return isHourInRange(date, workHours.from, workHours.to);
}

/** Random delay (ms) for WhatsApp outgoing messages */
function getWhatsAppDelay(date = new Date()) {
  const isWorking = isWhatsAppWorkingHours(date);
  const interval = isWorking ? timingConfig.WHATSAPP.INTERVAL_WORK : timingConfig.WHATSAPP.INTERVAL_OFF;
  return randomSecondsMs(interval.minSec, interval.maxSec);
}

/** Random pause duration (ms) after BREAK_AFTER WhatsApp messages */
function getWhatsAppBatchPause() {
  const dur = timingConfig.WHATSAPP.BREAK_DURATION;
  return randomSecondsMs(dur.minSec, dur.maxSec);
}

/** Random delay (ms) between social media posts/messages (2-5 min, second-level variance) */
function getSocialDelay() {
  const interval = timingConfig.SOCIAL.INTERVAL;
  return randomSecondsMs(interval.minSec, interval.maxSec);
}

/** Random pause duration (ms) after BREAK_AFTER social posts/messages (20-30 min) */
function getSocialBatchPause() {
  const dur = timingConfig.SOCIAL.BREAK_DURATION;
  return randomSecondsMs(dur.minSec, dur.maxSec);
}

/**
 * Random human-like auto-reply delay (ms):
 * - Work hours (10:00-18:00): 1-5 min (60-300s)
 * - Off hours: 2-8 min (120-480s)
 */
function getAutoReplyDelay(date = new Date()) {
  const cfg = timingConfig.AUTO_REPLY || {
    INTERVAL_WORK: { minSec: 60, maxSec: 300 },
    INTERVAL_OFF: timingConfig.WHATSAPP.INTERVAL_OFF
  };
  const isWorking = isAutoReplyWorkingHours(date);
  const interval = isWorking ? cfg.INTERVAL_WORK : cfg.INTERVAL_OFF;
  return randomSecondsMs(interval.minSec, interval.maxSec);
}

/** Milliseconds until the next social posting window opens (12:00 PM) */
function msUntilSocialWindow(date = new Date()) {
  if (isSocialPostingHours(date)) return 0;
  const { from } = timingConfig.SOCIAL.POST_HOURS;
  const next = new Date(date);
  next.setHours(from, 0, 5, 0);
  if (next <= date) {
    next.setDate(next.getDate() + 1);
  }
  return next.getTime() - date.getTime();
}

/** Milliseconds until the next WhatsApp working window opens (10:00 AM) */
function msUntilWhatsAppWindow(date = new Date()) {
  if (isWhatsAppWorkingHours(date)) return 0;
  const { from } = timingConfig.WHATSAPP.WORK_HOURS;
  const next = new Date(date);
  next.setHours(from, 0, 5, 0);
  if (next <= date) {
    next.setDate(next.getDate() + 1);
  }
  return next.getTime() - date.getTime();
}

module.exports = {
  isHourInRange,
  isWhatsAppWorkingHours,
  isSocialPostingHours,
  isAutoReplyWorkingHours,
  getWhatsAppDelay,
  getWhatsAppBatchPause,
  getSocialDelay,
  getSocialBatchPause,
  getAutoReplyDelay,
  msUntilSocialWindow,
  msUntilWhatsAppWindow,
  config: timingConfig,
};
