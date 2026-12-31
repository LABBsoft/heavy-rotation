# Private 2026 submissions

## Edit groups and connections on your Mac

Use Node 24.11+ and a signed-in `fly` CLI with volume listing and SSH access to
`heavy-rotation`. From the repository root run

```sh
cd 2026
npm ci
fly auth whoami
npm run connections
```

Open the full private Terminal link on the same Mac in Safari. Keep one tab open.
The editor binds to 127.0.0.1 and reads the existing 2026 edition, even when
unpublished. It sends a temporary Node script over SSH standard input to the
Machine attached to the single `heavy_rotation_data` volume. It requires Node 24
and the existing SQLite schema at `/data/heavy-rotation.sqlite` on Fly.
No deployment, local database copy or new public endpoint is needed.
Only roster names, IDs, submission positions, group membership, direct grants
and edition status are used. Drafts stay in memory. Keep the link private.

1. In **Groups**, type a name and click **Create group** or **Rename**. Check members.
   Members see all submissions in each shared group, including their own.
2. In **Connections**, choose two people and check each direction independently.
   Check both for mutual access. Someone without a submission can only receive viewing access.
3. In **Preview**, choose a viewer to see the draft roster in submission order,
   assuming publication. Each contributor appears once with every access path.
   Removing a direct grant can leave access through a group, and vice versa.
4. **Review changes** checks Fly again and lists individual edits and visibility gains
   and losses. **Apply to Fly** commits those edits together. Changes to a published
   edition take effect on subsequent requests. Publication and sessions are unchanged.

If the roster, permissions, publication or target Machine changes, reload and
review a fresh draft. After a connection failure during Apply, reload to verify
what committed before retrying. Reload discards local changes. For a browser
refresh, reopen the original Terminal link. Close the tab and press Control-C
in Terminal to stop. The separate full-edition curator preview below shows
all submissions regardless of membership.

## Preview the unpublished edition on your Mac

From the repository root with Node 24 and the Fly CLI signed in to an account
with SSH access to `heavy-rotation`, run the following. No local data or npm install is needed.

```sh
node 2026/open-preview.js
```

Allow Terminal to control Safari if prompted. The launcher opens the live viewer
with every submitted profile, including original photos and downloads. Use a private
Mac and keep the tab and downloads private. Never forward the opening URL or run
the SSH issue command manually. Only trusted curators should have Fly SSH access.

Fly SSH returns a single-use secret to the launcher. Safari receives it in a fragment
that the viewer removes and exchanges by same-origin POST within two minutes.
Only digests persist on the volume. The HttpOnly session lasts four hours and
replaces this browser's viewer cookie. A new launch invalidates the previous
launch or session. Publishing or switching to fixtures disables preview.
No contributor identity, invitations, permissions or publication changes are required.

Choose **Exit preview** or revoke the pending link and session from the repository root.

```sh
node 2026/open-preview.js revoke
```

Revocation blocks subsequent requests. Close open tabs and remove any saved
downloads separately. If Safari fails to open or the link times out, launch again.

Run the commands below in PowerShell from the repository's `2026` package. Use Node 24.11+ and `npm ci` including dev dependencies. Keep the vault, manifests, stages, database, backups and console output outside Git, Vite and any public share. Use a private directory with restricted permissions. All example names are fictional.

## Position circular portraits on macOS

From the repository root, use Node 24.11+ with development dependencies. If you already use `npm run upload` on this Mac, the editor reads its remembered folder.

```sh
cd 2026
npm ci
npm run portraits
```

To choose a different folder, substitute your private path below. Use the folder containing the contributor notes and `photos/` or its parent containing `2026/`. This override does not change the remembered upload folder.

```sh
npm run portraits -- --folder "$HOME/Documents/Private Vault/2026"
```

Open the complete private link printed in Terminal on the same Mac. Keep the link private and use one editor at a time. Choose a contributor with the menu or arrows. The editor previews the still selected under **Profile photo**, using the uploader's orientation and HEIC handling. Zoom from 1× to 4×, then drag or focus the circle and use the arrow keys. Movement stops where an edge would enter the circle. Click **Save position** for each contributor. To restore the default, click **Reset** then **Save position**. Stop the editor with Control-C.

Press **←** or **→** to switch contributors. The circle, slider and selection menu keep their own arrow controls when focused. Click the heading to return to contributor navigation. If you have unsaved edits, cancel the discard prompt to keep them.

**Changing a portrait while editing** — Save the new filename or embed under **Profile photo** in Obsidian, or replace the image in place. Wait for the changes to reach this Mac. Click **Refresh portrait from Obsidian**. Saving against a changed photo is blocked. Switching away and back also refreshes the preview. Reload the page for new contributors. No edition rebuild or editor restart is needed.

The editor listens on 127.0.0.1 and works offline. It writes only `portrait-positions.json` beside the notes. Keep this file private and back it up with the vault. Each saved position uses the contributor ID, filename-derived key and a hash of the image bytes. The x and y values range from 0 to 1 across the available movement, with 0.5 centered. A reset stores an explicit null. Unchanged files keep their positions. Replacement images start centered. Older positions lack a hash, so check any marked **Older position** and save it again, especially if you replaced the photo before opening the editor. Use **Reset** then **Save position** to discard the old framing. The constellation and reader locator use these positions. The gallery, rectangular profile cards, downloads and full-size views are unchanged.

Run a fresh `npm run upload` after switching portraits. An existing gallery photo moves to the front without a photo transfer. The previous portrait becomes a gallery photo if left in the folder. Keep previously uploaded files in place unless following the separate removal workflow. Replacing the same filename uploads the new image revision. A resumed stage still contains the old selection. This editor refresh fix needs no additional deployment if the server already supports portrait positions.

**Before the first sync**, finish any pending uploads and update the server image from this revision using the approved deployment process. Startup creates the SQLite table automatically. The viewer, API and remote upload helper all need the update. Editing locally requires no deployment. Run a fresh upload from `2026/` after the update, using the same folder as the editor.

```sh
npm run upload
# Or, if you supplied the path above
npm run upload -- --folder "$HOME/Documents/Private Vault/2026"
```

Review all affected contributors before confirming. The normal upload includes any other pending changes in the folder. With unchanged source files and encoder settings, a position-only change sends just the job metadata. The local dry run still validates every photo. Reload the viewer after syncing.

## Optional video on Mac

In the external `2026/user-id-1.md`, keep `## Blurb` (empty is fine) and add

```md
## Video
![[photos/user-id-1/highlights.mp4]]
```

Place the file at `2026/photos/user-id-1/highlights.mp4` in the same private vault. Match the contributor ID, spelling and case. Only one explicit embed is accepted. A missing linked file stops preparation. A separate still portrait is required. Keep the blurb text in the note if you want it back later. It stays in the authorized roster while the native player occupies its place. Clearing the embed or removing the section removes the video on the next upload. Replacing the file changes the playback URL. Older JSON manifests without a `video` field and photo-only edits preserve the existing clip. A converted note without a clip sets `video: null`.

Install FFmpeg once on the uploading Mac for linked videos. Local validation uses ffprobe to decode and check one H.264 AVC 8-bit yuv420p track and optionally mono or stereo AAC-LC. Silent videos work. The file is uploaded unchanged, including any embedded metadata. For incompatible files or to strip metadata, keep the original elsewhere and create a new copy. Adjust these paths to your private folders.

```sh
brew install ffmpeg
vault="$HOME/Documents/Obsidian/2026"
ffmpeg -n -i "$HOME/Downloads/original.mov" -map 0:v:0 -map '0:a:0?' \
  -map_metadata -1 -map_chapters -1 -vf 'scale=trunc(iw/2)*2:trunc(ih/2)*2' \
  -c:v libx264 -crf 22 -pix_fmt yuv420p -c:a aac -ac 2 -b:a 128k \
  -movflags +faststart "$vault/photos/user-id-1/highlights.mp4"
```

From the repository root, use Node 24.11+ and a signed-in Fly CLI. Verify your private backup before deploying. The server creates the videos table on startup. The existing Docker allowlist includes the updated server and viewer modules. FFmpeg stays on the Mac.

```sh
vault="$HOME/Documents/Obsidian/2026"  # set this to your private folder
git switch codex/viewer
git pull --ff-only origin codex/viewer
npm --prefix 2026 ci
npm --prefix 2026 test
npm --prefix 2026 run upload -- --dry-run --folder "$vault"
fly auth whoami
fly deploy --config fly.toml --app heavy-rotation --remote-only --ha=false
npm --prefix 2026 run upload -- --folder "$vault"
```

Review all changes before confirming. For an unpublished edition use `node 2026/open-preview.js` from the root. Check play, seeking and switching profiles. The authenticated `/api/videos/<revision>` endpoint checks the same audience as photos on each request. Revocation blocks future requests but cannot recall buffered or saved bytes. Private revisions share the photo volume, job rollback and verified backup/restore commands. Allow space for the inbox, installed files and previous versions. Subsequent edits need only a fresh upload.

## Rename one person on macOS

Change only `display_name` in the private note and wait for it to sync to this Mac. Keep the filename, `person_id` and numeric `year: 2026` unchanged. From the repository root with the usual upload dependencies installed and Fly signed in, replace `user-id-1` with the exact ID from `user-id-1.md`.

```sh
cd 2026
npm run rename -- user-id-1
```

The command uses the folder remembered by upload. To choose the notes folder or its parent for this run only, use `npm run rename -- user-id-1 --folder "$HOME/Documents/Private Vault/2026"`.

Check the ID and old → new name in Terminal. Type `yes` to apply immediately or press Return to cancel. An unchanged name needs no confirmation. If the name changes during review or the connection drops, run the same command again to check the current value.

Only the selected note’s YAML front matter (up to 64 KiB) is read. The command uses authenticated Fly SSH to change one existing 2026 roster name. It leaves connections, invitations, sessions, writing, media and the audience-specific `lalo` override alone. Reload the viewer. No deploy or upload is needed for the rename.

If an upload stopped on a name mismatch, check the ID and folder first. For an intentional change, rename as above, then run a fresh `npm run upload` when ready to review all other edits. An old `--resume` stage still expects the previous name.

## Routine uploads

After installing dependencies, sign in with `fly auth login` if needed. The deployed Machine must already include the Fly helper and publisher described below. From the repository's `2026` directory run:

```powershell
npm run upload
```

Enter the private parent or submissions folder at the first prompt. Repeat the same command after edits. It remembers the resolved directory, reads the latest notes and photos, builds the manifest in memory, finds the Machine attached to `heavy_rotation_data` on `heavy-rotation`, and prepares only changes. Existing JSON exports are ignored. It checks free space on `/data` against twice the stage size plus 64 MiB of headroom. This is an estimate. It never resizes storage.

Review the listed contributors, stage and publication status before typing `y`. Enter cancels. Fly inventory and capacity checks are read-only. No submissions are sent before confirmation. Unchanged runs skip upload. This command never deploys, issues invitations, changes access or publishes. A new edition starts unpublished without an audience. On an already published edition, changes become visible to authorized viewers on commit.

- To switch folders, use `npm run upload -- --folder "D:\Private\Vault"`.
- To validate locally without Fly or saving settings, use `npm run upload -- --dry-run`.
- To retry an interrupted upload, use the printed `npm run upload -- --resume STAGE_ID` command. This reuses the previously reviewed files. Run a normal upload for newer edits or if the target changed.
- The path setting and local stages are kept under `~/.heavy-rotation/2026/`. Keep this location private. Retain stages through verification and remove obsolete stages when no longer needed. The remote inbox also uses storage. The command never deletes prior revisions.

The remaining sections cover the submission format and manual workflow for separate manifests or local rehearsals.

## Arrange the vault

Copy the [submission template](Obsidian%20Submission%20Template.md) once per contributor.

```text
D:\Private\Vault\2026\
  person-01.md
  photos\person-01\
    portrait.heic
    01-lake.jpg
    02-city.jpg
```

- The importer skips `~~Obsidian_Submission_Template.md`. It also recognizes spaces in place of underscores, optional whitespace after `~~` and differences in capitalization. It validates every other top-level Markdown file as a submission. Invalid notes stop the import and identify the file to fix. Use the exact existing ID and display name. IDs are 1–64 lowercase ASCII letters, digits and hyphens, starting with a letter or digit. Use numeric YAML year 2026 and quote string values, especially numeric IDs. Each required heading appears once. Obsidian `%%` comments are stripped.
- Use the five template columns. Submit one to ten picks numbered from 1 without gaps. Delete unused rows or leave them blank with just the rank. Rows are sorted numerically. Title and type are required, credit and note optional. Keep each pick on one line. Write `\|` for a literal pipe. The blurb may be empty. Internal blank lines are preserved. Text is displayed literally.
- Under Profile photo, put one filename on its own line, e.g. `portrait.heic` or `![[portrait.heic]]`. The importer looks only in `photos/<person_id>/`, so contributors can reuse filenames. Full embeds such as `![[2026/photos/person-01/portrait.heic]]` still work with or without the year prefix. Match spelling and case exactly. No aliases, resize suffixes, traversal, subfolders, symlinks or case/Unicode-equivalent filenames.
- Review the whole photo folder. **Every other image becomes gallery content**, even if never embedded. Legacy Gallery sections are ignored. Names sort by JavaScript UTF-16 code unit order, case-sensitive. Use zero-padded prefixes before the first import. Keep filenames stable. Keys derive from the exact filename, so changing the portrait or replacing file contents retains IDs. A rename or omission of a previously published file fails the full order check. Restore it or explicitly reconcile keys, order and removals using the [photo manifest instructions](../2026/README.md). For legacy SQLite photos supply the matching `legacyId` on each photo before the first migration. Never guess mappings.
- Use still JPEG, PNG, WebP, HEIC or HEIF files up to 80 MP. Keep sidecars elsewhere. MP4 and MOV videos can stay alongside photos. Dry runs and conversion report how many are skipped per contributor. Only the MP4 linked under Video is included. Choose a still image for the portrait. Thumbs.db and .DS_Store are also skipped. HEIC uses the installed heic-decode/libheif WebAssembly decoder locally and produces a full-size JPEG plus applicable WebP variants. No system HEIC codec required. Check orientation and colour on representative phone files. For unsupported codecs, sequences or multi-image files, export one oriented JPEG privately before importing. Retain the original archive. JPEG, PNG and WebP images saved with a HEIC suffix are decoded by content. Decode errors show the local source path and byte count. Keep those diagnostics private. The `p-…` values in inventory reports are stable photo keys, not filenames.

## Validate and rehearse locally

```powershell
npm ci
$folder = 'D:\Private\Vault'
node obsidian.js --folder $folder --dry-run
node obsidian.js --folder $folder --output edition-001.json
$manifest = Join-Path $folder '2026\edition-001.json'
```

Pass the external parent directory as `--folder`. The CLI uses its immediate `2026` child and ignores unrelated vault notes. You can also point directly to `2026` or to a separately named directory containing the contributor Markdown files and `photos` directly. In either direct layout, use `$manifest = Join-Path $folder 'edition-001.json'`. The output command prints the full manifest path. No recursive search or copying into the repository is needed.

Dry run prints the current photo path and count before each check. It reads and decodes every still image on each run, so large batches may take time. It validates against an empty inventory without writing a manifest, stage or database. Output creates a new file beside the contributor notes and never overwrites one. Inspect it privately. Conversion alone checks structure and paths. Preparation checks image contents. Stop on any failed command.

```powershell
$env:DATA_DIR = 'D:\Private\rehearsal'
New-Item -ItemType Directory -Path $env:DATA_DIR
$stage = 'D:\Private\local-001'
node prepare-photos.js --manifest $manifest --dry-run
node prepare-photos.js --manifest $manifest --stage $stage
node publish-photos.js apply --stage $stage
node curator.js preview
```

Use a separate synthetic rehearsal directory. The preparer's inventory comparison opens and initializes SQLite even for its dry run. A fresh edition starts unpublished with no audience. The incremental manifest adds contributors and sets `updateSubmission: true` to replace the supplied contributors' complete blurb and ranking. Blank fields clear previous text. An existing name mismatch stops preparation. Older photo manifests omit this opt-in and keep existing writing. The optional favourite strings are `credit` and `note` in both manifest formats. The roster API returns `[title, type]` for old entries or `[title, type, credit, note]` with an empty string for an absent field.

Omitted people stay intact. No memberships, groups, grants, invitations or sessions are created or replaced by conversion. Existing memberships can make a new submission visible immediately in a published edition. Plan and review audiences separately. The full replacement command `import.js` is unsuitable for partial input. Once the first incremental job commits, it blocks full replacement. Establish the intended roster and groups separately before that job.

## Prepare against Fly and explicitly activate

First rehearse on a synthetic Machine. This requires the updated server image with the publisher, migration and Fly helper running on one Machine with the intended private volume mounted at `/data`. Use authenticated Fly CLI with `ssh console --machine` and `ssh sftp put --machine --mode`. Verify app, Machine, mount, audience, current publication status, space and independent restorable backups before activation. The commands do not deploy the app or change the publication flag.

```powershell
$app = 'heavy-rotation'
fly status --app $app
$machine = 'REPLACE_WITH_VOLUME_MACHINE_ID'
$stage = 'D:\Private\fly-001'
node fly-photos.js prepare --app $app --machine $machine --manifest $manifest --stage $stage
fly ssh console --app $app --machine $machine -C 'node /app/2026/curator.js preview'
```

Prepare reads private inventory and publication status over SSH and builds a fresh local stage. It sends no submissions. Review the affected IDs, additions, writing, photo order and prepared files in that stage. Preview shows the current audience. Changes on a published service take effect at commit. If an offline review is needed, unpublish separately before preparing.

```powershell
node fly-photos.js apply --app $app --machine $machine --stage $stage
fly ssh console --app $app --machine $machine -C 'node /app/2026/curator.js preview'
```

Apply uploads the receipt and only missing prepared files over SFTP to `/data/photo-inbox/<job-id>/<checksum>/`. It rejects grant changes, single-file mode and unprepared images in affected submissions. The publisher verifies checksums, installs revisions and atomically activates references and writing after checking for stale submissions and publication changes. Retry the same apply after interruption. Use one transfer at a time. If stale, prepare a new stage. Transfers use one SFTP call per missing file and can be slow. Allow space for the inbox, pending copies, live revisions and rollback history. Retain prior revisions. Inbox cleanup and storage sizing are separate operations.

Verify allowed and denied viewers and downloads on desktop and phone. To undo the reviewed job on the same Machine, use its UUID from the report.

```powershell
$job = 'REPLACE_WITH_JOB_UUID'
fly ssh console --app $app --machine $machine -C "node /app/2026/publish-photos.js rollback --job $job"
```

Rollback refuses later changes to affected submissions and preserves subsequent access decisions. The automated test substitutes a temporary filesystem for SSH/SFTP and runs the real remote helper and SQLite publisher. Live Fly, backup capacity and browser checks remain release tasks.
