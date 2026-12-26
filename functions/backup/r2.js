const {PassThrough, Transform} = require('node:stream');
const {pipeline} = require('node:stream/promises');
const {createGzip} = require('node:zlib');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const config = require('./config');

const buckets = {
  rtdb: 'sci-map-rtdb',
  firestore: 'sci-map-firestore',
  storage: 'sci-map-storage',
};
const publicUrls = {
  rtdb: 'https://pub-c6344c8891544d64a45c3766885f1534.r2.dev/',
  firestore: 'https://pub-ed72dc28c46444568d9290231d4f19d7.r2.dev/',
  storage: 'https://pub-31cc1095893340749dd923fb234b237b.r2.dev/',
};
const limit = config.bucketSizeGB * 1e9;
const prefix = 'snapshots/v1/';

function connectR2(env = process.env) {
  const {R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY} = env;
  if (!/^[a-f0-9]{32}$/i.test(R2_ACCOUNT_ID) || !R2_ACCESS_KEY_ID || !R2_SECRET_ACCESS_KEY) {
    throw new Error('Set R2_ACCOUNT_ID, R2_ACCESS_KEY_ID and R2_SECRET_ACCESS_KEY');
  }
  const S3 = require('aws-sdk/clients/s3');
  return new S3({
    endpoint: `https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
    accessKeyId: R2_ACCESS_KEY_ID,
    secretAccessKey: R2_SECRET_ACCESS_KEY,
    region: 'auto',
    signatureVersion: 'v4',
    s3ForcePathStyle: true,
  });
}

async function* objects(s3, Bucket, Prefix) {
  let ContinuationToken;
  do {
    const page = await s3.listObjectsV2({Bucket, Prefix, ContinuationToken}).promise();
    yield* page.Contents || [];
    ContinuationToken = page.NextContinuationToken;
    if (page.IsTruncated && !ContinuationToken) throw new Error('Incomplete R2 listing');
  } while (ContinuationToken);
}

function snapshotKey(service, id, size) {
  const suffix = {rtdb: '.json.gz', firestore: '.ndjson.gz', storage: `_${size}.json`};
  return prefix + id + suffix[service];
}

async function snapshots(s3, service) {
  const result = [];
  for await (const {Key, Size} of objects(s3, buckets[service], prefix)) {
    const match = /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z)(?:_(\d+))?\./.exec(Key.slice(prefix.length));
    if (!match || Key !== snapshotKey(service, match[1], match[2])) continue;
    // The manifest key carries logical size so listing never needs a GET per snapshot.
    result.push({service, id: match[1], key: Key, bytes: Number(match[2] ?? Size), storedBytes: Size});
  }
  return result.sort((a, b) => b.id.localeCompare(a.id));
}

async function prune(s3, service, existing) {
  if (service !== 'firestore' && service !== 'rtdb') throw new Error('Only database snapshots expire');
  const list = existing || await snapshots(s3, service);
  // If the budget was lowered, never delete the only usable backup.
  if (list[0]?.bytes > limit) throw new Error(`${service} latest snapshot exceeds ${config.bucketSizeGB} GB`);
  let bytes = list.reduce((total, item) => total + item.bytes, 0);
  while (bytes > limit) {
    const item = list.pop();
    await s3.deleteObject({Bucket: buckets[service], Key: item.key}).promise();
    bytes -= item.bytes;
  }
  return list;
}

async function publishIndexes(s3, service, list) {
  const rows = list.map((item) => ({...item, url: publicUrls[service] + item.key}));
  const index = {version: 1, service, updatedAt: new Date().toISOString(), snapshots: rows};
  const labels = {rtdb: 'Realtime Database', firestore: 'Firestore', storage: 'Storage'};
  const values = {
    title: labels[service],
    latest: rows[0].url,
    action: service === 'storage' ? 'Download latest manifest' : 'Download latest backup',
    description: {
      rtdb: 'Each download is a compressed JSON export of the entire database.',
      firestore: 'Each download is a compressed NDJSON export of all documents and subcollections.',
      storage: 'Each JSON manifest links to every file in the snapshot. Sizes include all linked files.',
    }[service],
    navigation: Object.entries(labels).map(([key, label]) =>
      `<a href="${publicUrls[key]}index.html"${key === service ? ' aria-current="page"' : ''}>${label}</a>`
    ).join(''),
  };
  const html = readFileSync(join(__dirname, 'catalog.html'), 'utf8')
      .replace(/{{(\w+)}}/g, (_, key) => values[key]);
  const put = (Key, ContentType, Body) => s3.putObject({
    Bucket: buckets[service], Key, ContentType, Body, CacheControl: 'no-cache, max-age=0, must-revalidate',
  }).promise();
  // Publish the data before the page that reads it. Only include completed snapshots.
  await put('index.json', 'application/json; charset=utf-8', JSON.stringify(index));
  await put('index.html', 'text/html; charset=utf-8', html);
}

// A failed upstream read must abort multipart upload, never publish a partial snapshot.
async function upload(s3, params, ...streams) {
  const Body = new PassThrough();
  const transfer = s3.upload({...params, Body}, {queueSize: 2, partSize: 16 * 1024 * 1024});
  try {
    await Promise.all([transfer.promise(), pipeline(...streams, Body)]);
  } catch (error) {
    Body.destroy(error);
    transfer.abort();
    throw error;
  }
}

async function saveDatabase(s3, service, id, source, {comparison, compressed = false} = {}) {
  let bytes = 0;
  const meter = new Transform({
    transform(chunk, encoding, done) {
      bytes += chunk.length;
      if (bytes > limit) return done(new Error(`${service} snapshot alone exceeds ${config.bucketSizeGB} GB`));
      done(null, chunk);
    },
  });
  await upload(s3, {
    Bucket: buckets[service], Key: snapshotKey(service, id), ContentType: 'application/gzip',
    Metadata: comparison ? {comparison} : {},
  }, source, ...(compressed ? [] : [createGzip()]), meter);
  const retained = await prune(s3, service);
  await publishIndexes(s3, service, retained);
  return {bytes};
}

// Keep the comparison value on the completed object. An aborted upload cannot
// advance it, and losing the newest snapshot naturally falls back to the prior one.
async function backupIfChanged(s3, service, id, prepare) {
  const list = await snapshots(s3, service);
  const latest = list[0];
  let previous;
  if (latest) {
    try {
      const head = await s3.headObject({Bucket: buckets[service], Key: latest.key}).promise();
      previous = head.Metadata?.comparison;
    } catch (error) {
      if (error.statusCode !== 404) throw error;
    }
  }
  const candidate = await prepare(previous);
  if (candidate) return saveDatabase(s3, service, id, candidate.source, candidate);

  // Repair a previously interrupted prune or index publication even on quiet runs.
  const retained = await prune(s3, service, list);
  await publishIndexes(s3, service, retained);
  return {skipped: true, snapshotId: latest.id};
}

module.exports = {
  buckets, publicUrls, connectR2, objects, snapshotKey, snapshots, upload, saveDatabase, prune, publishIndexes,
  backupIfChanged,
};
