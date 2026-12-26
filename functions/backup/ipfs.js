const {objects, parseSnapshot, retain, putIndex, renderCatalog} = require('./s3');
const config = require('./config');

const Bucket = 'scimap-backup';
const buckets = {rtdb: Bucket, firestore: Bucket};
const validCid = cid => typeof cid === 'string' && /^[a-zA-Z0-9]+$/.test(cid);
const gateway = 'https://ipfs.filebase.io/ipfs/';

function connectIPFS(env = process.env) {
  const {FILEBASE_IPFS_KEY, FILEBASE_IPFS_SECRET} = env;
  if (!FILEBASE_IPFS_KEY || !FILEBASE_IPFS_SECRET) {
    throw new Error('Set FILEBASE_IPFS_KEY and FILEBASE_IPFS_SECRET');
  }
  const S3 = require('aws-sdk/clients/s3');
  return new S3({
    endpoint: 'https://s3.filebase.com',
    accessKeyId: FILEBASE_IPFS_KEY,
    secretAccessKey: FILEBASE_IPFS_SECRET,
    region: 'us-east-1',
    signatureVersion: 'v4',
    s3ForcePathStyle: true,
  });
}

function ipfsProvider(s3) {
  return {name: 'IPFS', s3, buckets};
}

async function readCid(s3, Key) {
  const {Metadata} = await s3.headObject({Bucket, Key}).promise();
  const cid = Metadata?.cid;
  if (!validCid(cid)) throw new Error('Missing or invalid Filebase CID for ' + Key);
  return cid;
}

// Snapshot keys are immutable. Reuse their CIDs but always derive membership
// and retention from the bucket, even after an interrupted index publication.
async function cachedCids(s3) {
  try {
    const {Body} = await s3.getObject({Bucket, Key: 'index.json'}).promise();
    const rows = JSON.parse(Body)?.snapshots;
    if (Array.isArray(rows)) {
      return new Map(rows.filter(row => validCid(row?.cid))
          .map(row => [row.key, row.cid]));
    }
  } catch (error) {
    if (error.statusCode !== 404 && !(error instanceof SyntaxError)) throw error;
  }
  return new Map();
}

// Both databases share the bucket, so prune and publish once after both settle.
async function publishIPFS(s3) {
  const lists = {rtdb: [], firestore: []};
  let available = config.maxFiles.ipfs;
  for await (const object of objects(s3, Bucket, '')) {
    const item = parseSnapshot('rtdb', object) || parseSnapshot('firestore', object);
    if (item) lists[item.service].push(item);
    // Count legacy files against the bucket limit without deleting them.
    else if (!['index.html', 'index.json'].includes(object.Key)) available--;
  }
  for (const list of Object.values(lists)) list.sort((a, b) => b.id.localeCompare(a.id));
  const retained = await retain(s3, Bucket, Object.values(lists), available);
  if (!retained.length) throw new Error('No IPFS snapshots available');
  const cache = await cachedCids(s3);
  const rows = [];
  for (const item of retained) {
    const cid = cache.get(item.key) || await readCid(s3, item.key);
    rows.push({...item, cid, url: gateway + cid});
  }
  const index = {version: 1, updatedAt: rows[0].id, snapshots: rows};
  await putIndex(s3, Bucket, 'index.json', 'application/json; charset=utf-8', JSON.stringify(index));
  const json = gateway + await readCid(s3, 'index.json');
  // Each file has its own CID. A page opened by CID has no sibling files.
  const html = renderCatalog({
    title: 'IPFS', json, inline: JSON.stringify(index),
    downloads: Object.keys(buckets).map(service => rows.find(row => row.service === service))
        .filter(Boolean).map(row => ({
          url: row.url, label: 'Download latest ' + (row.service === 'rtdb' ? 'RTDB' : 'Firestore'),
        })),
    description: 'Realtime Database exports use compressed JSON. Firestore exports use compressed NDJSON.',
    navigation: '',
  });
  try {
    await putIndex(s3, Bucket, 'index.html', 'text/html; charset=utf-8', html);
  } catch (error) {
    // Filebase's free plan accepts the archives and JSON but rejects HTML.
    // Leave other upload failures visible so they can be investigated.
    if (!/HTML uploads are not available on free plans/i.test(error.message)) throw error;
    return {json, fallbackPage: html};
  }
  return {html: gateway + await readCid(s3, 'index.html'), json};
}

module.exports = {connectIPFS, ipfsProvider, publishIPFS};
