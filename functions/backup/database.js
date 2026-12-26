const {PassThrough, Transform} = require('node:stream');
const {pipeline} = require('node:stream/promises');
const {createGzip} = require('node:zlib');
const {listSnapshots, snapshotKey, upload} = require('./s3');
const config = require('./config');

/**
 * Retrieves the current backup state for a given storage provider and database.
 * 1. Lists existing snapshots, newest first.
 * 2. Reads the latest snapshot’s metadata using headObject() without downloading its contents.
 * 3. Extracts the previous comparison value (SHA-256 hash, ETag, or Firestore change token).
 * @param provider
 * @param service
 * @returns {Promise<{provider: *, Bucket: *, list: *[], previous: *}>}
 */
async function getLastBackupMeta(provider, service) {
  const {s3, buckets} = provider;
  const Bucket = buckets[service];
  const list = await listSnapshots(s3, Bucket, service);
  let previous;
  if (list.length) {
    try {
      const head = await s3.headObject({Bucket, Key: list[0].key}).promise();
      previous = head.Metadata?.comparison;
    } catch (error) {
      if (error.statusCode !== 404) throw error;
    }
  }
  return {provider, Bucket, list, previous};
}

/**
 * Uploads a database snapshot to all selected providers simultaneously.
 * 1. Compresses the database export using gzip, unless already compressed.
 * 2. Tracks compressed size and aborts if it exceeds bucketSizeGB.
 * 3. Streams the same compressed data to each selected provider.
 * 4. Saves comparison metadata alongside each snapshot.
 * 5. Handles upload failures independently, so one failed provider doesn't interrupt the other.
 * @param candidate
 * @param service
 * @param id
 * @param targets
 * @returns {Promise<number|void>}
 */
async function uploadBackup(candidate, service, id, targets) {
  let bytes = 0;
  const archive = new Transform({
    transform(chunk, encoding, done) {
      bytes += chunk.length;
      if (bytes > config.bucketSizeGB * 1e9) {
        return done(new Error(`${service} snapshot alone exceeds ${config.bucketSizeGB} GB`));
      }
      done(null, chunk);
    },
  });
  const inputs = targets.map(() => archive.pipe(new PassThrough()));
  const uploads = targets.map(async (target, i) => {
    const {provider, Bucket} = target;
    try {
      await upload(provider.s3, {
        Bucket, Key: snapshotKey(service, id), ContentType: 'application/gzip',
        Metadata: candidate.comparison ? {comparison: candidate.comparison} : {},
      }, inputs[i]);
    } catch (error) {
      target.error = error;
      inputs[i].destroy();
      if (inputs.every(input => input.destroyed)) archive.destroy(error);
    }
  });
  try {
    await pipeline(candidate.source, ...(candidate.compressed ? [] : [createGzip()]), archive);
  } catch (error) {
    for (const input of inputs) input.destroy(error);
    for (const target of targets) target.error ||= error;
  } finally {
    await Promise.all(uploads);
  }
  return bytes;
}

/**
 * Manages one database backup across both providers.
 * 1. Get each provider’s latest backup metadata.
 * 2. Get current database metadata once.
 * 3. Compare each provider independently against the database.
 * 4. Upload only to providers that need an update.
 * @param providers
 * @param service
 * @param id
 * @param getCurrentSnapshot
 * @param report
 * @returns {Promise<void>}
 */
async function backupDatabase(providers, service, id, getCurrentSnapshot, report) {
  const ready = [];
  await Promise.all(providers.map(async provider => {
    try {
      ready.push(await getLastBackupMeta(provider, service));
    } catch (error) {
      report(provider.name, service, error);
    }
  }));
  if (!ready.length) return;

  const providersNeedingBackup = ({comparison}) =>
    ready.filter(target => !comparison || target.previous !== comparison);

  let current = await getCurrentSnapshot();
  let changed = providersNeedingBackup(current);
  if (changed.length && current.loadExport) {
    current = await current.loadExport();
    changed = providersNeedingBackup(current);
    if (!changed.length) await current.source.cancel();
  }

  const bytes = changed.length && await uploadBackup(current, service, id, changed);
  await Promise.all(ready.map(async target => {
    const {provider, list, error} = target;
    if (error) return report(provider.name, service, error);
    const saved = changed.includes(target);
    try {
      // Repair interrupted retention and publication even on an unchanged run.
      await provider.finish?.(service, saved ? undefined : list);
    } catch (error) {
      return report(provider.name, service, error);
    }
    report(provider.name, service, null, saved ? {bytes} : {skipped: true, snapshotId: list[0].id});
  }));
}

module.exports = {backupDatabase};
