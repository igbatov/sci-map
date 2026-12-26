const {test} = require('node:test');
const assert = require('node:assert/strict');
const {Readable, Writable} = require('node:stream');
const {buffer} = require('node:stream/consumers');
const {gunzipSync} = require('node:zlib');
const {buckets, publicUrls, snapshots, snapshotKey, prune, r2Provider} = require('./r2');
const {backupDatabase} = require('./database');
const {getRealtimeMeta, getFirestoreMeta} = require('./strategies');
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

async function backupIfChanged(s3, service, id, getCurrentSnapshot) {
  let result;
  await backupDatabase([r2Provider(s3)], service, id, getCurrentSnapshot, (name, db, error, stats) => {
    if (error) throw error;
    result = stats;
  });
  return result;
}

function saveDatabase(s3, service, id, source) {
  return backupIfChanged(s3, service, id, () => ({source}));
}

function memoryS3(bucketNames = Object.values(buckets)) {
  const data = Object.fromEntries(bucketNames.map((bucket) => [bucket, new Map()]));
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
      promise: async () => {
        if (!data[Bucket].has(Key)) throw Object.assign(new Error('Not found'), {statusCode: 404});
        return {Body: data[Bucket].get(Key)};
      },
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
  const s3 = memoryS3();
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
  const s3 = memoryS3();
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
  const s3 = memoryS3();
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
  const s3 = memoryS3();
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
  const s3 = memoryS3();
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
  const s3 = memoryS3();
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
  const s3 = memoryS3();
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
  const s3 = memoryS3();
  const url = 'https://demo.firebaseio.com';
  let value = '{"a":{".value":1,".priority":2},"b":9007199254740992}';
  const run = id => backupIfChanged(s3, 'rtdb', id, () =>
    getRealtimeMeta(async () => new Response(value), url, 'sha256'));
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
  const s3 = memoryS3();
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
  const run = id => backupIfChanged(s3, 'rtdb', id, () =>
    getRealtimeMeta(request, base, 'etag'));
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

test('each provider compares its own last backup with the ETag of the actual export', async () => {
  const {ipfsProvider} = require('./ipfs');
  const r2 = r2Provider(memoryS3());
  const {s3, files} = memoryIPFS();
  const ipfs = ipfsProvider(s3);
  const results = {};
  const report = (name, service, error, stats) => {
    assert.ifError(error);
    results[name] = stats;
  };
  const run = (providers, id, probe, actual) => {
    const request = async url => url.endsWith('print=silent') ?
      new Response(null, {headers: {etag: probe}}) :
      new Response(JSON.stringify(actual), {headers: {etag: actual}});
    return backupDatabase(providers, 'rtdb', id,
        () => getRealtimeMeta(request, 'https://demo.firebaseio.com', 'etag'), report);
  };
  await run([r2], first, 'a', 'a');
  await run([ipfs], second, 'b', 'b');

  // The probe matches R2, but the download matches IPFS.
  await run([r2, ipfs], third, 'a', 'b');
  assert.deepEqual(results.IPFS, {skipped: true, snapshotId: second});
  assert.ok(results.R2.bytes);
  assert.equal(files.size, 1);
  assert.deepEqual(r2.s3.data[buckets.rtdb].get(snapshotKey('rtdb', third)),
      files.get(snapshotKey('rtdb', second)));
});

test('Firestore SHA-256 skips unchanged content, ignores header and field order, and detects deletion', async () => {
  const s3 = memoryS3();
  let fields = {x: {integerValue: '1'}, y: {booleanValue: false}};
  const times = [];
  const request = async (url, options) => {
    if (options) return Response.json({collectionIds: ['parent']});
    times.push(new URL(url).searchParams.get('readTime'));
    const name = 'projects/demo/databases/(default)/documents/parent/a/child/b';
    return Response.json({documents: fields ? [{name, fields}] : []});
  };
  const run = (id, max) => backupIfChanged(s3, 'firestore', id, () =>
    getFirestoreMeta(request, 'demo', null, id, 'sha256', max));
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
  const s3 = memoryS3();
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
  const run = id => backupIfChanged(s3, 'firestore', id, () =>
    getFirestoreMeta(request, 'demo', db, id, 'trigger'));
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
  const s3 = memoryS3();
  const url = 'https://demo.firebaseio.com';
  let body = '{"a":1}';
  const run = id => backupIfChanged(s3, 'rtdb', id, () =>
    getRealtimeMeta(async () => new Response(body), url, 'sha256'));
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

function memoryIPFS() {
  const s3 = memoryS3(['scimap-backup']);
  const files = s3.data['scimap-backup'];
  const head = s3.headObject;
  s3.headObject = params => ({promise: async () => {
    const {Metadata} = await head(params).promise();
    const cid = 'bafy' + Buffer.from(params.Key).toString('hex');
    return {Metadata: {...Metadata, cid}};
  }});
  return {s3, files};
}

test('one scheduled export per database feeds both providers, with Storage only on R2', async t => {
  const {runBackup} = require('./index');
  const r2 = memoryS3();
  const {s3, files} = memoryIPFS();
  const db = {doc: () => ({get: async () => ({
    exists: true, get: () => 'unchanged', readTime: {seconds: 1767225600, nanoseconds: 0},
  })})};
  const app = {
    options: {
      credential: {getAccessToken: async () => ({expires_in: 3600, access_token: 'test'})},
      databaseURL: 'https://demo.firebaseio.com',
    },
    firestore: () => db,
    storage: () => ({bucket: () => ({name: 'storage', getFiles: async () => [[], null]})}),
  };
  let scans = 0;
  let downloads = 0;
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  globalThis.fetch = async url => {
    if (url.endsWith(':listCollectionIds')) {
      scans++;
      return Response.json({collectionIds: []});
    }
    assert.equal(url, app.options.databaseURL + '/.json?format=export');
    downloads++;
    return Response.json({a: 1});
  };
  const logs = [];
  const logger = {info: (message, stats) => logs.push({message, ...stats}), error: assert.fail};
  const run = () => runBackup(app, 'demo', logger, () => r2, () => s3);
  await run();
  assert.equal(files.size, 4);
  assert.equal((await snapshots(r2, 'storage')).length, 1);
  const index = JSON.parse(files.get('index.json'));
  const html = files.get('index.html').toString();
  const published = logs.find(log => log.service === 'indexes');
  const redirect = r2.data[buckets.rtdb].get('ipfs.html').toString();
  assert.ok(redirect.includes(`content="0; url=${published.html}"`));
  assert.ok(redirect.includes(`href="${published.json}"`));
  assert.ok(html.includes(published.json));
  assert.match(published.html, /^https:\/\/ipfs\.filebase\.io\/ipfs\/bafy/);
  assert.doesNotMatch(html, /{{|r2\.dev/);
  assert.deepEqual(index.snapshots.map(row => row.service).sort(), ['firestore', 'rtdb']);
  for (const row of index.snapshots) {
    assert.deepEqual(files.get(row.key), r2.data[buckets[row.service]].get(row.key));
    assert.equal(row.url, 'https://ipfs.filebase.io/ipfs/' + row.cid);
    assert.ok(html.includes(row.url));
  }
  files.delete('index.html');
  await run();
  assert.ok(files.has('index.html'));
  assert.equal(scans, 1);
  assert.equal(downloads, 2);
  assert.equal(logs.filter(log => log.skipped).length, 4);

  // An unchanged run must also repair the missing R2 page on Filebase's free plan.
  files.delete('index.html');
  r2.data[buckets.rtdb].delete('ipfs.html');
  const put = s3.putObject;
  s3.putObject = params => params.Key === 'index.html' ? {promise: async () => {
    throw new Error('HTML uploads are not available on free plans. Please upgrade your plan.');
  }} : put(params);
  await run();
  const page = r2.data[buckets.rtdb].get('ipfs.html').toString();
  assert.equal(page, html);
  assert.ok(page.includes(published.json));
  assert.ok(!files.has('index.html'));
  assert.equal(files.size, 3);
  assert.equal(logs.findLast(log => log.service === 'ipfs-link').redirect, false);
  assert.ok(!JSON.stringify(logs).includes('<!doctype html>'));
});

test('IPFS surfaces HTML upload errors unrelated to the Filebase plan', async () => {
  const {publishIPFS} = require('./ipfs');
  const {s3, files} = memoryIPFS();
  files.set(snapshotKey('rtdb', first), Buffer.from('data'));
  const put = s3.putObject;
  s3.putObject = params => params.Key === 'index.html' ?
    {promise: async () => { throw new Error('Access denied'); }} : put(params);
  await assert.rejects(publishIPFS(s3), /Access denied/);
});

test('IPFS counts both indexes and legacy files, preserves each latest and leaves R2 unlimited', async () => {
  const {publishIPFS} = require('./ipfs');
  const {s3, files} = memoryIPFS();
  const r2 = memoryS3();
  const quiet = snapshotKey('firestore', first);
  files.set(quiet, Buffer.from('quiet'));
  files.set('db/legacy.json', Buffer.from('legacy'));
  for (let i = 0; i < 492; i++) {
    const key = snapshotKey('rtdb', new Date(Date.parse(second) + i).toISOString());
    files.set(key, Buffer.from('snapshot'));
    r2.data[buckets.rtdb].set(key, Buffer.from('snapshot'));
  }
  await publishIPFS(s3);
  assert.equal(files.size, 490);
  assert.ok(files.has(quiet));
  assert.ok(files.has('db/legacy.json'));
  assert.ok(!files.has(snapshotKey('rtdb', second)));
  const rows = JSON.parse(files.get('index.json')).snapshots;
  assert.equal(rows.length, 487);
  assert.ok(rows.every(row => files.has(row.key)));
  assert.equal(rows.at(-1).key, quiet);
  assert.equal((await prune(r2, 'rtdb')).length, 492);
});

test('one failed upload leaves the other intact and retries only the missing copy', async () => {
  const {ipfsProvider} = require('./ipfs');
  const {randomBytes} = require('node:crypto');
  const r2 = memoryS3();
  const {s3, files} = memoryIPFS();
  const providers = [ipfsProvider(s3), r2Provider(r2)];
  const errors = [];
  const report = (provider, service, error) => {
    if (error) errors.push([provider, error.message]);
  };
  const content = randomBytes(512 * 1024);
  const run = id => backupDatabase(providers, 'rtdb', id, () => ({
    source: [content], comparison: 'same',
  }), report);
  const upload = s3.upload;
  s3.upload = () => ({promise: async () => { throw new Error('offline'); }, abort() {}});
  await run(first);
  assert.deepEqual(errors, [['IPFS', 'offline']]);
  assert.equal(files.size, 0);
  const archive = r2.data[buckets.rtdb].get(snapshotKey('rtdb', first));
  assert.deepEqual(gunzipSync(archive), content);
  s3.upload = upload;
  await run(second);
  assert.equal((await snapshots(r2, 'rtdb')).length, 1);
  assert.deepEqual(files.get(snapshotKey('rtdb', second)), archive);
});

test('IPFS repairs missing CID metadata on retry without publishing broken links', async () => {
  const {publishIPFS} = require('./ipfs');
  const {s3, files} = memoryIPFS();
  files.set(snapshotKey('rtdb', first), Buffer.from('data'));
  const head = s3.headObject;
  s3.headObject = () => ({promise: async () => ({Metadata: {}})});
  await assert.rejects(publishIPFS(s3), /Filebase CID/);
  assert.equal(files.size, 1);
  s3.headObject = head;
  await publishIPFS(s3);
  assert.ok(files.has('index.html'));
  assert.ok(files.has('index.json'));
});

test('a failed source aborts both providers without publishing partial data', async () => {
  const {ipfsProvider} = require('./ipfs');
  const r2 = memoryS3();
  const {s3, files} = memoryIPFS();
  const errors = [];
  async function* broken() {
    yield 'first chunk';
    throw new Error('source failed');
  }
  await backupDatabase([r2Provider(r2), ipfsProvider(s3)], 'firestore', first,
      () => ({source: broken()}), (provider, service, error) => errors.push([provider, error.message]));
  assert.deepEqual(errors.sort(), [['IPFS', 'source failed'], ['R2', 'source failed']]);
  assert.equal(files.size, 0);
  assert.equal(r2.data[buckets.firestore].size, 0);
});
