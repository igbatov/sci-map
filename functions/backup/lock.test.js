const {test} = require('node:test');
const assert = require('node:assert/strict');
const {Readable} = require('node:stream');
const {text} = require('node:stream/consumers');
const {backup} = require('./index');
const {lockPath, timeoutSeconds, withBackupLock} = require('./lock');
const {firestoreExport, restoreFirestore} = require('./firestore');

function fakeFirestore() {
  const db = {
    now: 1000,
    doc: (path) => path,
    runTransaction: (callback) => callback({
      get: async (path) => {
        assert.equal(path, lockPath);
        return {
          exists: !!db.lock,
          readTime: {toMillis: () => db.now},
          get: (key) => db.lock?.[key],
        };
      },
      set: (path, value) => { db.lock = value; },
      delete: () => { delete db.lock; },
    }),
  };
  return db;
}

test('an overlapping trigger skips before opening R2 and leaves the lock intact', async () => {
  const db = fakeFirestore();
  const logs = [];
  const logger = {info: (line) => logs.push(line)};
  await withBackupLock(db, logger, async () => {
    const active = db.lock;
    db.now += timeoutSeconds * 1000;
    await backup({firestore: () => db}, 'test', logger);
    assert.deepEqual(logs, ['Backup already running, skipping']);
    assert.equal(db.lock, active);
  });
  assert.equal(db.lock, undefined);
});

test('an abandoned lock expires before the next tick and late cleanup preserves its successor', async () => {
  const db = fakeFirestore();
  await withBackupLock(db, console, async () => {
    const previous = db.lock;
    db.now += 600_000;
    await withBackupLock(db, console, async () => {
      assert.notEqual(db.lock.owner, previous.owner);
      db.lock = {owner: 'successor', expiresAtMs: db.now + 570_000};
    });
  });
  assert.equal(db.lock.owner, 'successor');
});

test('failed backups release their lock and failed acquisition blocks all work', async () => {
  const db = fakeFirestore();
  await assert.rejects(withBackupLock(db, console, async () => {
    throw new Error('upload failed');
  }), /upload failed/);
  assert.equal(db.lock, undefined);
  db.runTransaction = async () => { throw new Error('Firestore unavailable'); };
  await assert.rejects(withBackupLock(db, console, assert.fail), /Firestore unavailable/);
});

test('Firestore snapshots and replacement restores leave the lock out of application data', async () => {
  const name = 'projects/test/databases/(default)/documents/' + lockPath;
  const request = async (url) => {
    assert.ok(!url.endsWith(':commit'), 'restore must not write or delete the lock');
    if (url.endsWith(':listCollectionIds')) return Response.json({collectionIds: ['_backupLocks']});
    return Response.json({documents: [{name, fields: {}}]});
  };
  const data = await text(Readable.from(firestoreExport(request, 'test', new Date().toISOString())));
  assert.ok(!data.includes(lockPath));
  const legacy = data + JSON.stringify({name, fields: {}}) + '\n';
  await restoreFirestore(request, 'test', Readable.from([legacy]), true);
});
