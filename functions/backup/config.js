// Redeploy the scheduler and Firestore change trigger after editing these values.
const config = {
  rtdb: 'sha256',       // sha256 | etag
  firestore: 'trigger', // trigger | sha256
  frequencyMinutes: 10,
  maxFiles: Object.freeze({r2: Infinity, ipfs: 490}), // per bucket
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

for (const [provider, max] of Object.entries(config.maxFiles)) {
  // Two indexes and at least one snapshot per database in the bucket.
  if (max !== Infinity && (!Number.isSafeInteger(max) || max < (provider === 'ipfs' ? 4 : 3))) {
    throw new Error('Invalid backup file limit for ' + provider);
  }
}

module.exports = Object.freeze(config);
