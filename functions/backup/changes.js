const {randomUUID} = require('node:crypto');
const {lockPath} = require('./lock');

const markerPath = '_backupLocks/firestoreChanges';

// checks whether a Firestore document belongs to the backup system itself (lockPath or markerPath)
// Without this check, acquiring the backup lock would itself register as a Firestore change,
// causing a new backup every 10 minutes even when application data remains unchanged.
const isInternal = (path) => path === lockPath || path === markerPath;

// A fresh token is safe even if Firestore delivers events out of order or twice.
// Never use a boolean that a finishing backup could clear over a newer write.
async function recordChange(db, path) {
  if (!path) throw new Error('Missing Firestore event document path');
  if (isInternal(path)) return;
  await db.doc(markerPath).set({token: randomUUID()});
}

async function readChange(db) {
  const ref = db.doc(markerPath);
  let snapshot = await ref.get();
  if (!snapshot.exists) {
    // The subsequent consistent read also covers writes racing initialization.
    await ref.set({token: randomUUID()});
    snapshot = await ref.get();
  }
  const token = snapshot.get('token');
  if (!token) throw new Error('Missing Firestore backup change token');
  // Use the marker read's server timestamp for the export. Rounding down to
  // milliseconds could exclude a write already represented by the token.
  const {seconds, nanoseconds} = snapshot.readTime;
  const date = new Date(seconds * 1000).toISOString().slice(0, 19);
  const micros = String(Math.floor(nanoseconds / 1000)).padStart(6, '0');
  return {token, readTime: `${date}.${micros}Z`};
}

module.exports = {recordChange, readChange, isInternal, markerPath};
