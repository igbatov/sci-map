const {PassThrough} = require('node:stream');
const {pipeline} = require('node:stream/promises');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const config = require('./config');

const limit = config.bucketSizeGB * 1e9;
const prefix = 'snapshots/v1/';

async function* objects(s3, Bucket, Prefix) {
  let ContinuationToken;
  do {
    const page = await s3.listObjectsV2({Bucket, Prefix, ContinuationToken}).promise();
    yield* page.Contents || [];
    ContinuationToken = page.NextContinuationToken;
    if (page.IsTruncated && !ContinuationToken) throw new Error('Incomplete S3 listing');
  } while (ContinuationToken);
}

function snapshotKey(service, id, size) {
  const suffix = {rtdb: '.json.gz', firestore: '.ndjson.gz', storage: `_${size}.json`};
  return prefix + id + suffix[service];
}

function parseSnapshot(service, {Key, Size}) {
  if (!Key.startsWith(prefix)) return;
  const match = /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z)(?:_(\d+))?\./.exec(Key.slice(prefix.length));
  if (!match || Key !== snapshotKey(service, match[1], match[2])) return;
  // The manifest key carries logical size so listing never needs a GET per snapshot.
  return {service, id: match[1], key: Key, bytes: Number(match[2] ?? Size), storedBytes: Size};
}

async function listSnapshots(s3, Bucket, service) {
  const result = [];
  for await (const object of objects(s3, Bucket, prefix)) {
    const item = parseSnapshot(service, object);
    if (item) result.push(item);
  }
  return result.sort((a, b) => b.id.localeCompare(a.id));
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

// Each list is newest first. IPFS shares one bucket across both databases.
async function retain(s3, Bucket, lists, maxFiles) {
  const keep = new Set();
  const all = lists.flat().sort((a, b) => b.id.localeCompare(a.id));
  for (const list of lists) {
    if (!list.length) continue;
    if (list[0].bytes > limit) {
      throw new Error(`${list[0].service} latest snapshot exceeds ${config.bucketSizeGB} GB`);
    }
    let bytes = 0;
    for (const item of list) {
      bytes += item.bytes;
      if (bytes > limit) break;
      keep.add(item);
    }
  }
  // Reserve both indexes and never expire the last backup of a quiet database.
  const newest = new Set(lists.filter(list => list.length).map(list => list[0]));
  if (newest.size + 2 > maxFiles) throw new Error('Insufficient file slots in ' + Bucket);
  for (const item of [...all].reverse()) {
    if (keep.size + 2 > maxFiles && !newest.has(item)) keep.delete(item);
    if (!keep.has(item)) await s3.deleteObject({Bucket, Key: item.key}).promise();
  }
  return all.filter(item => keep.has(item));
}

function renderCatalog({downloads, ...values}) {
  values.downloads = downloads.map(({url, label}) =>
    `<a class="primary" href="${url}" download>${label}</a>`).join('');
  return readFileSync(join(__dirname, 'catalog.html'), 'utf8')
      .replace(/{{(\w+)}}/g, (_, key) => values[key]);
}

function putIndex(s3, Bucket, Key, ContentType, Body) {
  return s3.putObject({
    Bucket, Key, ContentType, Body, CacheControl: 'no-cache, max-age=0, must-revalidate',
  }).promise();
}

module.exports = {objects, snapshotKey, parseSnapshot, listSnapshots, upload, retain, renderCatalog, putIndex};
