const {PassThrough, Transform} = require('node:stream');
const {pipeline} = require('node:stream/promises');
const {createGzip} = require('node:zlib');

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
const limit = 10_000_000_000;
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

async function prune(s3, service) {
  if (service !== 'firestore' && service !== 'rtdb') throw new Error('Only database snapshots expire');
  const list = await snapshots(s3, service);
  let bytes = list.reduce((total, item) => total + item.bytes, 0);
  while (bytes > limit) {
    const item = list.pop();
    await s3.deleteObject({Bucket: buckets[service], Key: item.key}).promise();
    bytes -= item.bytes;
  }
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

async function saveDatabase(s3, service, id, source) {
  let bytes = 0;
  const meter = new Transform({
    transform(chunk, encoding, done) {
      bytes += chunk.length;
      if (bytes > limit) return done(new Error(`${service} snapshot alone exceeds 10 GB`));
      done(null, chunk);
    },
  });
  await upload(s3, {
    Bucket: buckets[service], Key: snapshotKey(service, id), ContentType: 'application/gzip',
  }, source, createGzip(), meter);
  await prune(s3, service);
  return {bytes};
}

module.exports = {buckets, publicUrls, connectR2, objects, snapshotKey, snapshots, upload, saveDatabase, prune};
