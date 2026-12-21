# Heavy Rotation 2026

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

For Fly, use an approved app, region and authenticated `flyctl`. Set `primary_region` to the volume's region in [fly.toml](../fly.toml). Use one Machine with one `heavy_rotation_data` volume mounted at `/data`. The single Machine can be unavailable during redeploys and recovery. [Fly Volume documentation](https://fly.io/volumes/)

Run these commands from the repository root after the app and any required resource changes are approved. Create the volume only if the target app needs one.

```sh
fly volumes create heavy_rotation_data --app APP_NAME --region REGION --size 1
fly deploy --config fly.toml --app APP_NAME --ha=false
fly status --app APP_NAME
curl -i https://APP_NAME.fly.dev/
curl -f https://APP_NAME.fly.dev/healthz
```

The build includes the public sky and its interface assets. The Docker context allowlist excludes the 2025 site, submissions, private photos and local data. Independent backups and a restore drill are part of publication.

## Sky controls and credits

Drag to explore the Orion Nebula. A flick continues briefly after release. Hold still before releasing to stop momentum. Choose Reset view or press Escape to return to the cover. Reduced motion disables the glide. Sound is synthesized locally and starts muted.

The sky layers a Three.js particle field over a cropped, color-graded photograph from the Nancy Grace Roman Space Telescope Wide Field Instrument. Depth and motion are artistic effects.

- [Orion Nebula](https://science.nasa.gov/missions/roman-space-telescope/nasas-roman-image-of-orion-nebula-showcases-widespread-star-birth/) by NASA, STScI, and Caltech/IPAC. Processing by Joseph DePasquale, Robert Hurt, Alyssa Pagan, Dario Fadda, and Maxime Rizzo.
