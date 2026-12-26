const {createHash} = require('node:crypto');
const {Transform} = require('node:stream');
const {pipeline} = require('node:stream/promises');
const {buffer} = require('node:stream/consumers');
const {readObject} = require('./reader');
const {buckets, publicUrls, objects, snapshotKey, snapshots, upload, publishCatalog} = require('./r2');

const Bucket = buckets.storage;
const blobPrefix = 'objects/v1/';
const metadataFields = [
  'contentType', 'contentEncoding', 'contentDisposition', 'contentLanguage',
  'cacheControl', 'customTime', 'metadata', 'crc32c', 'md5Hash',
];

function blobKey(bucket, name, generation) {
  // A path may be longer than an R2 key. GCS generations are scoped to a path.
  return blobPrefix + createHash('sha256').update(JSON.stringify([bucket, name, generation])).digest('hex');
}

async function* files(bucket) {
  let query = {autoPaginate: false};
  while (query) {
    const [page, next] = await bucket.getFiles(query);
    yield* page;
    query = next;
  }
}

async function parallel(items, work) {
  for (let i = 0; i < items.length; i += 8) {
    const results = await Promise.allSettled(items.slice(i, i + 8).map(work));
    const failure = results.find((result) => result.status === 'rejected');
    if (failure) throw failure.reason;
  }
}

function checkLength(expected) {
  let bytes = 0;
  return new Transform({
    transform(chunk, encoding, done) {
      bytes += chunk.length;
      done(null, chunk);
    },
    flush(done) {
      done(bytes === expected ? null : new Error('Storage object size mismatch'));
    },
  });
}

async function saveStorage(s3, bucket, id) {
  // Inventory also finds blobs from interrupted backups and detects missing blobs.
  const known = new Map();
  for await (const object of objects(s3, Bucket, blobPrefix)) known.set(object.Key, object.Size);

  const entries = [];
  let bytes = 0;
  for await (const {name, metadata} of files(bucket)) {
    const generation = metadata.generation;
    const size = Number(metadata.size);
    if (!generation || !Number.isSafeInteger(Number(generation)) || !Number.isSafeInteger(size)) {
      throw new Error('Invalid Storage object generation or size');
    }
    const key = blobKey(bucket.name, name, generation);
    const attributes = Object.fromEntries(metadataFields.filter((k) => metadata[k] != null)
        .map((k) => [k, metadata[k]]));
    entries.push({name, generation, size, key, url: publicUrls.storage + key, metadata: attributes});
    bytes += size;
  }

  const missing = entries.filter((entry) => known.get(entry.key) !== entry.size);
  await parallel(missing, async ({name, generation, key, size}) => {
    // Pin the listed version even if the file is replaced during the transfer.
    const stream = bucket.file(name, {generation}).createReadStream({decompress: false});
    await upload(s3, {Bucket, Key: key, ContentType: 'application/octet-stream'}, stream, checkLength(size));
  });

  const manifest = {version: 1, id, bucket: bucket.name, bytes, files: entries};
  await s3.putObject({
    Bucket, Key: snapshotKey('storage', id, bytes),
    ContentType: 'application/json', Body: JSON.stringify(manifest),
  }).promise();
  await publishCatalog(s3, 'storage', await snapshots(s3, 'storage'));
  return {files: entries.length, uploaded: missing.length, bytes};
}

async function restoreStorage(s3, snapshot, bucket, replace) {
  const manifest = JSON.parse(await buffer(await readObject(s3, 'storage', snapshot.key)));
  if (manifest.version !== 1 || manifest.id !== snapshot.id || !Array.isArray(manifest.files)) {
    throw new Error('Invalid Storage manifest');
  }
  const names = new Set();
  let bytes = 0;
  for (const {name, generation, key, size} of manifest.files) {
    if (!name || names.has(name) || key !== blobKey(manifest.bucket, name, generation)) {
      throw new Error('Invalid Storage file entry');
    }
    names.add(name);
    bytes += size;
  }
  if (bytes !== snapshot.bytes || bytes !== manifest.bytes) throw new Error('Storage manifest size mismatch');

  await parallel(manifest.files, async ({name, key, metadata, size}) => {
    const source = await readObject(s3, 'storage', key);
    await pipeline(source, checkLength(size), bucket.file(name).createWriteStream({metadata}));
  });
  if (replace) {
    for await (const file of files(bucket)) {
      if (!names.has(file.name)) await file.delete({ifGenerationMatch: file.metadata.generation});
    }
  }
}

module.exports = {saveStorage, restoreStorage};
