const {test} = require('node:test');
const assert = require('node:assert/strict');
const {Readable, Writable} = require('node:stream');
const {buffer} = require('node:stream/consumers');
const {gunzipSync} = require('node:zlib');
const {buckets, publicUrls, snapshots, snapshotKey, prune, saveDatabase, backupIfChanged} = require('./r2');
const {prepareRealtime, prepareFirestore} = require('./strategies');
const {recordChange, markerPath} = require('./changes');
const {lockPath} = require('./lock');
const config = require('./config');
const {listSnapshots, readObject} = require('./reader');
const {saveStorage, restoreStorage} = require('./storage');
const {firestoreExport, restoreFirestore} = require('./firestore');
const {realtimeExport, restoreRealtime} = require('./firebase');

const first = '2026-01-01T00:00:00.000Z';
const second = '2026-01-01T00:10:00.000Z';
const third = '2026-01-01T00:20:00.000Z';

function memoryR2() {
  const data = Object.fromEntries(Object.values(buckets).map((bucket) => [bucket, new Map()]));
  const writes = [];
  const metadata = new Map();
  return {
    data, writes,
    listObjectsV2: ({Bucket, Prefix, ContinuationToken = 0}) => ({
      promise: async () => {
        const items = [...data[Bucket]].filter(([key]) => key.startsWith(Prefix));
        const Contents = items.slice(ContinuationToken, ContinuationToken + 1)
            .map(([Key, value]) => ({Key, Size: value.length}));
        const IsTruncated = items.length > ContinuationToken + 1;
        return {Contents, IsTruncated, NextContinuationToken: IsTruncated ? ContinuationToken + 1 : undefined};
      },
    }),
    deleteObject: ({Bucket, Key}) => ({promise: async () => data[Bucket].delete(Key)}),
    putObject: (params) => ({promise: async () => {
      writes.push(params);
      data[params.Bucket].set(params.Key, Buffer.from(params.Body));
    }}),
    headObject: ({Bucket, Key}) => ({promise: async () => ({Metadata: metadata.get(Bucket + Key)})}),
    upload: ({Bucket, Key, Body, Metadata}) => ({
      promise: async () => {
        data[Bucket].set(Key, await buffer(Body));
        metadata.set(Bucket + Key, Metadata);
      },
      abort: () => {},
    }),
    getObject: ({Bucket, Key}) => ({
      promise: async () => ({Body: data[Bucket].get(Key)}),
      createReadStream: () => Readable.from([data[Bucket].get(Key)]),
    }),
  };
}

function servePublicObjects(t, s3) {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  globalThis.fetch = async (url, options) => {
    assert.equal(options.redirect, 'error');
    assert.equal(new Headers(options.headers).has('authorization'), false);
    const service = Object.keys(publicUrls).find((name) => url.startsWith(publicUrls[name]));
    assert.ok(service, 'request must stay on the public R2 hosts');
    const bytes = s3.data[buckets[service]].get(url.slice(publicUrls[service].length));
    return bytes ? new Response(bytes) : new Response(null, {status: 404});
  };
}

test('each database publishes only retained snapshots, newest first, with working public reads', async (t) => {
  const s3 = memoryR2();
  servePublicObjects(t, s3);
  for (const service of ['rtdb', 'firestore']) {
    const data = s3.data[buckets[service]];
    data.set(snapshotKey(service, first), {length: 10_000_000_000});
    data.set('snapshots/v1/unrelated', Buffer.from('ignore'));
    await saveDatabase(s3, service, second, Readable.from(['second']));
    await saveDatabase(s3, service, third, Readable.from(['third']));
    const rows = await listSnapshots(null, service);
    assert.deepEqual(rows.map(row => row.id), [third, second]);
    const index = JSON.parse(data.get('index.json'));
    const latest = publicUrls[service] + rows[0].key;
    assert.equal(index.snapshots[0].url, latest);
    assert.ok(data.get('index.html').toString().includes(latest));
    assert.ok(!data.get('index.html').toString().includes('{{'));
    const download = await buffer(await readObject(null, service, rows[1].key));
    assert.equal(gunzipSync(download).toString(), 'second');
    await assert.rejects(readObject(null, service, snapshotKey(service, first)), /HTTP 404/);
    const [json, html] = s3.writes.slice(-2);
    assert.match(json.ContentType, /^application\/json/);
    assert.match(html.ContentType, /^text\/html/);
    assert.match(json.CacheControl, /no-cache/);
    assert.match(html.CacheControl, /no-cache/);
    index.snapshots[0].key = '../unexpected';
    data.set('index.json', Buffer.from(JSON.stringify(index)));
    await assert.rejects(listSnapshots(null, service), /Invalid .* snapshot entry/);
  }
});

test('a failed index write surfaces the error and the next run includes the earlier backup', async () => {
  const s3 = memoryR2();
  const put = s3.putObject;
  s3.putObject = params => params.Key === 'index.json' ?
    {promise: async () => { throw new Error('index upload failed'); }} : put(params);
  await assert.rejects(saveDatabase(s3, 'rtdb', first, Readable.from(['{}'])), /index upload failed/);
  const data = s3.data[buckets.rtdb];
  assert.ok(data.has(snapshotKey('rtdb', first)));
  assert.ok(!data.has('index.html'));
  s3.putObject = put;
  await saveDatabase(s3, 'rtdb', second, Readable.from(['{}']));
  assert.deepEqual(JSON.parse(data.get('index.json')).snapshots.map(row => row.id), [second, first]);
  assert.ok(data.has('index.html'));
});

test('retention is per database, paginated, newest first and scoped to snapshot keys', async () => {
  const s3 = memoryR2();
  for (const service of ['firestore', 'rtdb']) {
    const data = s3.data[buckets[service]];
    const budget = config.bucketSizeGB * 1e9;
    data.set(snapshotKey(service, third), {length: budget - 1});
    data.set(snapshotKey(service, first), {length: 1});
    data.set(snapshotKey(service, second), {length: 1});
    data.set('snapshots/v1/unrelated.json.gz', {length: 10_000_000_000});
    await prune(s3, service);
    assert.deepEqual((await snapshots(s3, service)).map((item) => item.id), [third, second]);
    assert.equal(data.size, 3);
    data.set(snapshotKey(service, third), {length: budget + 1});
    await assert.rejects(prune(s3, service), /exceeds/);
    assert.equal(data.size, 3);
  }
  await assert.rejects(prune(s3, 'storage'));
});

test('Realtime Database keeps priorities and failure never replaces a good backup', async () => {
  const s3 = memoryR2();
  const data = JSON.stringify({x: {'.value': 'yes', '.priority': 1}});
  const target = 'https://demo-default-rtdb.europe-west1.firebasedatabase.app';
  const source = await realtimeExport(async (url) => {
    assert.equal(url, target + '/.json?format=export');
    return new Response(data);
  }, target);
  await saveDatabase(s3, 'rtdb', first, source);
  const [item] = await snapshots(s3, 'rtdb');
  const bytes = gunzipSync(s3.data[buckets.rtdb].get(item.key));
  await restoreRealtime(async (url, options) => {
    assert.ok(url.startsWith(target + '/.json?'));
    assert.equal(options.method, 'PUT');
    assert.equal(options.body.toString(), data);
  }, target, bytes);
  async function* broken() {
    yield 'partial';
    throw new Error('lost connection');
  }
  await assert.rejects(saveDatabase(s3, 'rtdb', second, broken()), /lost connection/);
  assert.deepEqual(await snapshots(s3, 'rtdb'), [item]);
  assert.equal(s3.writes.length, 2);
});

test('Firestore paginates at one time, restores raw types, nested documents and references', async () => {
  const s3 = memoryR2();
  const root = 'projects/source/databases/(default)/documents/';
  const target = root.replace('source', 'destination');
  const fields = {
    n: {integerValue: '9223372036854775807'},
    b: {bytesValue: 'AQ=='}, t: {timestampValue: first},
    map: {mapValue: {fields: {links: {arrayValue: {values: [
      {referenceValue: root + 'users/abc'}, {referenceValue: 'projects/other/databases/(default)/documents/a/b'},
    ]}}}}},
  };
  const request = async (url, options) => {
    if (options) {
      const {pageToken, readTime} = JSON.parse(options.body);
      assert.equal(readTime, first);
      return Response.json(pageToken ? {collectionIds: ['empty']} : {collectionIds: ['users'], nextPageToken: 'c'});
    }
    const {searchParams, pathname} = new URL(url);
    assert.equal(searchParams.get('recursive'), 'true');
    assert.equal(searchParams.get('readTime'), first);
    if (pathname.endsWith('/empty')) return Response.json({});
    if (searchParams.has('pageToken')) return Response.json({documents: [{name: root + 'users/abc'}]});
    return Response.json({documents: [{name: root + 'users/missing/posts/a', fields}], nextPageToken: 'd'});
  };
  await saveDatabase(s3, 'firestore', first, firestoreExport(request, 'source', first));
  const [snapshot] = await snapshots(s3, 'firestore');
  const lines = gunzipSync(s3.data[buckets.firestore].get(snapshot.key));
  const writes = [];
  await restoreFirestore(async (url, options) => {
    assert.ok(url.endsWith(target.slice(0, -1) + ':commit'));
    writes.push(...JSON.parse(options.body).writes);
    return Response.json({});
  }, 'destination', Readable.from([lines]), false);
  fields.map.mapValue.fields.links.arrayValue.values[0].referenceValue = target + 'users/abc';
  assert.deepEqual(writes, [
    {update: {name: target + 'users/missing/posts/a', fields}},
    {update: {name: target + 'users/abc', fields: {}}},
  ]);
});

test('Storage reuses unchanged generations and can restore deleted and overwritten files', async (t) => {
  const s3 = memoryR2();
  const downloads = [];
  const versions = new Map([['folder/a', '1'], ['b', '2']]);
  let label = 'old';
  const source = {
    name: 'source.appspot.com',
    getFiles: async ({pageToken = 0}) => {
      const [name, generation] = [...versions][pageToken];
      return [[{name, metadata: {generation, size: '1', metadata: {label}}}],
        pageToken + 1 < versions.size ? {pageToken: pageToken + 1} : null];
    },
    file: (name, {generation}) => ({
      createReadStream: ({decompress}) => {
        assert.equal(decompress, false);
        assert.equal(versions.get(name), generation);
        downloads.push(name);
        return Readable.from([generation]);
      },
    }),
  };
  await saveStorage(s3, source, first);
  label = 'new';
  await saveStorage(s3, source, second);
  assert.deepEqual(downloads, ['folder/a', 'b']);
  versions.set('folder/a', '3');
  versions.delete('b');
  versions.set('c', '4');
  await saveStorage(s3, source, third);
  assert.deepEqual(downloads, ['folder/a', 'b', 'folder/a', 'c']);

  const [latest, middle, oldest] = await snapshots(s3, 'storage');
  assert.equal(oldest.bytes, 2);
  const manifest = (item) => JSON.parse(s3.data[buckets.storage].get(item.key));
  assert.equal(manifest(middle).files.length, 2);
  for (const {url, key} of manifest(middle).files) {
    assert.equal(url, 'https://pub-31cc1095893340749dd923fb234b237b.r2.dev/' + key);
    assert.ok(s3.data[buckets.storage].has(key));
  }
  assert.equal(manifest(middle).files[0].metadata.metadata.label, 'new');
  assert.equal(manifest(middle).files[0].url, manifest(oldest).files[0].url);
  assert.notEqual(manifest(latest).files[0].url, manifest(oldest).files[0].url);
  const restored = new Map([['extra', 'keep']]);
  const target = {
    file: (name) => ({
      createWriteStream: ({metadata}) => new Writable({
        write(chunk, encoding, done) {
          restored.set(name, chunk.toString() + metadata.metadata.label);
          done();
        },
      }),
    }),
    getFiles: async () => [[...restored.keys()].map((name) => ({
      name, metadata: {}, delete: async () => restored.delete(name),
    }))],
  };
  await restoreStorage(s3, latest, target, false);
  assert.deepEqual(Object.fromEntries(restored), {extra: 'keep', 'folder/a': '3new', c: '4new'});
  await restoreStorage(s3, oldest, target, true);
  assert.deepEqual(Object.fromEntries(restored), {'folder/a': '1old', b: '2old'});

  servePublicObjects(t, s3);
  const [publicLatest, , publicOldest] = await listSnapshots(null, 'storage');
  assert.deepEqual(publicOldest, oldest);
  assert.deepEqual(publicLatest, latest);
  await restoreStorage(null, publicLatest, target, true);
  assert.deepEqual(Object.fromEntries(restored), {'folder/a': '3new', c: '4new'});

  const {main} = require('./cli');
  const output = [];
  await main(['list', 'storage', '--public'], assert.fail, line => output.push(line));
  assert.equal(output.length, 4);
  assert.ok(output[1].endsWith(publicUrls.storage + latest.key));
  await main(['restore', 'storage', first, '--bucket', 'target.appspot.com', '--public'],
      assert.fail, line => output.push(line));
  assert.match(output.at(-1), /Preview only/);

  versions.set('c', '5');
  source.file = () => ({createReadStream: () => { throw new Error('generation unavailable'); }});
  await assert.rejects(saveStorage(s3, source, 'next'), /generation unavailable/);
  assert.deepEqual(await listSnapshots(null, 'storage'), [latest, middle, oldest]);
  assert.equal([...s3.data[buckets.storage].keys()].filter((key) => key.startsWith('snapshots/')).length, 3);
});

test('CLI lists sizes and public links, previews by default and rejects ambiguous destinations', async () => {
  const {main} = require('./cli');
  const s3 = memoryR2();
  const output = [];
  const run = (...args) => main(args, () => s3, (line) => output.push(line));
  const key = snapshotKey('storage', first, 777);
  s3.data[buckets.storage].set(key, Buffer.from('{}'));
  await run('list');
  assert.equal(output[1], ['storage', first, '777', '2',
    'https://pub-31cc1095893340749dd923fb234b237b.r2.dev/' + key].join('\t'));
  const args = ['restore', 'storage', first, '--bucket', 'example.appspot.com'];
  await run(...args, '--replace');
  assert.match(output[2], /example.appspot.com \(replace all\)/);
  assert.match(output[3], /Preview only/);
  await assert.rejects(run(...args, '--project', 'other', '--apply'), /one destination/);
  await assert.rejects(run('restore', 'firestore', second, '--project', 'target'), /not found/);
  await assert.rejects(run('restore', 'rtdb', first, '--database-url', 'https://example.org'), /Database HTTPS URL/);
});

test('Firestore replacement deletes extras only after successful writes', async () => {
  const source = 'projects/source/databases/(default)/documents/';
  const target = source.replace('source', 'target');
  const snapshot = () => Readable.from([
    JSON.stringify({version: 1, project: 'source'}) + '\n',
    JSON.stringify({name: source + 'a/keep', fields: {}}) + '\n',
  ]);
  const commits = [];
  const request = async (url, options) => {
    if (url.endsWith(':commit')) {
      commits.push(JSON.parse(options.body).writes);
      return Response.json({});
    }
    if (url.endsWith(':listCollectionIds')) return Response.json({collectionIds: ['a']});
    return Response.json({documents: [
      {name: target + 'a/keep', updateTime: second}, {name: target + 'a/extra', updateTime: first},
    ]});
  };
  await restoreFirestore(request, 'target', snapshot(), true);
  assert.deepEqual(commits, [
    [{update: {name: target + 'a/keep', fields: {}}}],
    [{delete: target + 'a/extra', currentDocument: {updateTime: first}}],
  ]);
  const calls = [];
  await assert.rejects(restoreFirestore(async (url) => {
    calls.push(url);
    throw new Error('write failed');
  }, 'target', snapshot(), true), /write failed/);
  assert.equal(calls.length, 1);
  assert.ok(calls[0].endsWith(':commit'));
});

test('RTDB SHA-256 ignores key order, preserves priority and large numbers, and handles missing archives', async () => {
  const s3 = memoryR2();
  const url = 'https://demo.firebaseio.com';
  let value = '{"a":{".value":1,".priority":2},"b":9007199254740992}';
  const run = id => backupIfChanged(s3, 'rtdb', id, previous =>
    prepareRealtime(async () => new Response(value), url, 'sha256', previous));
  await run(first);
  const data = s3.data[buckets.rtdb];
  assert.equal(gunzipSync(data.get(snapshotKey('rtdb', first))).toString(), value);
  value = '{"b":9007199254740992,"a":{".priority":2,".value":1}}';
  assert.deepEqual(await run(second), {skipped: true, snapshotId: first});
  assert.equal((await snapshots(s3, 'rtdb')).length, 1);
  value = value.replace('9007199254740992', '9007199254740993');
  assert.ok((await run(second)).bytes);
  value = value.replace('priority":2', 'priority":3');
  assert.ok((await run(third)).bytes);
  data.delete(snapshotKey('rtdb', third));
  assert.ok((await run(third)).bytes);
});

test('RTDB ETag checks silent responses and records the tag from the actual export', async () => {
  const s3 = memoryR2();
  const base = 'https://demo.firebaseio.com';
  let silent = 'a';
  let full = 'a';
  let downloads = 0;
  const request = async (url, options) => {
    assert.equal(options.headers['X-Firebase-ETag'], 'true');
    if (url.endsWith('print=silent')) {
      return new Response(null, {status: 204, headers: {etag: silent}});
    }
    downloads++;
    return new Response('null', {headers: full ? {etag: full} : {}});
  };
  const run = id => backupIfChanged(s3, 'rtdb', id, previous =>
    prepareRealtime(request, base, 'etag', previous));
  await run(first);
  assert.ok((await run(second)).skipped);
  assert.equal(downloads, 1);
  silent = 'b';
  full = 'c';
  await run(second);
  silent = 'c';
  assert.ok((await run(third)).skipped);
  assert.equal(downloads, 2);
  silent = 'd';
  assert.ok((await run(third)).skipped); // reverted before the export
  full = undefined;
  assert.ok((await run(third)).bytes);
  assert.equal(downloads, 4);
});

test('Firestore SHA-256 skips unchanged content, ignores header and field order, and detects deletion', async () => {
  const s3 = memoryR2();
  let fields = {x: {integerValue: '1'}, y: {booleanValue: false}};
  const times = [];
  const request = async (url, options) => {
    if (options) return Response.json({collectionIds: ['parent']});
    times.push(new URL(url).searchParams.get('readTime'));
    const name = 'projects/demo/databases/(default)/documents/parent/a/child/b';
    return Response.json({documents: fields ? [{name, fields}] : []});
  };
  const run = (id, max) => backupIfChanged(s3, 'firestore', id, previous =>
    prepareFirestore(request, 'demo', null, id, 'sha256', previous, max));
  await run(first);
  assert.deepEqual(times, [first]);
  const data = s3.data[buckets.firestore];
  assert.match(gunzipSync(data.get(snapshotKey('firestore', first))).toString(), /child\/b/);
  fields = {y: {booleanValue: false}, x: {integerValue: '1'}};
  assert.ok((await run(second)).skipped);
  assert.ok((await run(second, 1)).skipped);
  fields.x.integerValue = '2';
  assert.ok((await run(second)).bytes);
  assert.deepEqual(times, [first, second, second, second]);
  fields = null;
  assert.ok((await run(third, 1)).bytes);
  assert.deepEqual(times.slice(-2), [third, third]);
  const empty = gunzipSync(data.get(snapshotKey('firestore', third))).toString();
  assert.equal(JSON.parse(empty).readTime, third);
});

test('trigger ignores internal writes, skips quiet scans and preserves changes arriving mid-export', async () => {
  const s3 = memoryR2();
  let marker;
  const db = {doc(path) {
    assert.equal(path, markerPath);
    return {
      set: async value => { marker = value; },
      get: async () => ({
        exists: !!marker, get: key => marker[key],
        readTime: {seconds: 1767225600, nanoseconds: 123456000},
      }),
    };
  }};
  let scans = 0;
  let race = false;
  const request = async (url, options) => {
    if (options) {
      scans++;
      assert.equal(JSON.parse(options.body).readTime, '2026-01-01T00:00:00.123456Z');
      if (race) await recordChange(db, 'parent/doc/children/change');
      return Response.json({collectionIds: ['_backupLocks']});
    }
    return Response.json({documents: [markerPath, lockPath].map(path => ({
      name: 'projects/demo/databases/(default)/documents/' + path,
    }))});
  };
  const run = id => backupIfChanged(s3, 'firestore', id, previous =>
    prepareFirestore(request, 'demo', db, id, 'trigger', previous));
  await run(first);
  await recordChange(db, lockPath);
  await recordChange(db, markerPath);
  assert.ok((await run(second)).skipped);
  assert.equal(scans, 1);
  await recordChange(db, 'collection/document');
  race = true;
  await run(second);
  race = false;
  await run(third);
  assert.equal(scans, 3);
  const data = s3.data[buckets.firestore];
  assert.doesNotMatch(gunzipSync(data.get(snapshotKey('firestore', third))).toString(), /_backupLocks/);
  assert.ok((await run(third)).skipped);
});

test('failed exports retry and an interrupted index publication is repaired on a skip', async () => {
  const s3 = memoryR2();
  const url = 'https://demo.firebaseio.com';
  let body = '{"a":1}';
  const run = id => backupIfChanged(s3, 'rtdb', id, previous =>
    prepareRealtime(async () => new Response(body), url, 'sha256', previous));
  await run(first);
  body = '{';
  await assert.rejects(run(second), SyntaxError);
  body = 'null';
  const put = s3.putObject;
  s3.putObject = () => ({promise: async () => { throw new Error('index failed'); }});
  await assert.rejects(run(second), /index failed/);
  s3.putObject = put;
  assert.ok((await run(third)).skipped);
  assert.equal(JSON.parse(s3.data[buckets.rtdb].get('index.json')).snapshots[0].id, second);
  assert.equal((await snapshots(s3, 'rtdb')).length, 2);
});
