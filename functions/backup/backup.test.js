const {test} = require('node:test');
const assert = require('node:assert/strict');
const {Readable, Writable} = require('node:stream');
const {buffer} = require('node:stream/consumers');
const {gunzipSync} = require('node:zlib');
const {buckets, snapshots, snapshotKey, prune, saveDatabase} = require('./r2');
const {saveStorage, restoreStorage} = require('./storage');
const {firestoreExport, restoreFirestore} = require('./firestore');
const {realtimeExport, restoreRealtime} = require('./firebase');

const first = '2026-01-01T00:00:00.000Z';
const second = '2026-01-01T00:10:00.000Z';
const third = '2026-01-01T00:20:00.000Z';

function memoryR2() {
  const data = Object.fromEntries(Object.values(buckets).map((bucket) => [bucket, new Map()]));
  return {
    data,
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
    putObject: ({Bucket, Key, Body}) => ({promise: async () => data[Bucket].set(Key, Buffer.from(Body))}),
    upload: ({Bucket, Key, Body}) => ({
      promise: async () => data[Bucket].set(Key, await buffer(Body)),
      abort: () => {},
    }),
    getObject: ({Bucket, Key}) => ({
      promise: async () => ({Body: data[Bucket].get(Key)}),
      createReadStream: () => Readable.from([data[Bucket].get(Key)]),
    }),
  };
}

test('retention is per database, paginated, newest first and scoped to snapshot keys', async () => {
  const s3 = memoryR2();
  for (const service of ['firestore', 'rtdb']) {
    const data = s3.data[buckets[service]];
    data.set(snapshotKey(service, third), {length: 6_000_000_000});
    data.set(snapshotKey(service, first), {length: 1});
    data.set(snapshotKey(service, second), {length: 4_000_000_000});
    data.set('snapshots/v1/unrelated.json.gz', {length: 10_000_000_000});
    await prune(s3, service);
    assert.deepEqual((await snapshots(s3, service)).map((item) => item.id), [third, second]);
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

test('Storage reuses unchanged generations and can restore deleted and overwritten files', async () => {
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

  versions.set('c', '5');
  source.file = () => ({createReadStream: () => { throw new Error('generation unavailable'); }});
  await assert.rejects(saveStorage(s3, source, 'next'), /generation unavailable/);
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
