# Heavy Rotation 2026 viewer

Integration status · [Glossary](../GLOSSARY.md)

## Problem statement

Friends send the curator personal photos, favourites and stories. They know different parts of the audience. Giving Dad access to two mutual friends should never require sharing the whole soccer team's year.

The original demo checked invitation codes in the browser. Anyone with that build could retrieve the sample roster and photos. Real submissions must stay out of the public build.

## Solution

The curator collects submissions privately, prepares an edition and sends each viewer a personal magic link. Opening it takes the viewer into the existing night sky. They can open a friend’s rankings or browse shared photos. Every path through the experience respects the same audience choices.

The link is reusable and can be forwarded. Anyone holding it sees what the original recipient sees, including later additions to their access. Tell recipients this when sharing links. The curator can replace a shared link if needed.

## User stories

1. As curator, I can import submissions and photos myself so friends can keep sending material however they prefer.
2. As curator, I can assign a group once so its members can see one another's submissions.
3. As curator, I can share a single submission with a relative who has no submission of their own.
4. As curator, I can review the people each viewer will see before I send invitations, so I can catch mistakes.
5. As curator, I can withdraw a grant or revoke an invitation without reissuing everyone else's links.
6. As a viewer, I can open my invitation on my phone and laptop without registering or requesting a code.
7. As a viewer, I can return on the same device, sign out on a shared device and request a replacement from the curator if my link stops working.
8. As a viewer, I can read the entire ranked list and browse every photo in a shared submission.
9. As a contributor, I expect my group memberships and photos to remain hidden from people who lack the relevant access.

## Implementation decisions

### Who can see a submission

For a published edition, combine the submissions from the viewer's groups with their individual grants. A submission qualifies through either route. Removing one route leaves any other route intact. An invitation alone grants no submissions. Unpublished editions remain private.

| Example | Result |
| --- | --- |
| Dad has grants for Alex and Sam | He sees both submissions, including their photos. He gains no group membership. |
| Sam also knows Priya | Dad gains no access to Priya through Sam. |
| Dad contributes later | Alex and Sam gain no reciprocal access through Dad's grants. |
| Alex is also in Dad's group | Removing the individual grant leaves Alex visible through the group. |
| Alex contributes next year | This year's grant carries no access into next year. |

### Galaxy and reader

After authentication, **See your friends** opens one connected figure for the entire authorized roster. The server deduplicates contributors by ID across memberships and grants. Small rosters use simple sky figures, seven people trace Orion, and larger rosters extend the figure with a scrolling trail. There is no group switcher or tour.

Select a portrait to read rankings, credits, notes and the contributor’s blurb. Swipe between profiles on touch devices or use arrow keys. Return to the constellation and then to the galaxy. **Go to the gallery** opens an attributed collection of the same roster’s gallery photos, with a direct return to the galaxy.

### Photo viewer

Each submission has a profile portrait for the constellation and Top Ten. For existing imports use the first photo. The remaining photos form a separate, curator-ordered gallery. The [Obsidian importer](2026-curator.md) places the designated portrait first and sorts all remaining photos by filename. Hide empty galleries. Load small portraits and lazy gallery thumbnails, then use medium images beside rankings and in the photo viewer.

Portraits open individually. Gallery photos open with contributor, position, previous, next, download and close controls. Drag with a mouse or swipe to change photos. Desktop arrows overlay the image. Arrow keys navigate and Escape closes. Closing restores focus and scroll position.

Show the **HI-RES** text button only if the full publication copy has more pixels than the resolved viewer image, including for openable portraits. Fetch that copy on request, retain framing and scale during loading, and show the active state without zooming. Reset on navigation and discard stale responses. **Download** always serves the full sanitized copy, even from a thumbnail. Local development can use a single file for all sizes and hide HI-RES.

Follow the [approved size rules and acceptance checks](2026-photo-handoff.md) and [incremental publishing workflow](2026-photo-publication.md). The backend provides photo variants and metadata.

### Serving and storage

Run one Node.js service with Fastify on Fly.io. Serve the Vite build and API from the same origin. Keep the public sky, fonts and interface assets in the build. Keep SQLite and private photos on a mounted Fly Volume, with independent backups and a tested restore procedure. Accept downtime during recovery for this small audience.

Keep people, editions, groups, memberships, submissions, favourites, photos, invitations and sessions. Add individual grants keyed by viewer and submission. Scope invitations to an edition and sessions to an invitation. Preserve ranking and photo order. Render imported writing as plain text. The reader ranks the first ten picks and includes any extras after the blurb.

Each ranked favourite has a work title, a type and a credit where applicable. Use the artist for an album or song, the director for a film, and the author for a book. A favourite can also have its own optional plain-text note. The optional submission blurb is about the contributor's year. The manifest, SQLite storage, viewer API and reader carry credits and notes. Older manifests and entries may omit both fields.

### Request flow

1. Exchange an opaque invitation token for a secure, HTTP-only session cookie and redirect to the clean edition URL. Store only token digests. Keep invitation URLs out of logs and referrers.
2. Restore the session through `GET /api/me`. Use `POST /api/auth/logout` to end the current session. Revoking an invitation ends access for every session created from it.
3. Fetch the combined authorized roster from `GET /api/2026/people`. Derive both destinations from this response.
4. Check permission on the parent submission for every `GET /api/photos/:id`. Prevent caching of private responses. Recheck current permissions on each request. Revocation cannot recall content already viewed or saved.
5. Show a friendly empty state for a viewer with no submissions to browse. Invalid links offer a way back to the curator without revealing the roster.

## Testing decisions

The primary test boundary is the running HTTP service with fictional submissions and photos. Exercise real invitation and cookie flows. Check returned names, counts and image bytes, including direct requests for hidden resources. Cover every example above, unpublished editions, sign-out, repeated link use and revocation across devices.

Before launch, inspect the public build for private fixtures and run a browser walkthrough on phone and desktop. Check that keyboard navigation, photo viewing and downloads stay within the authorized roster. Restore a backup into a clean environment.

## Out of scope

Contributor accounts, uploads, editing, automated email delivery, a multi-curator platform and migration of the 2025 site. The curator can use local import and preview commands.

## Implementation plan

Develop and test the remaining phases locally with fictional data and a local SQLite database. Push tested checkpoints to GitHub for cross-machine work. Keep Fly.io deployments manual and defer the next one until the viewer is ready for final integration checks. Verify permissions, photo access, persistence and backup restoration before distributing invitations.

1. **Foundation — complete.** The [public sky](https://heavy-rotation.fly.dev/2026/) runs the phase one build at `d66de5b`. The server was merged into `codex/viewer` at `6e61afb`.
2. **Yearbook — verified locally at `695baf1`.** SQLite imports store photos alongside submissions. Group access includes a member's own submission. The original group API retains Other Stars for grant-only access. The build and four tests passed, including failed-import rollback and rejection of test viewers in production. Desktop and mobile browser checks used synthetic fixtures.
3. **Invitations — verified locally at `af97007`.** Each viewer has one reusable link. The browser removes the URL fragment before sending the token in a POST. Each device gets a 90-day session. Sign-out ends one session and revocation ends all sessions for that link. Reimports preserve retained viewer IDs and invalidate removed viewers permanently. Never reassign an existing ID to another person. The build and five tests passed. Chrome checks at 390 and 1280 pixels verified sign-in, URL cleanup, Other Stars, reload and sign-out. A revoked link was rejected.
4. **Publication — local rehearsal verified at `db3217d`.** The [curator commands](../2026/README.md) preview unpublished audiences, publish or unpublish the edition and create verified SQLite backups and restores. All six tests passed with synthetic data, including restored photo bytes, invitations, session access, denials and damaged-backup rejection. A separate restore retained Dad's two-person audience and unpublished status. Chrome sign-in and sign-out passed again at phone and desktop widths.

5. **Photo processing — verified locally at `b6ffbdb`.** The [photo commands](../2026/README.md) prepare sanitized, oriented full copies and WebP derivatives, stage changes, preserve URLs and verify files during transfer, rollback and recovery. Production refuses legacy embedded images until migrated. All eight tests passed. Four synthetic JPEGs with GPS data and orientation tags at 480, 481, 1600 and 1601 pixels produced eight correctly sized files without EXIF. A repeat transferred zero files. Restoring SQLite and the private files together reproduced all eight.
6. **Viewer integrated locally.** Synthetic tests cover the roster, layout, gallery and photo controls. Human desktop and phone review remains pending.
   - Track portrait positioning separately for constellation crops and ranking portraits.
   - Before human testing, optimize the initial JavaScript bundle and remeasure the production build. Vite reports a chunk over 500 kB.
   - Then review tiny and large rosters, profile swipes, credits, notes, drag and snap, focus restoration, HI-RES and downloads on desktop and phone.
7. **Launch — pending.** Verify the production container, storage sizing, Fly transfer and final audience before distribution.

### Before live publication

Complete human review and test the final container and Fly integration. Rehearse the documented SFTP process on synthetic data before transferring private files. Import the private edition, review each audience and check the final backup. Only then publish and distribute invitations.

### Phase one deployment

Fastify serves the Vite build on one Fly Machine in Ashburn (`iad`). Fly declined new Toronto volumes during regional consolidation, so the curator approved Ashburn. An encrypted 1 GB volume at `/data` holds SQLite. The root redirects to `/2026/` and [the health check](https://heavy-rotation.fly.dev/healthz) checks SQLite.

Verification covered the local and container builds, live HTTPS routes, immutable caching of the original Orion image at its content-hashed URL, and SQLite persistence across local and Fly Machine restarts. The restart marker was removed. The build and container context exclude the 2025 site, private photos, submissions and local databases. Backup restoration still needs testing before publication.
