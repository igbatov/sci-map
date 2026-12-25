const {Readable} = require('node:stream');
const {setTimeout: delay} = require('node:timers/promises');
const {buckets, publicUrls, snapshotKey, snapshots} = require('./r2');

// Public reads stay on the configured bucket host, even if an index or manifest
// contains an unrelated URL. Never send Firebase or R2 credentials here.
async function download(service, key) {
  const url = publicUrls[service] + key;
  for (let attempt = 0; ; attempt++) {
    const response = await fetch(url, {redirect: 'error', headers: {'Accept-Encoding': 'identity'}});
    if (response.status === 200) return response;
    await response.body?.cancel();
    if (attempt >= 3 || ![429, 502, 503, 504].includes(response.status)) {
      throw new Error(`Cannot download ${url} (HTTP ${response.status})`);
    }
    await delay(1000 * 2 ** attempt);
  }
}

async function listSnapshots(s3, service) {
  if (s3) return snapshots(s3, service);
  const index = await (await download(service, 'index.json')).json();
  if (index.version !== 1 || index.service !== service || !Array.isArray(index.snapshots)) {
    throw new Error(`Invalid ${service} backup index`);
  }
  return index.snapshots.map(({id, bytes, storedBytes, key}) => {
    if (typeof id !== 'string' || !Number.isFinite(Date.parse(id)) || new Date(id).toISOString() !== id ||
        !Number.isSafeInteger(bytes) || bytes < 0 || !Number.isSafeInteger(storedBytes) || storedBytes < 0 ||
        key !== snapshotKey(service, id, bytes)) {
      throw new Error(`Invalid ${service} snapshot entry`);
    }
    return {service, id, bytes, storedBytes, key};
  });
}

async function readObject(s3, service, key) {
  if (s3) return s3.getObject({Bucket: buckets[service], Key: key}).createReadStream();
  return Readable.fromWeb((await download(service, key)).body);
}

module.exports = {listSnapshots, readObject};
