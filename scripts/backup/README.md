# Firebase backups on Cloudflare R2 and Filebase IPFS

The production function `backupToR2` checks for changes every ten minutes
by default on `sci-map-1982`. It sends the same compressed database exports to
R2 and IPFS. Only R2 receives Storage manifests and files. Staging and the
emulator do not register the job or its change tracker.

| Service | R2 bucket | Snapshot | Retention |
| --- | --- | --- | --- |
| Realtime Database | `sci-map-rtdb` | Gzipped root JSON including priorities | 3 GB by default |
| Default Firestore database | `sci-map-firestore` | Gzipped newline-delimited JSON with typed REST fields, including subcollections | 3 GB by default |
| Default Storage bucket | `sci-map-storage` | JSON manifest linking every file in that snapshot | All manifests and versions |

**Public access** — Anyone can discover and download every indexed snapshot,
including user data protected by Firebase rules and Storage metadata such as
download tokens. The [project README](../../README.md#public-backup)
lists the public R2 hosts. Anyone with an [IPFS content ID](https://filebase.com/docs/ipfs/concepts/what-is-an-ipfs-cid)
can retrieve its data. Removing a pin cannot erase copies held by others.
Keep write access and all credentials private. Check what is in the databases before deploying.

## Change detection

Edit [config.js](../../functions/backup/config.js) and redeploy both functions.
The [configuration table](../../README.md#backup-strategy) lists the available
settings. The lock and the Storage manifest schedule apply to every method.

- **RTDB `sha256` (default)** downloads the root once, including priorities.
  The checksum ignores object key order. The original export is uploaded only
  on change. This still incurs download traffic on every check.
- **RTDB `etag`** requests a silent root read with `X-Firebase-ETag: true`.
  When the tag differs or is missing, the job fetches the full export and
  compares its own tag again. Missing tags on the full export cause a backup.
- **Firestore `trigger` (default)** uses the second-generation
  `trackFirestoreBackupChanges` function to update `_backupLocks/firestoreChanges`
  on each application document write, including deletes and nested writes.
  The scheduler reads the marker before exporting at that read time. It stores
  the captured token with the completed snapshot. A later write remains visible
  at the next check. Quiet runs avoid scanning application documents.
  The lock and marker are excluded from tracking, export and restore.
- **Firestore `sha256`** scans all documents once per check. It hashes document
  paths and typed fields in stable order, excluding the changing archive header.
  It reuses up to 128 MiB of compressed data. If the archive exceeds that size,
  a changed run streams the export again at the same read time. The tracker
  returns without updating the marker in this mode.

Trigger mode depends on [Firestore event delivery](https://firebase.google.com/docs/functions/firestore-events).
Retries are enabled. Duplicate events or reverted writes can create extra
snapshots. Monitor tracker failures. After an import or a suspected missed
event, delete only the marker document and run the job to establish a new
baseline.

Each completed database object stores its comparison value in S3 metadata.
The job checks each provider independently and shares the Firebase export
when both need a snapshot. A provider that missed a write can catch up on
the next check without duplicating the successful upload.
The first check, a change of method, or an older snapshot without this metadata
creates a baseline. Old archives remain restorable. An unchanged check still
performs retention and refreshes the indexes so it can repair an interrupted
publication. A failed export does not advance the comparison value.

## Browse and download

Open the [public backup pages](../../README.md#public-backup) for a direct
download of the latest snapshot, date filtering in UTC and older downloads.
For Storage, each download is a manifest with a public URL for every file.
The public bucket root does not list files. Use the explicit `/index.html` path.

Each R2 bucket publishes `index.json` and `index.html` after its own successful
upload and any retention cleanup. The first run includes existing snapshots.
The JSON object contains `version`, `service`, `updatedAt` and a newest-first
`snapshots` array. Each entry includes the UTC `id`, `service`, `key`, `url`,
`bytes` and `storedBytes`. This command prints the latest Firestore download URL.

```sh
curl -fsS https://pub-ed72dc28c46444568d9290231d4f19d7.r2.dev/index.json | jq -r '.snapshots[0].url'
```

If publishing an index fails, the job reports the failure and the next successful
run rebuilds it from R2. Cloudflare [rate limits public development URLs](https://developers.cloudflare.com/r2/buckets/public-buckets/#public-development-url).
For heavy use, configure custom domains and update `publicUrls`.

## IPFS catalog

[Open the IPFS catalog](https://pub-c6344c8891544d64a45c3766885f1534.r2.dev/ipfs.html).
The scheduler updates `ipfs.html` in the R2 Realtime Database bucket on every
successful check. On Filebase's free plan, R2 serves the catalog directly.
When Filebase accepts HTML uploads, the page redirects to the latest IPFS
content ID for `index.html`.

The Filebase IPFS bucket `scimap-backup` stores both databases' snapshots
and the shared `index.json`. Find their catalog URLs in the `IPFS backup complete`
log entry for `service=indexes` under `json` and `html`. A null `html` means
the HTML is hosted only on R2. You can also look up
[the CID for either key in Filebase](https://filebase.com/docs/ipfs/pinning/listing-files).
A saved CID refers to that version of the index.

The JSON lists the newest snapshots first. Each row identifies its database
with `service` and includes a `cid` and gateway `url`. The HTML embeds the list
so opening the page by CID works without a directory. The local CLI continues
to list and restore from R2.

After applying the size budget to each database, the job removes the oldest
remaining snapshots across both databases until the bucket fits `maxFiles.ipfs`.
The default of 490 reserves two index slots even on the free plan, leaving
488 snapshot slots in a clean bucket. Legacy files
and unrelated objects count toward the limit and are never deleted by the job.
Keep enough room for the two indexes, the latest snapshot of each database
and new uploads before cleanup. If the limit cannot accommodate the latest
snapshots, cleanup fails and preserves them.

## Enable the schedule

1. Create or confirm the three R2 buckets and their public hosts. If a hostname
   changes, update `publicUrls` in [r2.js](../../functions/backup/r2.js).
   Keep lifecycle expiration off for `snapshots/v1/` and `objects/v1/`.
2. Create [R2 S3 credentials](https://developers.cloudflare.com/r2/api/tokens/)
   scoped to these buckets with Object Read & Write. The job needs to list,
   upload and delete objects. The Firebase runtime service account needs read
   access to all three Firebase services and permission to create, update and
   delete the Firestore lock `_backupLocks/backupToR2`. Both the scheduler
   and the change tracker need write access to `_backupLocks/firestoreChanges`.
3. Confirm `scimap-backup` is an IPFS bucket on Filebase. Its S3 keys need
   list, read, write and delete access. Reuse the existing Filebase secrets
   if already configured. The GitHub token is no longer used.
4. From the repository root with Node 22 and the Firebase CLI, set any missing
   secrets and deploy the tracker before the scheduler.

```sh
npm ci --prefix functions
firebase functions:secrets:set R2_ACCOUNT_ID --project sci-map-1982
firebase functions:secrets:set R2_ACCESS_KEY_ID --project sci-map-1982
firebase functions:secrets:set R2_SECRET_ACCESS_KEY --project sci-map-1982
firebase functions:secrets:set FILEBASE_IPFS_KEY --project sci-map-1982
firebase functions:secrets:set FILEBASE_IPFS_SECRET --project sci-map-1982
firebase deploy --only functions:trackFirestoreBackupChanges --project sci-map-1982
firebase deploy --only functions:backupToR2 --project sci-map-1982
firebase functions:log --only backupToR2 --project sci-map-1982
```

When migrating, retire the old `everyHalfHourCrontab` schedule and
`onCommandBackupIpfs` trigger in each project where they were deployed.
The targeted deployments above leave those functions in place. Existing
`db/` files and Firestore CID records remain untouched.

Check the logs after two ticks. Each service reports completion or failure
separately. With no file changes the second Storage result should have
`uploaded` equal to zero. A failed service does not cancel the others.
Each run has one UTC ID. The services are read independently, so the ID does
not represent a transaction across services.

## Overlapping runs

Manual and scheduled runs acquire the same lock in a Firestore transaction.
If the lock is active when an invocation starts, it logs
`Backup already running, skipping` and exits without starting any transfers.
If Firestore cannot confirm ownership, the entire run fails.

The owner releases the lock on success or failure. If the process is killed,
the next invocation can replace the lock once it is 9 minutes 30 seconds old,
using Firestore server time. This gives the 9-minute function timeout a
30-second margin. Firestore exports and restores ignore the lock document,
including when restoring with `--replace`.

## List and restore locally

Node 22 can list backups and preview restores without Cloudflare or Firebase
credentials. Install the Functions dependencies before applying a restore.
By default, the CLI uses the public indexes and downloads. If all three R2
environment variables are set, it uses the authenticated S3 API instead.
Read-only R2 credentials suffice for this mode. Append `--public` to either
command to force public reads.

```sh
node functions/backup/cli.js list
node functions/backup/cli.js list storage
```

The first size column gives compressed bytes for a database or the sum of
all original file sizes for Storage. The second gives the R2 snapshot object's
size, which for Storage is just the manifest. Copy the exact UTC ID for the
service you want.

For a restore, use a Google service account with write access to the **destination**.
Create the destination resources first. Set the credential path outside this repository.
The following examples preview the destination and operation without writing.

```sh
export GOOGLE_APPLICATION_CREDENTIALS="$HOME/.config/scimap/target-service-account.json"
ID='2026-01-01T00:10:00.000Z'  # replace with an ID from list
node functions/backup/cli.js restore rtdb "$ID" --database-url https://target-default-rtdb.firebaseio.com
node functions/backup/cli.js restore firestore "$ID" --project target-project
node functions/backup/cli.js restore storage "$ID" --bucket target-project.firebasestorage.app
```

Append `--apply` to execute the selected restore.

- RTDB always replaces the entire root at the supplied instance URL.
- Firestore and Storage overwrite matching documents or file paths. Add
  `--replace --apply` to also delete destination entries absent from that
  snapshot. Deletion starts only after all snapshot entries have been written.
- Firestore references within the source database are remapped to the destination.
  URLs stored as strings stay unchanged. Storage restores the original paths,
  bytes, content headers and custom metadata. Firebase generates new object
  generations and document creation/update times.
- Restore to an empty project first. Pause writers and consider disabling
  triggers that could act on restored data. Restores across multiple writes
  are not atomic. On failure, fix the cause and rerun the same command.
  Database restores need local temporary space for the uncompressed snapshot.
  Firebase Auth accounts, rules and indexes are outside these backups.

## Format and limits

Each database has its own budget of 3,000,000,000 bytes by default. After a
successful check the job removes the oldest snapshots under `snapshots/v1/` until
the compressed total fits. An individual snapshot over the budget fails
before publication and leaves previous snapshots intact. If a lowered budget
cannot fit the newest existing snapshot, the job reports the error and
preserves it. Storage has no retention limit.

Storage lists object metadata and existing R2 keys. The source bucket, path
and generation identify an immutable version under `objects/v1/`. The function
streams only missing or size-mismatched versions, pinning the generation during
download. Metadata-only changes appear in the next manifest without a file
download. Manifests contain both public URLs and stable R2 keys. A failed run
can reuse files it uploaded before failure. Deleting a shared object can break
multiple older snapshots.

At the default frequency there are 144 scheduled checks per day. Budget for
[Firestore document reads](https://firebase.google.com/docs/firestore/pricing)
according to the comparison method above.
Firestore uses [recursive listing at a fixed read time](https://firebase.google.com/docs/firestore/reference/rest/v1/projects.databases.documents/list).
The single RTDB root export and restore must fit the
[256 MB REST limits](https://firebase.google.com/docs/database/usage/limits).
Monitor the 540-second function timeout, especially during the initial Storage
copy. The function also has `maxInstances` set to 1.

Run the offline tests with `node --test functions/backup/*.test.js`.
