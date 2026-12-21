# Photo publication plan

The [viewer spec](2026-viewer.md) and [photo handoff](2026-photo-handoff.md) define the agreed experience and size thresholds. This is a proposed technical design. The commands below describe a future interface and cannot be run yet.

## Storage and access

Keep untouched sources in the curator's private archive. Store sanitized copies on the private Fly volume under `/data/photos/<year>/<opaque-id>/<revision>/`. Keep a stable public photo ID independent of revision, filename and display order. SQLite records the parent submission, role, order, revision, oriented dimensions, MIME types, sizes and checksums. Exclude private inputs and outputs from Git, Vite and the container context.

The current importer replaces an edition, regenerates photo IDs and stores image bytes in SQLite. Before migrating any published data, back it up, seed the inventory from existing IDs, prepare sanitized files and verify them before changing references. Keep existing authorized `GET /api/photos/:id` links working as a medium-size alias. Never use full replacement for incremental changes.

Proposed routes append `/small`, `/medium`, `/original` or `/download` to that ID. Resolve each through the same live parent-submission permission check, including publication status. Send private, no-store responses. Original and download resolve to the sanitized full copy. Download sets attachment disposition. Return `hasHiRes` based on actual medium and full dimensions. Local single-file mode uses the same authorization and returns false.

## Proposed curator workflow

Run a standalone preparation script from the 2026 directory. The publication job calls the same script. Use an external private workspace for manifests, staged files and job receipts. Example shell variables refer to paths in that workspace.

| Operation | Proposed command |
| --- | --- |
| Preview initial inventory | `node prepare-photos.js --manifest "$manifest" --stage "$stage" --dry-run` |
| Prepare first edition | `node prepare-photos.js --manifest "$manifest" --stage "$stage"` |
| Prepare a late contributor | `node prepare-photos.js --manifest "$manifest" --person "$id" --stage "$stage"` |
| Add photos only | `node prepare-photos.js --manifest "$manifest" --person "$id" --photos-only --stage "$stage"` |
| Transfer and commit a reviewed job | `node publish-photos.js apply --stage "$stage"` |
| Retry after interruption | Repeat the same apply command with the same staged job |
| Restore previous references | `node publish-photos.js rollback --job "$job"` |

1. Compare stable curator keys, source fingerprints and processing settings to the last published inventory. Report new, changed, unchanged and missing items. Require explicit deletions. Missing entries in partial manifests never remove anything.
2. Use Sharp to validate, orient and strip sensitive metadata including GPS. Preserve full pixel dimensions after orientation. Generate WebP derivatives only when the longest edge exceeds 480 or 1600 pixels respectively. Never enlarge or duplicate sizes. Record checksums, dimensions and bytes. Reuse unchanged outputs.
3. Use authenticated Fly SSH file transfer (SFTP) into a private per-job staging directory. Transfer only missing or changed files. Verify checksums and required variants on the Machine. Install immutable revision directories on the same volume before committing references.
4. Verify the inventory version still matches the reviewed job. In one SQLite transaction update affected rows and record the job ID and prior references. Only explicit audience changes may alter permissions. Photo-only changes preserve grants, memberships, invitations and unrelated ordering. No app deployment is required.
5. Verify allowed and denied viewers and old URLs. A retry skips committed jobs and verified files. Rollback restores affected references without undoing subsequent edits or revocations. Retain prior files until verified and clean up unreferenced revisions separately.

## Release checks

Rehearse with prepared synthetic images at 480, 481, 1600 and 1601 pixels including portraits. Check metadata, request sizes, navigation while loading, downloads and denial after sign-out, revocation or unpublishing. Interrupt a late addition, retry and repeat unchanged. Verify stable URLs and zero redundant transfers.

Budget for 500 to 1,000 photos. The existing 1 GB volume and tentative 10 GB estimate need comparison with measured sanitized files, derivatives, SQLite, staging and rollback needs. Before launch, back up a consistent SQLite snapshot and all referenced revisions independently. Restore both into an empty location and verify checksums, access and downloads. A SQLite-only rehearsal covers the current implementation only.
