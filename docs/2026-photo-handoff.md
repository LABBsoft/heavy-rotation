# 2026 photo serving and publication handoff

The **Plan server-side page hosting** session owns integration into the [viewer plan](2026-viewer.md) and the technical documentation. This handoff records agreed behaviour and proposes how to publish late submissions. The processing script and endpoints below are planned work.

## What viewers see

Each submission has one designated profile photo and zero or more additional photos in curator order. The profile photo appears in the constellation and beside the Top Ten. Keep it separate from the gallery. For existing ordered imports, use the first photo as the profile. Hide the gallery when there are no additional photos.

- Use small images for constellation portraits and the scrollable gallery. Load gallery thumbnails as they approach the viewport. Use medium images for the Top Ten and single-photo viewer.
- Opening a gallery photo pauses the tour. Show the current position, previous and next controls, download and close. Support arrow keys, swipe and Escape. Return to the same gallery position on close. Keep the gallery layout and precise viewer styling open.
- Use a text button labelled **HI-RES**. Show it only when the current photo has a higher-resolution version than the default viewer image. Hide it completely when the viewer already uses the full image. Apply the same rule wherever a profile photo can be opened.
- Fetch full resolution only on request when a medium version exists. Keep the current image visible during loading, preserve framing and scale, and indicate when HI-RES is active. This action does not zoom. Reset to the default version on navigation and ignore late responses for the previous photo.
- **Download always serves the full-resolution publication copy**, even from a thumbnail or when HI-RES is hidden. No prior quality switch is required.

## Size selection

Use the longest edge after correcting orientation. Preserve aspect ratio, never upscale and never generate duplicate sizes. Full means the submitted pixel dimensions, with sensitive metadata removed. The curator keeps the untouched source archive privately. No contributor size requirements are needed.

| Longest edge | Small request | Medium request | Full or download | HI-RES |
|---|---|---|---|---|
| Up to 480 px | Full | Full | Full | Hidden |
| 481–1600 px | 480 px WebP | Full | Full | Hidden |
| Over 1600 px | 480 px WebP | 1600 px WebP | Full | Shown |

For local development, skip derivative generation and resolve all sizes to the same file. Hide HI-RES in that case. Use prepared synthetic images to test the production behaviour before publication.

## Storage and serving

Store private files on the mounted Fly volume under `/data/photos/<year>/<opaque-id>/`. Keep SQLite metadata for submission ownership, role, display order, oriented dimensions, formats, byte sizes and available files. Keep photos out of the public build, repository and container image.

Proposed API paths are `GET /api/photos/:id/small`, `/medium`, `/original` and `/download` under the same photo ID. Resolve size fallbacks on the server. Include a per-photo `hasHiRes` flag based on the actual resolved medium and full dimensions. Send the download as an attachment. Check current access to the published parent submission on every request, including direct links and downloads. Preserve private, no-store responses.

Plan for roughly 500 photos with room for 1,000. The initial 10 GB volume estimate assumes one sanitized full copy per photo plus derivatives. Measure actual prepared bytes, SQLite, staging and rollback space before sizing the volume. Keep independent backups and test restoration of files and database together.

## Repeatable publication job

Make photo preparation a standalone, documented script callable by the publication job for both first publication and later additions. Sharp is the proposed processor. The current importer replaces the edition and assigns new photo IDs. A late submission needs an incremental path that preserves unrelated IDs, files, ordering and access records.

Recommended workflow for the hosting plan:

1. **Select changes.** Read the curator's private manifest for the edition or a selected contributor. Track stable photo identities separately from display order. Compare source fingerprints and processing settings with the published inventory. Report new, changed, unchanged and missing files before upload.
2. **Prepare locally.** Validate each changed image, correct orientation, remove sensitive metadata including GPS from every published version, and generate only the sizes in the table. Write a private staging directory and a manifest with dimensions, sizes and checksums. Reuse unchanged outputs.
3. **Transfer only the changes.** Upload new or changed files to a private staging area on the volume. Verify checksums and expected variants before making them visible. Use new file paths for replacements so interrupted transfers leave the live edition intact.
4. **Publish together.** Move verified files into place, then commit the affected submission, ordered photo references and intended permissions in a SQLite transaction. Do not infer deletions from a partial manifest. A photo-only update should require no frontend rebuild or app redeploy.
5. **Verify and recover.** Check the new photos with an allowed viewer and a denied viewer. Retain the prior references and files for rollback until verified. Clean up unreferenced files separately. Repeating the same job should produce no duplicate records or uploads.

The eventual runbook should give exact commands for first publication, adding a late contributor, adding photos to an existing submission, retrying a failed upload and rolling back. Choose the transfer mechanism in the hosting plan.

## Acceptance checks

- Test 480, 481, 1600 and 1601 px inputs, including portrait orientation. Verify actual served dimensions, HI-RES visibility and full downloads.
- Confirm browsing and adjacent-photo preloading never fetch a larger version than needed. Test rapid navigation during a full-resolution request.
- Confirm published files contain no GPS data and direct requests respect sign-out, revocation and unpublished editions across all variants.
- Add one late submission to a live test edition, interrupt and retry the transfer, then rerun unchanged. Verify existing URLs and permissions still work and only new files were uploaded.
