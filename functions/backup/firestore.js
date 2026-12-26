const {createInterface} = require('node:readline');
const {isInternal} = require('./changes');
const {canonical} = require('./canonical');

const root = (project) => `projects/${project}/databases/(default)/documents`;
const endpoint = (project) => 'https://firestore.googleapis.com/v1/' + root(project);

async function* documents(request, project, readTime) {
  const base = endpoint(project);
  const ids = [];
  let pageToken;
  do {
    const response = await request(base + ':listCollectionIds', {
      method: 'POST', body: JSON.stringify({pageToken, readTime, pageSize: 1000}),
    });
    const collections = await response.json();
    ids.push(...(collections.collectionIds || []));
    pageToken = collections.nextPageToken;
  } while (pageToken);
  for (const id of ids.sort()) {
    // Recursive ListDocuments includes descendants even under a missing parent.
    const params = new URLSearchParams({recursive: true, pageSize: 500});
    if (readTime) params.set('readTime', readTime);
    let page;
    do {
      const url = base + '/' + encodeURIComponent(id) + '?' + params;
      page = await (await request(url)).json();
      // Exclude backup bookkeeping from exports and --replace deletion.
      for (const doc of page.documents || []) {
        if (!isInternal(doc.name.slice(root(project).length + 1))) yield doc;
      }
      if (page.nextPageToken) params.set('pageToken', page.nextPageToken);
    } while (page.nextPageToken);
  }
}

// REST values keep bytes, int64, references, timestamps and other Firestore types.
async function* firestoreExport(request, project, readTime, hash) {
  yield JSON.stringify({version: 1, project, readTime}) + '\n';
  for await (const {name, fields = {}} of documents(request, project, readTime)) {
    const line = (hash ? canonical : JSON.stringify)({name, fields}) + '\n';
    if (hash) hash.update(line); // Exclude the time-varying archive header.
    yield line;
  }
}

function remapReferences(fields, from, to) {
  for (const value of Object.values(fields)) {
    if (value.referenceValue?.startsWith(from)) {
      value.referenceValue = to + value.referenceValue.slice(from.length);
    }
    if (value.mapValue) remapReferences(value.mapValue.fields || {}, from, to);
    if (value.arrayValue) remapReferences(value.arrayValue.values || [], from, to);
  }
}

async function restoreFirestore(request, project, stream, replace) {
  const keep = replace ? new Set() : null;
  const target = root(project) + '/';
  let source;
  let writes = [];
  let bytes = 0;
  async function commit() {
    if (!writes.length) return;
    const response = await request(endpoint(project) + ':commit', {
      method: 'POST', body: JSON.stringify({writes}),
    });
    await response.json();
    writes = [];
    bytes = 0;
  }

  for await (const line of createInterface({input: stream, crlfDelay: Infinity})) {
    const entry = JSON.parse(line);
    if (!source) {
      if (entry.version !== 1 || !entry.project) throw new Error('Invalid Firestore header');
      source = root(entry.project) + '/';
      continue;
    }
    if (!entry.name.startsWith(source) || !entry.fields) throw new Error('Invalid Firestore document');
    if (isInternal(entry.name.slice(source.length))) continue;
    const name = target + entry.name.slice(source.length);
    remapReferences(entry.fields, source, target);
    if (keep) keep.add(name);
    const write = {update: {name, fields: entry.fields}};
    const size = Buffer.byteLength(JSON.stringify(write));
    if (writes.length >= 400 || bytes + size > 8_000_000) await commit();
    writes.push(write);
    bytes += size;
  }
  if (!source) throw new Error('Missing Firestore header');
  await commit();

  if (keep) {
    // Only remove extras once all the snapshot's documents have been written.
    for await (const {name, updateTime} of documents(request, project, new Date().toISOString())) {
      if (!keep.has(name)) writes.push({delete: name, currentDocument: {updateTime}});
      if (writes.length >= 400) await commit();
    }
    await commit();
  }
}

module.exports = {firestoreExport, restoreFirestore};
