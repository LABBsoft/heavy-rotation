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

## Constellation demo

Enter `orbit` for all groups, `duo` for Soccer and Toronto, or `soccer`, `toronto`, or `volleyball` for one group. These codes only filter the interface. The sample data and photos are public to anyone with the build. Use server-side authorization for both before adding private submissions.

Edit `people` in `sample.js` to change membership. Append a friend to keep existing stars in place. The group seed determines the shape. Empty groups are hidden. The names and photos draw on the 2025 edition. The blurbs, rankings and group assignments are fictional.

Select a portrait to open the full-screen list at that friend. Scroll freely or use the left and right arrows. Play tour advances every 12 seconds until you navigate manually. Back or Escape returns to the constellation. The sky renders on demand and rests once the camera settles.

GitHub Pages is disabled. The deployment workflow is manual only.
