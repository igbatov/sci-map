const {parseArgs} = require('node:util');
const {pipeline} = require('node:stream/promises');
const {createGunzip} = require('node:zlib');
const {createReadStream, createWriteStream} = require('node:fs');
const {mkdtemp, readFile, rm} = require('node:fs/promises');
const {join} = require('node:path');
const {tmpdir} = require('node:os');
const {connectR2, buckets, publicUrls} = require('./r2');
const {listSnapshots, readObject} = require('./reader');
const {firebaseRequest, restoreRealtime, realtimeEndpoint} = require('./firebase');
const {restoreFirestore} = require('./firestore');
const {restoreStorage} = require('./storage');

const usage = `node functions/backup/cli.js list [rtdb|firestore|storage]
node functions/backup/cli.js restore rtdb ID --database-url URL [--apply]
node functions/backup/cli.js restore firestore ID --project PROJECT_ID [--apply] [--replace]
node functions/backup/cli.js restore storage ID --bucket BUCKET_NAME [--apply] [--replace]

Reads use the public indexes unless R2 credentials are configured. Add --public to force public reads.
Without --apply, restore only previews the operation. RTDB replaces the root.
--replace also deletes target documents or files missing from the snapshot.`;

function destination(service, args) {
  if (service === 'rtdb') {
    realtimeEndpoint(args['database-url']);
    return args['database-url'];
  }
  if (service === 'storage') {
    if (!args.bucket || !/^[a-z0-9][a-z0-9._-]+$/.test(args.bucket)) throw new Error('Supply --bucket NAME');
    return args.bucket;
  }
  if (!args.project || !/^[a-z0-9-]+$/.test(args.project)) throw new Error('Supply --project PROJECT_ID');
  return args.project;
}

async function restore(s3, item, target, replace) {
  const admin = require('firebase-admin');
  const app = admin.initializeApp({credential: admin.credential.applicationDefault()});
  try {
    if (item.service === 'storage') {
      await restoreStorage(s3, item, app.storage().bucket(target), replace);
      return;
    }
    // Verify the entire gzip stream before making the first database write.
    const dir = await mkdtemp(join(tmpdir(), 'scimap-restore-'));
    try {
      const path = join(dir, 'snapshot');
      const source = await readObject(s3, item.service, item.key);
      await pipeline(source, createGunzip(), createWriteStream(path, {mode: 0o600}));
      const request = firebaseRequest(app.options.credential);
      if (item.service === 'rtdb') {
        await restoreRealtime(request, target, await readFile(path));
      } else {
        await restoreFirestore(request, target, createReadStream(path), replace);
      }
    } finally {
      await rm(dir, {recursive: true, force: true});
    }
  } finally {
    await app.delete();
  }
}

function optionalR2() {
  const {R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY} = process.env;
  return R2_ACCOUNT_ID && R2_ACCESS_KEY_ID && R2_SECRET_ACCESS_KEY ? connectR2() : null;
}

async function main(argv, connect = optionalR2, log = console.log) {
  const {values, positionals} = parseArgs({
    args: argv, allowPositionals: true,
    options: {
      project: {type: 'string'}, bucket: {type: 'string'}, 'database-url': {type: 'string'},
      apply: {type: 'boolean'}, replace: {type: 'boolean'}, help: {type: 'boolean'}, public: {type: 'boolean'},
    },
  });
  const [command, service, id] = positionals;
  if (values.help || !command) return log(usage);
  const services = Object.keys(buckets);
  if (service && !services.includes(service)) throw new Error(usage);
  if (command === 'list' && positionals.length <= 2) {
    const s3 = values.public ? null : connect();
    const lists = await Promise.all((service ? [service] : services).map((name) => listSnapshots(s3, name)));
    log('SERVICE\tSNAPSHOT ID (UTC)\tBYTES\tR2 SNAPSHOT FILE BYTES\tPUBLIC URL');
    for (const row of lists.flat()) {
      log([row.service, row.id, row.bytes, row.storedBytes, publicUrls[row.service] + row.key].join('\t'));
    }
    return;
  }
  if (command !== 'restore' || positionals.length !== 3) throw new Error(usage);
  const targets = [values.project, values.bucket, values['database-url']].filter(Boolean);
  if (targets.length !== 1) throw new Error('Specify one destination.\n' + usage);
  const target = destination(service, values);
  const s3 = values.public ? null : connect();
  const item = (await listSnapshots(s3, service)).find((row) => row.id === id);
  if (!item) throw new Error('Snapshot not found. Use list to find the exact ID.');
  const replace = service === 'rtdb' || values.replace;
  log(`${service} ${id} (${item.bytes} bytes) -> ${target} (${replace ? 'replace all' : 'overwrite matching entries'})`);
  if (!values.apply) return log('Preview only. Add --apply to write to Firebase.');
  await restore(s3, item, target, replace);
  log('Restore complete.');
}

module.exports = {main};

if (require.main === module) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
