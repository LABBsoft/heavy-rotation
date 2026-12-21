# Heavy Rotation 2026

Develop and test locally. Push tested checkpoints to GitHub so you can switch machines. Reserve the next Fly.io deployment for final integration checks before publication.

## Local development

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

Drag to explore the Orion Nebula. A flick continues briefly after release. Hold still before releasing to stop momentum. Choose Reset view or press Escape to return to the cover. Reduced motion disables the glide. Sound is synthesized locally and starts muted.

The sky layers a Three.js particle field over a cropped, color-graded photograph from the Nancy Grace Roman Space Telescope Wide Field Instrument. Depth and motion are artistic effects.

- [Orion Nebula](https://science.nasa.gov/missions/roman-space-telescope/nasas-roman-image-of-orion-nebula-showcases-widespread-star-birth/) by NASA, STScI, and Caltech/IPAC. Processing by Joseph DePasquale, Robert Hurt, Alyssa Pagan, Dario Fadda, and Maxime Rizzo.

## Local constellation viewer

From `2026/`, build the site, import the bundled fictional yearbook, and start the loopback-only fixture server.

```sh
npm run build
node import.js --fixtures
node server.js --local-fixtures
```

Open [127.0.0.1:8080/2026/](http://127.0.0.1:8080/2026/) and choose a test viewer. Dad sees Alex and Sam in Other Stars. Alex sees Trail Club and Sam sees both clubs. Una has an empty sky. All text and album art in the fixture are synthetic.

The fixture commands default to `.heavy-rotation-data/fixtures/`. Point them at the same directory with `DATA_DIR` if you override it. The fixture picker requires the loopback address and an explicitly imported fixture edition. The production server rejects fixture mode.

Select a portrait to open the full-screen list at that friend. Scroll freely or use the left and right arrows. Play tour advances every 12 seconds until you navigate manually. Back or Escape returns to the constellation. The sky renders on demand and rests once the camera settles.

## Import an edition

Run `node import.js <manifest.json>` with a local manifest in the format shown in [the synthetic example](fixtures/edition.json). Keep manifests and their images in a private directory outside the source tree. `DATA_DIR` selects the database directory. The import replaces one edition in a single SQLite transaction.

- Set `year` and `published` for the edition. Use `published: false` while preparing a private edition.
- Give each person and group a stable lowercase ID. Use those IDs for group members, submission authors and grant endpoints. A person can be a viewer without contributing.
- List submissions, favourites and photos in the intended display order. Each submission needs at least one PNG, JPEG or WebP image. Use paths relative to the manifest directory. Photos are copied into SQLite.
- Reimport the full manifest to change the edition. Replacement issues new photo URLs and keeps invitations and sessions for retained viewer IDs. Removing a viewer deletes their invitation and sessions, even if a later import reuses their ID.

## Personal invitations

From `2026/`, issue a link for a person ID in the imported edition. Use the viewer site's origin and point `DATA_DIR` at the same local database used for the import. For a synthetic fixture walkthrough, start the fixture server as above and run:

```sh
node invite.js --fixtures issue dad http://127.0.0.1:8080
node invite.js --fixtures revoke dad
```

Omit `--fixtures` to manage a regular local edition. The issue command prints the complete link once. Copy it privately. The link's secret stays in the URL fragment until the browser clears it from the address bar and exchanges it in a POST body. The server stores digests of the invitation and session tokens. Production sessions use a Secure, HttpOnly cookie, and the local server supports loopback HTTP.

Each viewer ID has one active invitation. Tell recipients that anyone they forward it to will see the same submissions, including future changes to their access. Viewers can reuse the link on multiple devices. A session lasts up to 90 days on each device, and signing out ends that device's session. A revoked link and every session it created stop working immediately. To replace a link, revoke it and issue a new one. Invitations can be prepared before publication and can be used while the edition is published.

GitHub Pages is disabled. The deployment workflow is manual only.
