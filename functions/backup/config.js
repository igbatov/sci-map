// Redeploy the scheduler and Firestore change trigger after editing these values.
const config = {
  rtdb: 'sha256',       // sha256 | etag
  firestore: 'trigger', // trigger | sha256
  frequencyMinutes: 10,
  bucketSizeGB: 3,      // decimal GB per database, excludes Storage
};

if (!['sha256', 'etag'].includes(config.rtdb) || !['trigger', 'sha256'].includes(config.firestore)) {
  throw new Error('Invalid backup comparison method in backup/config.js');
}
if (!Number.isSafeInteger(config.frequencyMinutes) || config.frequencyMinutes < 1) {
  throw new Error('frequencyMinutes must be a positive integer');
}
if (!Number.isFinite(config.bucketSizeGB) || config.bucketSizeGB <= 0 ||
    !Number.isSafeInteger(config.bucketSizeGB * 1e9)) {
  throw new Error('bucketSizeGB must represent a positive whole number of bytes');
}

module.exports = Object.freeze(config);
