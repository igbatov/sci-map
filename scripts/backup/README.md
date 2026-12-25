# Firebase backups on Cloudflare R2

The production function `backupToR2` runs every ten minutes in UTC on
`sci-map-1982`. Staging and
the emulator do not register this R2 job.

| Service | R2 bucket | Snapshot | Retention |
| --- | --- | --- | --- |
| Realtime Database | `sci-map-rtdb` | Gzipped root JSON including priorities | 10 GB |
| Default Firestore database | `sci-map-firestore` | Gzipped newline-delimited JSON with typed REST fields, including subcollections | 10 GB |
| Default Storage bucket | `sci-map-storage` | JSON manifest linking every file in that snapshot | All manifests and versions |

**Public access** — Anyone with a snapshot URL can download its contents,
including user data protected by Firebase rules and Storage metadata such as
download tokens. The URLs use the public R2 hosts in the [project README](../../README.md#public-backup).
Keep write access and all credentials private. Check what is in the databases before deploying.

## Enable the schedule

1. Create or confirm the three buckets and their public hosts. If a hostname
   changes, update `publicUrls` in [r2.js](../../functions/backup/r2.js).
   Keep lifecycle expiration off for `snapshots/v1/` and `objects/v1/`.
2. Create [R2 S3 credentials](https://developers.cloudflare.com/r2/api/tokens/)
   scoped to these buckets with Object Read & Write. The job needs to list,
   upload and delete objects. The Firebase runtime service account needs read
   access to all three Firebase services.
3. From the repository root with Node 22 and the Firebase CLI, install the
   Functions dependencies, supply the Cloudflare account ID and S3 keys at the
   prompts, then deploy just the new function.

```sh
npm ci --prefix functions
firebase functions:secrets:set R2_ACCOUNT_ID --project sci-map-1982
firebase functions:secrets:set R2_ACCESS_KEY_ID --project sci-map-1982
firebase functions:secrets:set R2_SECRET_ACCESS_KEY --project sci-map-1982
firebase deploy --only functions:backupToR2 --project sci-map-1982
firebase functions:log --only backupToR2 --project sci-map-1982
```

Check the logs after two ticks. Each service reports completion or failure
separately. With no file changes the second Storage result should have
`uploaded` equal to zero. A failed service does not cancel the others.
Each run has one UTC ID. The services are read independently, so the ID does
not represent a transaction across services.

## List and restore locally

Use the same Functions dependencies. Export `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`
and `R2_SECRET_ACCESS_KEY` in your shell. Read-only R2 credentials are enough
for both commands. The CLI reads from the authenticated S3 API even when the
public host is unavailable.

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

Each database has its own 10,000,000,000-byte budget. After a successful
upload the job removes the oldest snapshots under `snapshots/v1/` until
the compressed total fits. An individual snapshot over the budget fails
before publication and leaves previous snapshots intact.

Storage lists object metadata and existing R2 keys. The source bucket, path
and generation identify an immutable version under `objects/v1/`. The function
streams only missing or size-mismatched versions, pinning the generation during
download. Metadata-only changes appear in the next manifest without a file
download. Manifests contain both public URLs and stable R2 keys. A failed run
can reuse files it uploaded before failure. Deleting a shared object can break
multiple older snapshots.

Budget for 144 full database reads per day, including
[Firestore document reads](https://firebase.google.com/docs/firestore/pricing).
Firestore uses [recursive listing at a fixed read time](https://firebase.google.com/docs/firestore/reference/rest/v1/projects.databases.documents/list).
The single RTDB root export and restore must fit the
[256 MB REST limits](https://firebase.google.com/docs/database/usage/limits).
Monitor the 540-second function timeout, especially during the initial Storage
copy. The job runs at moqst one instance at a time.

Run the offline tests with `node --test functions/backup/*.test.js`.
