const {objects, snapshotKey, listSnapshots, upload, retain, renderCatalog, putIndex} = require('./s3');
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

function snapshots(s3, service) {
  return listSnapshots(s3, buckets[service], service);
}

async function prune(s3, service, existing) {
  if (service !== 'firestore' && service !== 'rtdb') throw new Error('Only database snapshots expire');
  const list = existing || await snapshots(s3, service);
  return retain(s3, buckets[service], [list], config.maxFiles.r2);
}

async function publishCatalog(s3, service, list) {
  const rows = list.map((item) => ({...item, url: publicUrls[service] + item.key}));
  const index = {version: 1, service, updatedAt: new Date().toISOString(), snapshots: rows};
  const labels = {rtdb: 'Realtime Database', firestore: 'Firestore', storage: 'Storage'};
  const values = {
    title: labels[service],
    json: 'index.json',
    inline: 'null',
    downloads: [{
      url: rows[0].url,
      label: service === 'storage' ? 'Download latest manifest' : 'Download latest backup',
    }],
    description: {
      rtdb: 'Each download is a compressed JSON export of the entire database.',
      firestore: 'Each download is a compressed NDJSON export of all documents and subcollections.',
      storage: 'Each JSON manifest links to every file in the snapshot. Sizes include all linked files.',
    }[service],
    navigation: Object.entries(labels).map(([key, label]) =>
      `<a href="${publicUrls[key]}index.html"${key === service ? ' aria-current="page"' : ''}>${label}</a>`
    ).join(''),
  };
  const html = renderCatalog(values);
  const put = (...args) => putIndex(s3, buckets[service], ...args);
  // Publish the data before the page that reads it. Only include completed snapshots.
  await put('index.json', 'application/json; charset=utf-8', JSON.stringify(index));
  await put('index.html', 'text/html; charset=utf-8', html);
}

// The README needs a stable URL even as the catalog's IPFS content ID changes.
async function publishIPFSCatalog(s3, {html, json, fallbackPage}) {
  const page = fallbackPage || `<!doctype html>
<meta charset="utf-8">
<meta http-equiv="refresh" content="0; url=${html}">
<title>SciMap IPFS backups</title>
<a href="${html}">Open the IPFS catalog</a> · <a href="${json}">JSON index</a>`;
  await putIndex(s3, buckets.rtdb, 'ipfs.html', 'text/html; charset=utf-8', page);
  return {url: publicUrls.rtdb + 'ipfs.html', redirect: !fallbackPage};
}

function r2Provider(s3) {
  return {
    name: 'R2', s3, buckets,
    async finish(service, list) {
      await publishCatalog(s3, service, await prune(s3, service, list));
    },
  };
}

module.exports = {
  buckets, publicUrls, connectR2, objects, snapshotKey, snapshots, upload, prune,
  publishCatalog, publishIPFSCatalog, r2Provider,
};
