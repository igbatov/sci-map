# Concept

Goal: boost human activity to push forward science as fast as possible.

This is first draft MVP of the application for crowdsourced "Map Of Science".
Its intent is to show concept of the map and gather feedback to build appropriate application.

The goal for the project is to 
 - give clear and holistic view of all knowledge and problems that we have with the best explanations available
 - direct people into groups and companies for practical actions to solve these problems

We post jobs and show their connection with question that will help to solve most interesting and hard question of humanity.

We also want to create search platform where one can select its skills and will find companies from our list that
are searching for candidates with such skills.

# Rules
First draft of map is based on concept of [Zettelkasten](https://writingcooperative.com/zettelkasten-how-one-german-scholar-was-so-freakishly-productive-997e4e0ca125)
and [Hierarchical Network](https://fibery.io/blog/the-knowledge-organization/).

Let's postulate that everything in the world is the phenomena that 
1) is produced by one or several other phenomenas
2) has some theory that describes its internal mechanics/structure (or at least hypothesis that should be verified by further experiments)

For example quantum fields produces particles, particles produce atoms, atoms produces molecules, molecules produces cells, cell produces animals,
animals produce social hierarchies, which produce artifacts and so on.

So basically we have a graph of phenomenas that is connected by which produces which (if some phenomena influence other, we also call it "produce").

However, number of phenomenas produced may be enormous, so to ease exploration of map we want to organize them in hierarchical groups.
For example Human produces Culture that consists from Science, Languages, Arts, Philosophy, Countries and so on
And Science is just a name for group of other groups - Physics, Medicine, Mathematics, Economics and so on.

In contrast to causal connections between phenomenas, organization in hierarchical groups is subjective and can have multiple equally useful variants.

Also, it is important that very often we do not know yet exactly what really produces phenomena and its internal mechanics.
We know maybe some correlations and connected facts and have some hypothesis or theories about it.
And we know that this hypothesis should be further verified by experiments.

Also, some phenomenas involve a complex concepts that has its own non-trivial structure.
(For example a cell is such a complex phenomena with its own structure).

With these assumptions in mind let's define structure of map

## Phenomena-produces-phenomena hierarchical structure
General rule of the map: every node follows from the other nodes (premise nodes) by means of induction, deduction or abduction.
Also, two nodes A and B are linked in case one should understand model of A to understand B (we can say that A uses concept B).

Every node represents an experimental fact (E) or model/concept (M).

One node contains others if its contents describe it descendants (abstract them on a more high level).

Description of node should be as vivid and simple as possible. 
One should be able to understand contents of node if she understood premise nodes with no need for any additional research.
Time to read and understand contents of one node ideally should be no more than 15 min.

## Node contents
Node content consists from
1) users description of the topic
2) connections to other nodes (see explanation above)
3) list of links to resources (books, videos, blog articles etc) that describes topic in details, every resource can be marked as ["to read", "already read"] and have personal rating (rate 1/2/3/4/5 stars)
4) list of links to crowdfunding campaigns that push this topic forward
5) list of links to the jobs that will help to make progress on the topic

## Example
https://scimap.org/

# How to build such project?

There are 3 phases

1) (we are currently here) MVP of map and its content - just enough to assess that such map can be constructed in a way that makes sense

2) If step 1) will be successful we want to find people that think this project is interesting to them and they are ready to add facts, 
theories and formulate viable hypothesis to the problem.
Value for people to invest in project - is to to share their knowledge in a graphically clear manner, to put together puzzle and attract enthusiasts to work with.
We are looking to create community and rules that will deliver easily explorable information and connections (in a form of a map)
with emphasize on formulation of viable hypothesis and steps to be taken to test them.

3) If step 2) will be successful we need to find investments to scale project.

# Collaborative editing in MVP
Technically hard part of project is collaborative editing.
For MVP we want most simple still workable solution.

Right now we will try Alternative #0 (see below) but maybe better solution will be discovered later.

## Alternative #0 (optimistic update) - any new user has tag 'map_editor' and can edit anything in realtime
These updates will be sent to watchers of node
(users with tags 'map_editor' and 'experienced' who subscribed to updates of node content).
If any experienced user noticed intentional abuse of node content he can revoke tag 'map_editor' from
inexperienced one after public discuss of this case in a sci-map chat.
Node content can be easily restored from history by experienced user who banned inexperienced.

Move and removal of node also can be reverted from history of map change.

User can be granted tag 'experienced' by any other already experienced user.

## Alternative #1 (pessimistic update) - any registered user can edit anything in realtime with pre-approve for several first modifications
Every new user (NU) can do everything, but to see his modifications on scimap.org
they should be approved by any experienced user (EU) for the first several times.
After that EU can give NU tag "experienced".
With this tag NU becomes EU and all his modifications goes to scimap.org instantly.

Any user can report that some content is inappropriate.
This report will go to EU other than author of last version of reported content.
After check EU can drop tag "experienced" from the author of inappropriate content
(or even ban him for some time).

There can be rare event that after approve new content cannot be merged into scimap automatically because edited content
already changed. If this is the case EU should change new content manually.

## Alternative #3 (version control) - using github
More sophisticated solution can be push map to github in json format and make version control like code developers do.
In this solution every contributor has only its own version of map and button "download your version of map" (the last one will download json file).
After editing is done contributor creates new branch from master in github, overwrite it with downloaded json,
manually merge last master, manually resolve conflicts (if any), open merge request is merged to master by someone with appropriate rights.

This github solution gives more control on map versioning but require contributors to learn new skills - how to work in github and merge json manually.

# Personalization of map
Besides users that can edit anything we can allow for everyone registered user to personalize its map 
- add comments to nodes that visible ony to them and pin some nodes that are of the most interest only for them.
There is no collaborative editing for such users so this is simple in developing.

# Application setup for developers

Install git

Clone project to your computer

```shell
git clone https://github.com/igbatov/sci-map.git
```

[Install nvm](https://github.com/nvm-sh/nvm?tab=readme-ov-file#installing-and-updating)

Install node 21 with nvm and use it

```shell
nvm install 21
nvm use 21
```

Install yarn
```shell
brew install yarn
```

Install packages needed to build scimap
```
cd scimap
yarn install
```

### Install firebase-tools (once)
```shell
$ npm install -g firebase-tools
$ firebase logout
$ firebase login
```
### Choose emulators to run

Check all except "Hostings"
```shell
firebase init emulators
```

### Install java
See java.com

### Run emulator with exported data
```shell
firebase emulators:start --import=functions/data
```

### Save data from running emulator
If you can changed smth on map under firebase emulator and want to use it further then save data
```shell
firebase emulators:export functions/data
```


## Compiles and hot-reloads for development
```
yarn serve
```

## Compiles and minifies for production
```
yarn build
```

## Run your unit tests
```
yarn test:unit
yarn test:unit intersect.spec.ts
```

## Run your end-to-end tests
```
yarn test:e2e
```

## Lints and fixes files
```
yarn lint
```

## Customize configuration
See [Configuration Reference](https://cli.vuejs.org/config/).

# Firebase commands
You can deploy security rules for realtime database and storage as well as function definitions with following command
## Deploy security rules
### Storage rules
Sits in file storage.rules
You can deploy it in production with
```shell
firebase deploy --only storage
```

### Realtime database rules
Sits in file database.rules.json
You can deploy it in production with
```shell
firebase deploy --only database
```

### Firestore rules
Sits in file firestore.rules
You can deploy it in production with
```shell
firebase deploy --only firestore
```
### Firestore indexes
Sits in file firestore.indexes.json
You sync it from production with
```shell
firebase firestore:indexes > firestore.indexes.json
```

## Firebase function
Sits in ./function index.js (and included in it files)

### Deploy functions on production
Generate private key in firebase console as described here https://firebase.google.com/docs/admin/setup#initialize_the_sdk_in_non-google_environments
Move this file to /scripts/private-key.json
Then 
```shell
$ firebase deploy --only functions
```
### Look for logs in production
https://console.cloud.google.com/logs/query
https://console.firebase.google.com/project/sci-map-1982/functions/logs
[Google Cloud UI](https://console.cloud.google.com/logs/query;query=resource.type%3D%22cloud_function%22;storageScope=storage,projects%2Fsci-map-1982%2Flocations%2Fglobal%2Fbuckets%2F_Default%2Fviews%2F_Default,projects%2Fsci-map-1982%2Flocations%2Fglobal%2Fbuckets%2F_Required%2Fviews%2F_AllLogs,projects%2Fsci-map-1982%2Flocations%2Fglobal%2Fbuckets%2F_Default%2Fviews%2F_AllLogs;cursorTimestamp=2023-12-10T06:55:34.484210558Z;duration=PT1H?project=sci-map-1982)
[example](https://console.cloud.google.com/logs/query;query=SEARCH%2528%22STARTED%20PROCESSING%22%2529%0Aresource.type%3D%22cloud_function%22;storageScope=storage,projects%2Fsci-map-1982%2Flocations%2Fglobal%2Fbuckets%2F_Default%2Fviews%2F_Default,projects%2Fsci-map-1982%2Flocations%2Fglobal%2Fbuckets%2F_Required%2Fviews%2F_AllLogs,projects%2Fsci-map-1982%2Flocations%2Fglobal%2Fbuckets%2F_Default%2Fviews%2F_AllLogs;summaryFields=:false:32:beginning;lfeCustomFields=resource%252Ftype;cursorTimestamp=2024-03-25T16:00:12.252627Z;duration=P2D?authuser=0&project=sci-map-1982&hl=en&duet=true)
or
```shell
firebase functions:log
```

### Set secrets for functions
Change the value of an existing secret
```shell
firebase functions:secrets:set SECRET_NAME
```
View the value of a secret
```shell
firebase functions:secrets:access SECRET_NAME
```
 Destroy a secret
```shell
firebase functions:secrets:destroy SECRET_NAME
```
View all secret versions and their state
```shell
firebase functions:secrets:get SECRET_NAME
```

### Run app on emulator
Set in src/api/api.ts
```shell
yarn serve
```

#### Emulate schedule function
Emulator does not support schedule
To imitate schedule locally you can run it in shell:
```shell
firebase functions:shell
>setInterval(() => cleanProcessedEventIDs(), 60000)
````

## Run app in docker
```shell script
docker build -t sci-map .
docker run -d -p 80:80 --rm --name sci-map sci-map
```

## Deploy with gitlab
https://blog.logrocket.com/how-to-auto-deploy-a-vue-application-using-gitlab-ci-cd-on-ubuntu/
Don't forget to disable shared runners in your gitlab.com account (section Runners in https://gitlab.com/<username>/sci-map/-/settings/ci_cd)

### If deploy job fails with "no space left on device"
Just ssh to your host and do
```shell
docker system prune --all
```

### upload picture to cdn
```shell
gcloud storage cp \~/Downloads/Path_integral_example.gif       gs://sci-map-cdn/images/
```

## Deploy with github and firebase
https://firebase.google.com/docs/hosting/github-integration

## Backups
The [backup and restore guide](scripts/backup/README.md) covers setup, retention
and local restore commands. The production job sends Realtime Database and
Firestore snapshots to Cloudflare R2 and Filebase IPFS. Storage stays on R2.

### Backup strategy

Edit [functions/backup/config.js](functions/backup/config.js) to configure the
production job. Each database is checked independently.

| Setting | Default | Options and behavior |
| --- | --- | --- |
| `rtdb` | `'sha256'` | `'sha256'` downloads the root and compares its contents. `'etag'` checks Firebase's ETag first to avoid downloading unchanged data. |
| `firestore` | `'trigger'` | `'trigger'` checks a change marker and skips quiet scans. `'sha256'` reads all documents each time and compares their contents. |
| `frequencyMinutes` | `10` | Positive whole minutes between scheduled checks for all three services. |
| `bucketSizeGB` | `3` | Maximum total compressed size per database on each provider, in decimal GB. Oldest snapshots expire first. |
| `maxFiles` | `{r2: Infinity, ipfs: 490}` | R2 has no file count limit. The shared IPFS bucket includes both databases and both index files. |

Storage keeps every manifest and file version. A database check that finds no
change keeps the existing snapshot and download link. Switching comparison
methods creates a fresh baseline on the next successful check.

Follow the [provider setup and migration steps](scripts/backup/README.md#enable-the-schedule)
before the first deployment. **Deploy both functions** after config changes.
Deploy the change tracker first so Firestore writes are tracked before the
scheduler starts using the marker.

```sh
firebase deploy --only functions:trackFirestoreBackupChanges --project sci-map-1982
firebase deploy --only functions:backupToR2 --project sci-map-1982
```

Trigger mode covers creates, updates and deletes, including subcollections.
It can save a snapshot after a write is reverted. Delayed events can move a
change to the next run. Choose SHA-256 for an independent check on every run.
See [comparison costs and recovery](scripts/backup/README.md#change-detection).

### Public backup

Browse snapshots by UTC date, download the latest backup or use the JSON indexes
in scripts. [Open the IPFS catalog](https://pub-c6344c8891544d64a45c3766885f1534.r2.dev/ipfs.html)
for Realtime Database and Firestore snapshots, or use the R2 catalogs below.

| Service | Browse snapshots | JSON index |
| --- | --- | --- |
| Realtime Database | [Downloads](https://pub-c6344c8891544d64a45c3766885f1534.r2.dev/index.html) | [index.json](https://pub-c6344c8891544d64a45c3766885f1534.r2.dev/index.json) |
| Firestore | [Downloads](https://pub-ed72dc28c46444568d9290231d4f19d7.r2.dev/index.html) | [index.json](https://pub-ed72dc28c46444568d9290231d4f19d7.r2.dev/index.json) |
| Storage | [File manifests](https://pub-31cc1095893340749dd923fb234b237b.r2.dev/index.html) | [index.json](https://pub-31cc1095893340749dd923fb234b237b.r2.dev/index.json) |

Run `node functions/backup/cli.js list` to see snapshot IDs, sizes and public links
without R2 credentials. **Anyone can download the indexed data**, including
fields normally restricted by Firebase rules and Storage download tokens.

### Run a backup manually

Once `backupToR2` is deployed, you can start an extra check of Realtime Database,
Firestore and Storage without changing the schedule. Storage still
copies only new or changed files and creates a complete snapshot manifest.

1. Open [Cloud Scheduler for sci-map-1982](https://console.cloud.google.com/cloudscheduler?project=sci-map-1982).
2. Select `firebase-schedule-backupToR2-us-central1` and click **Force run**.
3. Check the [Firebase Functions logs](https://console.firebase.google.com/project/sci-map-1982/functions/logs)
   for `backupToR2`. Look for `R2 backup complete` and `IPFS backup complete`
   or the corresponding `backup unchanged` messages with the same run ID.
   An unchanged database logs its existing `snapshotId`. Force run applies the same comparison methods.

If another backup holds the lock when the function starts, it logs
`Backup already running, skipping` and exits without creating a snapshot.

### Native Firebase Realtime Database
Backups can be configured from the firebase UI
You can also create backup manually from the firebase UI

### Firestore

#### Backups from gc console—https://cloud.google.com/firestore/docs/backups?hl=en

List backup schedules 
```shell
gcloud alpha firestore backups schedules list --database='(default)'
```

List backups
```shell
gcloud alpha firestore backups list --format="table(name, database, state)"
```

Backup can be restored only to a new database
```shell
gcloud alpha firestore databases restore \
--source-backup=projects/PROJECT_ID/locations/LOCATION/backups/BACKUP_ID \
--destination-database='DATABASE_ID'
```

#### Firestore also has PITR
Point-in-time https://cloud.google.com/firestore/docs/pitr?hl=en

#### Firestore also has import/export feature
https://console.cloud.google.com/firestore/databases/-default-/import-export?authuser=0&hl=en&project=sci-map-1982

List objects in bucket
```shell
gcloud storage ls --recursive gs://firestore_custom_backup/
```

Export to a backup
```shell
gcloud firestore export gs://firestore_custom_backup/ --database='(default)'
```

Import from backup
```shell
gcloud firestore import gs://firestore_custom_backup/2024-05-04T11:21:09_97658/ --database='(default)'
```

## Admin scripts
You can write scripts that should be run manually by admin in the /scripts directory.

See README.md there.

For example, after restoring a realtime database from backup on a special date in the past, you may want to remove 
logs in firestore after this date to keep logs and database in sync.

You can do this with
```shell
cd scripts
npm run remove-change-logs # before run edit FROM_TIMESTAMP in remove-change-logs.ts (milliseconds after which all logs will be removed)
```
It is recommended to manually backup whole firestore DB before running this script (see [firestore import/export](https://console.cloud.google.com/firestore/databases/-default-/import-export?authuser=0&hl=en&project=sci-map-1982)) 

## Temporary block all editing
In case you want to temporary block all editing (for example while database restore is in progress)
you can 
- change in database.rules.json map_editor to xxxmap_editorxxx
- deploy new rules
- do restore
- change in database.rules.json xxxmap_editorxxx to map_editor
- deploy new rules

# Deploy a SciMap on a brand-new firebase project
## 0. Fork github code to your own project
## 1. Create a new firebase project, install firebase-tools cli
See the official firebase documentation for this step.
Let's say the name of the project will by "sci-map-stg".
## 2. Create Realtime Database in a firebase project
See the official firebase documentation for this step.
Optionally download the latest [Realtime Database backup](#public-backup)
and decompress the JSON file before importing it.
## 3. Create Google Authentication in firebase
See the official firebase documentation for this step.
## 4. Create Firestore in firebase
See the official firebase documentation for this step.
## 5. Create Storage in firebase
See the official firebase documentation for this step.
## 6. Enable Function in firebase
See the official firebase documentation for this step.
## 7. Enable Hosting in firebase
See the official firebase documentation for this step.
## 8. Register web app and get SDK config
https://firebase.google.com/docs/web/setup#register-app
Place config json in src/prodConfig (for prod project) and src/stgConfig (for stg project)
## 9. Deploy code to firebase hosting
On prod
```shell
yarn deploy:prod
```
On stage
```shell
yarn deploy:prod
```
That's it!

# Alternative visualizations
Here are some other approaches to visualize the same structure (which is called "hierarchical network" or "hierarchical graph")
Bubbles
https://www.figma.com/proto/gdsTx92knJmXZjSUAmYeO7/scimap?node-id=2-753&starting-point-node-id=2%3A753&scaling=scale-down
Chord diagram
https://onlinelibrary.wiley.com/cms/asset/e8bfe23d-0499-4a11-a4a4-58647afc9d58/cgf13610-fig-0010-m.jpg
https://miro.medium.com/v2/resize:fit:1400/format:webp/1*FBaB_aGUcWbfrLr1Ric5bQ.png



