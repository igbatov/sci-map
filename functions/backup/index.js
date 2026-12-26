const {connectR2, backupIfChanged} = require('./r2');
const {firebaseRequest} = require('./firebase');
const {prepareRealtime, prepareFirestore} = require('./strategies');
const config = require('./config');
const {saveStorage} = require('./storage');
const {withBackupLock} = require('./lock');

function backup(app, project, logger) {
  return withBackupLock(app.firestore(), logger, () => runBackup(app, project, logger));
}

async function runBackup(app, project, logger) {
  const s3 = connectR2();
  const id = new Date().toISOString();
  const request = firebaseRequest(app.options.credential);
  const tasks = {
    rtdb: () => backupIfChanged(s3, 'rtdb', id, previous =>
      prepareRealtime(request, app.options.databaseURL, config.rtdb, previous)),
    firestore: () => backupIfChanged(s3, 'firestore', id, previous =>
      prepareFirestore(request, project, app.firestore(), id, config.firestore, previous)),
    storage: () => saveStorage(s3, app.storage().bucket(), id),
  };

  // Let independent backups finish even when one service is unavailable.
  const results = await Promise.allSettled(Object.entries(tasks).map(async ([service, run]) => {
    const stats = await run();
    logger.info(stats.skipped ? 'R2 backup unchanged' : 'R2 backup complete', {service, id, ...stats});
  }));
  const failed = [];
  results.forEach((result, index) => {
    if (result.status === 'rejected') {
      const service = Object.keys(tasks)[index];
      failed.push(service);
      logger.error('R2 backup failed', {service, id, error: result.reason.message});
    }
  });
  if (failed.length) throw new Error('R2 backup failed for ' + failed.join(', '));
}

module.exports = {backup};
