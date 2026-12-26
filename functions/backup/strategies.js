const {createHash} = require('node:crypto');
const {buffer} = require('node:stream/consumers');
const {pipeline} = require('node:stream/promises');
const {createGzip} = require('node:zlib');
const {canonical} = require('./canonical');
const {realtimeEndpoint, realtimeExport} = require('./firebase');
const {firestoreExport} = require('./firestore');
const {readChange} = require('./changes');

const sha256 = value => createHash('sha256').update(value).digest('hex');

/**
 * Determines whether the Realtime Database has changed since the last successful backup and prepares its contents for upload.
 * @param request
 * @param url
 * @param method
 * @param previous
 * @returns {Promise<{source: *, comparison: string|undefined}|{source: [], comparison: string}|null>}
 */
async function prepareRealtime(request, url, method, previous) {
  const prefix = `v1:${method}:${sha256(realtimeEndpoint(url))}:`;
  if (method === 'etag') {
    const endpoint = realtimeEndpoint(url) + '?format=export';
    const options = {headers: {'X-Firebase-ETag': 'true'}};
    if (previous?.startsWith(prefix)) {
      const probe = await request(endpoint + '&print=silent', options);
      const tag = probe.headers.get('etag');
      await probe.body?.cancel();
      if (tag && prefix + tag === previous) return null;
    }
    // A concurrent write can change the ETag between probe and export.
    const response = await request(endpoint, options);
    const tag = response.headers.get('etag');
    if (tag && prefix + tag === previous) {
      await response.body.cancel();
      return null;
    }
    // Missing validators are never considered equal.
    return {source: response.body, comparison: tag ? prefix + tag : undefined};
  }

  const body = await buffer(await realtimeExport(request, url));
  const data = JSON.parse(body, (_, value, context) =>
    Number.isInteger(value) && !Number.isSafeInteger(value) ? JSON.rawJSON(context.source) : value);
  const comparison = prefix + sha256(canonical(data));
  if (previous === comparison) return null;
  return {source: [body], comparison};
}

/**
 * Determines whether Firestore has changed since the last successful backup and prepares its contents for upload.
 * @param request
 * @param project
 * @param db
 * @param readTime
 * @param method
 * @param previous
 * @param maxBuffer
 * @returns {Promise<{source: *[], compressed: boolean, comparison: string}|{source: AsyncGenerator<string, void, *>, comparison: string}|{source: AsyncGenerator<string, void, *>, comparison: string}|null>}
 */
async function prepareFirestore(request, project, db, readTime, method, previous, maxBuffer = 128 * 1024 * 1024) {
  const prefix = `v1:${method}:${project}:`;
  if (method === 'trigger') {
    const marker = await readChange(db);
    const comparison = prefix + marker.token;
    if (previous === comparison) return null;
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
  if (previous === comparison) return null;
  if (chunks) return {source: chunks, compressed: true, comparison};
  return {source: firestoreExport(request, project, readTime), comparison};
}

module.exports = {prepareRealtime, prepareFirestore};
