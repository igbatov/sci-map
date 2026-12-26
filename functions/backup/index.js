const {connectR2, r2Provider, publishIPFSCatalog} = require('./r2');
const {connectIPFS, ipfsProvider, publishIPFS} = require('./ipfs');
const {backupDatabase} = require('./database');
const {firebaseRequest} = require('./firebase');
const {getRealtimeMeta, getFirestoreMeta} = require('./strategies');
const config = require('./config');
const {saveStorage} = require('./storage');
const {withBackupLock} = require('./lock');

function backup(app, project, logger) {
  return withBackupLock(app.firestore(), logger, () => runBackup(app, project, logger));
}

async function runBackup(app, project, logger, r2 = connectR2, ipfs = connectIPFS) {
  const id = new Date().toISOString();
  const request = firebaseRequest(app.options.credential);
  const failed = [];
  function report(provider, service, error, stats) {
    if (error) {
      failed.push(provider + '/' + service);
      logger.error(provider + ' backup failed', {service, id, error: error.message});
    } else {
      logger.info(provider + (stats.skipped ? ' backup unchanged' : ' backup complete'), {service, id, ...stats});
    }
  }

  function connect(name, factory) {
    try {
      return factory();
    } catch (error) {
      report(name, 'connection', error);
    }
  }

  async function run(provider, service, task) {
    try {
      const stats = await task();
      if (stats) report(provider, service, null, stats);
      return stats;
    } catch (error) {
      report(provider, service, error);
    }
  }

  const cloudflare = connect('R2', r2);
  const filebase = connect('IPFS', ipfs);
  const providers = [];
  if (cloudflare) providers.push(r2Provider(cloudflare));
  if (filebase) providers.push(ipfsProvider(filebase));

  const metadata = {
    rtdb: () => getRealtimeMeta(request, app.options.databaseURL, config.rtdb),
    firestore: () => getFirestoreMeta(request, project, app.firestore(), id, config.firestore),
  };
  const databases = Promise.all(Object.entries(metadata).map(([service, getCurrentSnapshot]) =>
    run('Firebase', service, () => backupDatabase(providers, service, id, getCurrentSnapshot, report))));

  await Promise.all([
    databases,
    cloudflare && run('R2', 'storage', () => saveStorage(cloudflare, app.storage().bucket(), id)),
    filebase && databases.then(() => run('IPFS', 'indexes', async () => {
      const catalog = await publishIPFS(filebase);
      if (cloudflare) await run('R2', 'ipfs-link', () => publishIPFSCatalog(cloudflare, catalog));
      return {json: catalog.json, html: catalog.html || null};
    })),
  ]);
  if (failed.length) throw new Error('Backup failed for ' + failed.join(', '));
}

module.exports = {backup, runBackup};
