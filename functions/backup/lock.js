const {randomUUID} = require('node:crypto');

const lockPath = '_backupLocks/backupToR2';
const timeoutSeconds = 540;
// Outlive a timed-out invocation, but allow recovery before the next 10-minute tick.
const leaseMs = (timeoutSeconds + 30) * 1000;

async function withBackupLock(firestore, logger, run) {
  const ref = firestore.doc(lockPath);
  const owner = randomUUID();
  const acquired = await firestore.runTransaction(async (tx) => {
    const current = await tx.get(ref);
    // Use server time so instances agree on when an abandoned lock expires.
    const now = current.readTime.toMillis();
    if (current.exists && current.get('expiresAtMs') > now) return false;
    tx.set(ref, {owner, expiresAtMs: now + leaseMs});
    return true;
  });

  if (!acquired) {
    logger.info('Backup already running, skipping');
    return;
  }

  try {
    return await run();
  } finally {
    // A delayed cleanup must never delete a newer invocation's lock.
    await firestore.runTransaction(async (tx) => {
      const current = await tx.get(ref);
      if (current.get('owner') === owner) tx.delete(ref);
    });
  }
}

module.exports = {lockPath, timeoutSeconds, withBackupLock};
