# Heavy Rotation 2026

Develop and test locally. Push tested checkpoints to GitHub so you can switch machines. Reserve the next Fly.io deployment for final integration checks before publication.

For an optional MP4 after the blurb, see [Optional video on Mac](../docs/2026-curator.md#optional-video-on-mac) for the note format, validation, conversion, deployment and upload commands.

## Local development

For circular profile photos, see [Position circular portraits on macOS](../docs/2026-curator.md#position-circular-portraits-on-macos). Run `npm run portraits` to edit locally and `npm run upload` to sync after updating the server.

Use Node.js 24 LTS and run these commands from `2026/`.

```sh
npm ci
npm test
npm start
```

`npm test` builds the production sky and checks the HTTP routes, emitted assets and SQLite persistence. Open [localhost:8080/2026/](http://localhost:8080/2026/) for the production build, or run `npm run dev` for the Vite development server. The service binds to loopback by default. Set `HOST` and `PORT` to override the defaults.

SQLite uses `.heavy-rotation-data/heavy-rotation.sqlite` in the repository root. Set `DATA_DIR` to an existing writable directory to use a different location. Startup seeds one fictional edition record. `GET /healthz` checks that SQLite can read it and returns HTTP 503 if it is unavailable.

## Container and Fly.io

From the repository root, you can run the container locally with a named volume.

```sh
docker build -t heavy-rotation-2026 .
docker run --rm -p 127.0.0.1:8080:8080 --mount source=heavy_rotation_local,target=/data heavy-rotation-2026
```

For Fly, use authenticated `flyctl`. [fly.toml](../fly.toml) targets `heavy-rotation` in Ashburn, Virginia (`iad`). Use one Machine with one `heavy_rotation_data` volume mounted at `/data`. The single Machine can be unavailable during redeploys and recovery. [Fly Volume documentation](https://fly.io/volumes/)

Run these commands from the repository root after the app and any required resource changes are approved. Create the volume only if the target app needs one.

```sh
fly volumes create heavy_rotation_data --app heavy-rotation --region iad --size 1
fly deploy --config fly.toml --app heavy-rotation --remote-only --ha=false
fly status --app heavy-rotation
curl -i https://heavy-rotation.fly.dev/
curl -f https://heavy-rotation.fly.dev/healthz
```

If the Windows remote builder fails to resolve a Codex worktree path, deploy from a regular checkout of the same commit. A temporary staging directory also works. Copy `fly.toml`, `.dockerignore`, and the files explicitly allowed by `.dockerignore`, preserving their relative paths.

The build includes the public sky and its interface assets. The Docker context allowlist excludes the 2025 site, submissions, private photos and local data. Independent backups and a restore drill are part of publication.

## Sky controls and credits

The vinyl cover and sky use the Orion Nebula photograph. Select Orion Nebula in the footer for image credits.

- [Orion Nebula](https://science.nasa.gov/missions/roman-space-telescope/nasas-roman-image-of-orion-nebula-showcases-widespread-star-birth/) by NASA, STScI, and Caltech/IPAC. Processing by Joseph DePasquale, Robert Hurt, Alyssa Pagan, Dario Fadda, and Maxime Rizzo.

## Local constellation viewer

From `2026/`, build the site, import the bundled fictional yearbook, and start the loopback-only fixture server.

```sh
npm run build
node import.js --fixtures
node server.js --local-fixtures
```

Open [127.0.0.1:8080/2026/](http://127.0.0.1:8080/2026/) and choose a test viewer. Dad and Alex each see Alex and Sam. Sam sees Alex, Sam and Priya. Una has an empty sky. All text and album art in the fixture are synthetic.

The fixture commands default to `.heavy-rotation-data/fixtures/`. Point them at the same directory with `DATA_DIR` if you override it. The fixture picker requires the loopback address and an explicitly imported fixture edition. The production server rejects fixture mode.

Full top 10 lists opens the authorized constellation. Select a portrait to read the profile, then use Next, arrow keys or a horizontal swipe. Back or Escape returns to the constellation. Only photos opens an attributed gallery excluding portraits. Both portraits and gallery photos open in the protected viewer.

## Import an edition

Run `node import.js <manifest.json>` with a local manifest in the format shown in [the synthetic example](fixtures/edition.json). Keep manifests and their images in a private directory outside the source tree. `DATA_DIR` selects the database directory. The import replaces one edition in a single SQLite transaction.

- Set `year` and `published` for the edition. Use `published: false` while preparing a private edition.
- Give each person and group a stable lowercase ID. Use those IDs for group members, submission authors and grant endpoints. A person can be a viewer without contributing.
- List submissions, favourites and photos in the intended display order. Each submission needs at least one PNG, JPEG or WebP image. Use paths relative to the manifest directory. Photos are copied into SQLite.
- Before the first incremental photo job, reimport the full manifest to replace the edition. Replacement issues new photo URLs and keeps invitations and sessions for retained viewer IDs. Removing a viewer deletes their invitation and sessions, even if a later import reuses their ID. After an incremental job, the importer rejects full replacement.

## Prepare and publish photos

Use Node.js 24 and run `npm ci` from `2026/` to install Sharp and the other tooling. Put the source images, curator manifest and stages in a private directory outside the source tree. Set `DATA_DIR` to the existing target directory. For local development, use a separate directory with synthetic data.

The photo manifest has `year: 2026` and a `contributors` array. This example gives an existing viewer access to a new submission. The viewer must already exist or be included as a new contributor in the same job.

```json
{
  "year": 2026,
  "contributors": [
    {
      "person": "taylor",
      "submission": {
        "name": "Taylor",
        "blurb": "My year in music.",
        "favourites": [{ "title": "A favourite album", "type": "Album" }]
      },
      "grantTo": ["dad"],
      "photos": [
        { "key": "portrait", "source": "taylor/portrait.jpg" },
        { "key": "concert", "source": "taylor/concert.png" }
      ]
    }
  ]
}
```

- For a blank target, use an existing empty data directory. The first job creates an unpublished edition. To seed groups, memberships and viewer-only people for initial publication, start with an unpublished edition import, take a backup and migrate its photos before release.
- Use permanent curator keys for each contributor's photos. Keep a key when replacing its source. The first photo is the profile, and the rest form the gallery. New photos append. To reorder, add an `order` array with every resulting key in display order. Add a `remove` array to delete specific keys. Leaving photos or contributors out of a manifest keeps their existing records.
- To migrate embedded photos and retain their URLs, get the existing photo IDs from the authorized roster's `photoDetails` on a private local instance with a copy of the edition. Set `legacyId` on each corresponding entry alongside the desired curator `key` and source. Embedded photos use their ID as their key until migrated. Production serves prepared copies only. Local imports still serve a single embedded file at all sizes.
- `submission` and `grantTo` apply when adding a submission. The job keeps existing people, group memberships, grants and invitations. Reusing a contributor manifest after a grant is revoked leaves the revocation in effect.
- Preparation accepts still JPEG, PNG and WebP. It applies the source orientation, strips metadata and preserves full pixel dimensions. It adds a 480 px WebP when the longest edge exceeds 480 px, and a 1600 px WebP when the edge exceeds 1600 px. Use `--single-file` to prepare sanitized full copies with no derivatives for local development.

| Operation | Command |
| --- | --- |
| Review the inventory | `node prepare-photos.js --manifest "$manifest" --dry-run` |
| Prepare an edition | `node prepare-photos.js --manifest "$manifest" --stage "$stage"` |
| Prepare a late submission | `node prepare-photos.js --manifest "$manifest" --person taylor --stage "$stage"` |
| Add photos to an existing submission | `node prepare-photos.js --manifest "$manifest" --person taylor --photos-only --stage "$stage"` |
| Transfer to the local target and commit | `node publish-photos.js apply --stage "$stage"` |
| Retry after interruption | Repeat `node publish-photos.js apply --stage "$stage"` |
| Restore the previous photo references | `node publish-photos.js rollback --job "$job"` |

Each preparation uses a fresh stage directory. Preparation reports new, changed, unchanged, explicitly removed and missing sources. A missing source prevents the job receipt from being written. Correct the manifest or source and prepare at a fresh stage path. Review the report before applying the job. If the target submissions changed since preparation, prepare a fresh job against the current inventory.

Apply verifies files and installs revisions under `$DATA_DIR/photos/<year>/<id>/<revision>/` before committing the photo references. Repeating an interrupted apply reuses verified files, and repeating a committed job transfers zero files. Verify the existing URLs, new variants and full downloads with an allowed viewer and check direct denials with another viewer. Rollback preserves existing grants and publication state, and refuses to overwrite later changes to affected submissions. If the job created a submission, rollback removes it and retains any new person who has since gained credentials or audience records.

The roster retains its ordered `photos` URL array. Its matching `photoDetails` entries include the ID, role, order, full dimensions, `hasHiRes`, and the variant URLs. The bare URL is a medium alias. `/small`, `/medium`, `/original` and `/download` resolve the best available file on each authorized request. Download attaches the full copy. Preview and backup files stay private.

### Private folder and Fly transport

Run `npm run upload` from this package to prepare current Obsidian submissions and review changes before confirming the transfer. Enter the folder once. Use `npm run upload -- --dry-run` for local validation only.

For a `display_name` change with the same ID, use [rename one person on macOS](../docs/2026-curator.md#rename-one-person-on-macos) with `npm run rename -- PERSON_ID`.

Follow the [private folder guide](../docs/2026-curator.md) for the Obsidian template, HEIC handling, validation, incremental text updates and scripted Fly preparation and activation. The generated manifest goes to `prepare-photos.js` or `fly-photos.js prepare`. Avoid the full replacement importer for partial data.

The transport above still needs a Fly rehearsal. Keep the reviewed stage and the previous revisions through verification. Measure prepared photos, SQLite, the inbox, staging directories and retained revisions before choosing a volume size. Unreferenced revisions and abandoned stage directories require separate cleanup.

## Personal invitations

From `2026/`, issue a link for a person ID in the imported edition. Use the viewer site's origin and point `DATA_DIR` at the same local database used for the import. For a synthetic fixture walkthrough, start the fixture server as above and run:

```sh
node invite.js --fixtures issue dad http://127.0.0.1:8080
node invite.js --fixtures revoke dad
```

Omit `--fixtures` to manage a regular local edition. The issue command prints the complete link once. Copy it privately. The link's secret stays in the URL fragment until the browser clears it from the address bar and exchanges it in a POST body. The server stores digests of the invitation and session tokens. Production sessions use a Secure, HttpOnly cookie, and the local server supports loopback HTTP.

Each viewer ID has one active invitation. Tell recipients that anyone they forward it to will see the same submissions, including future changes to their access. Viewers can reuse the link on multiple devices. A session lasts up to 90 days on each device, and signing out ends that device's session. A revoked link and every session it created stop working immediately. To replace a link, revoke it and issue a new one. Invitations can be prepared before publication and can be used while the edition is published.

## Review, back up and release

Run the curator commands from `2026/`. Set `DATA_DIR` to the intended edition database directory. Use the same setting for imports, invitations and the server. Add `--fixtures` immediately after `curator.js` when reviewing or changing the bundled fixture edition.

1. Import with `published: false`. Review every viewer with `node curator.js preview`, or pass a viewer ID to review one person. The JSON includes the edition's publication state and each viewer's constellations and ordered rosters, including Other Stars and empty audiences. Keep this output private. Preview works while the edition is unpublished and leaves its state unchanged.
2. Run `node curator.js backup <new-backup-dir>`. This takes a consistent SQLite snapshot while the service can be running. It includes publication state, invitations, sessions, embedded photos, live external revisions and prior revisions needed for rollback. The command verifies external checksums before exposing the database snapshot. Keep a private copy outside the live volume, with access limited to the curator. Take a fresh backup after changes to the edition or invitations.
3. Run `node curator.js restore <backup-dir> <new-data-dir>`. Both commands require a new destination directory with an existing parent and verify SQLite integrity and foreign keys. Wait for success before using a destination. Point a separate loopback server at the restored directory. Check the audience preview and verify that a test invitation, authorized photos and direct denials work there. For recovery, reconcile changes and revocations since the snapshot before serving the restored directory. Restoring a snapshot can bring back links, sessions and access that were valid when it was taken.
4. Before release, inspect the public build and container inputs for submissions, private photos, databases and fixture data. Walk through invitation sign-in and sign-out on phone and desktop. Check empty audiences, keyboard navigation, photo cycling, and that the tour stays in the selected roster. Rehearse on synthetic data.
5. For release, verify the target database and the final audience report. Run `node curator.js publish` against the intended database and check the published service with a curator-controlled invitation before sharing links. Run `node curator.js unpublish` to close access immediately. Republishing re-enables existing invitations and unexpired sessions unless they have been revoked. A subsequent import applies the manifest's `published` flag.

GitHub Pages is disabled. The deployment workflow is manual only.

## Mobile preview

Import `fixtures/mobile/edition.json` with `node import.js fixtures/mobile/edition.json` into a fresh local data directory. Use the same `DATA_DIR` for the server and invitation commands. Viewer `sam` can see both clubs. Each pick has a title, artist, category and note. Imports also accept `type` for category and `credit` for artist. The database stores the artist as `credit`. Credits and notes are optional.

Opening a profile or pausing on it for 450 ms marks its star as visited. Progress resets on reload or sign-out.

The four fictional profiles use Unsplash stock portraits. The names and recommendations are unrelated to the people pictured.
[Alex](https://images.unsplash.com/photo-1500648767791-00dcc994a43e) ·
[Sam](https://images.unsplash.com/photo-1534528741775-53994a69daeb) ·
[Priya](https://images.unsplash.com/photo-1531123897727-8f129e1688ce) ·
[Dad](https://images.unsplash.com/photo-1506794778202-cad84cf45f1d)

## Pick thumbnails

The server reads `thumbnails/manifest.json` and the WebP files beside it at startup.
The manifest maps title, category and credit aliases to shared artwork; multiple picks
of the same work reuse one file. Source page and image URLs are recorded for review.
The browser only receives thumbnail URLs for picks in its authorized roster. Missing
or failed images leave the original text layout intact.

Artwork is limited to 192 × 192 pixels, preserves aspect ratio and is lazy-loaded.
Keep the manifest and image files together; restart the server after changing them.

For Fly, either include the directory in the **production** Docker image (add
`!2026/thumbnails/` and `!2026/thumbnails/**` to the root `.dockerignore` and add
`COPY 2026/thumbnails ./thumbnails` in the final stage of the root Dockerfile), or
place the directory at `/data/thumbnails` on the edition's mounted volume.
The volume takes precedence over the bundled copy. The application code still
needs to be deployed normally. Do not put this directory in Vite's public assets.
