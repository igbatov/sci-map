const {createHash} = require('node:crypto');
const {buffer} = require('node:stream/consumers');
const {pipeline} = require('node:stream/promises');
const {createGzip} = require('node:zlib');
const {canonical} = require('./canonical');
const {realtimeEndpoint, realtimeExport} = require('./firebase');
const {firestoreExport} = require('./firestore');
const {readChange} = require('./changes');

const sha256 = value => createHash('sha256').update(value).digest('hex');

// Read the database version once, independently of any provider's history.
// SHA-256 needs the contents, so keep the export for a possible upload.
async function getRealtimeMeta(request, url, method) {
  const prefix = `v1:${method}:${sha256(realtimeEndpoint(url))}:`;
  if (method === 'etag') {
    const endpoint = realtimeEndpoint(url) + '?format=export';
    const options = {headers: {'X-Firebase-ETag': 'true'}};
    function comparison(response) {
      const tag = response.headers.get('etag');
      return tag ? prefix + tag : undefined;
    }

    const probe = await request(endpoint + '&print=silent', options);
    await probe.body?.cancel();
    return {
      comparison: comparison(probe),
      async loadExport() {
        const response = await request(endpoint, options);
        return {source: response.body, comparison: comparison(response)};
      },
    };
  }

  const body = await buffer(await realtimeExport(request, url));
  const data = JSON.parse(body, (_, value, context) =>
    Number.isInteger(value) && !Number.isSafeInteger(value) ? JSON.rawJSON(context.source) : value);
  const comparison = prefix + sha256(canonical(data));
  return {source: [body], comparison};
}

// Firestore exports are async generators. Creating one does not read any
// documents until a provider needs the snapshot and starts consuming it.
async function getFirestoreMeta(request, project, db, readTime, method, maxBuffer = 128 * 1024 * 1024) {
  const prefix = `v1:${method}:${project}:`;
  if (method === 'trigger') {
    const marker = await readChange(db);
    const comparison = prefix + marker.token;
    return {source: firestoreExport(request, project, marker.readTime), comparison};
  }

  // Reuse compressed chunks for a single-pass backup. If the archive outgrows
  // the buffer, finish hashing and only re-read a changed database at the same time.
  const hash = createHash('sha256');
  let chunks = [];
  let size = 0;
  await pipeline(firestoreExport(request, project, readTime, hash), createGzip(), async (stream) => {
    for await (const chunk of stream) {
      size += chunk.length;
      if (size > maxBuffer) chunks = null;
      else chunks.push(chunk);
    }
  });
  const comparison = prefix + hash.digest('hex');
  if (chunks) return {source: chunks, compressed: true, comparison};
  return {source: firestoreExport(request, project, readTime), comparison};
}

module.exports = {getRealtimeMeta, getFirestoreMeta};
