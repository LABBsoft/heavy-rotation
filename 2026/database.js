import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const defaultDataDir = fileURLToPath(new URL('../.heavy-rotation-data/', import.meta.url))
export const fixtureDataDir = join(defaultDataDir, 'fixtures')
export const databaseFilename = 'heavy-rotation.sqlite'

export function openDatabase(dataDir) {
  const db = new DatabaseSync(join(dataDir, databaseFilename), { timeout: 5000 })
  try {
    db.exec(`
      CREATE TABLE IF NOT EXISTS editions (
        year INTEGER PRIMARY KEY,
        published INTEGER NOT NULL CHECK (published IN (0, 1)),
        fixture INTEGER NOT NULL CHECK (fixture IN (0, 1))
      ) STRICT;
      CREATE TABLE IF NOT EXISTS people (
        year INTEGER REFERENCES editions ON DELETE CASCADE,
        id TEXT, name TEXT NOT NULL,
        PRIMARY KEY (year, id)
      ) STRICT, WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS groups (
        year INTEGER REFERENCES editions ON DELETE CASCADE,
        id TEXT, name TEXT NOT NULL, seed INTEGER NOT NULL, tint TEXT NOT NULL,
        PRIMARY KEY (year, id)
      ) STRICT, WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS memberships (
        year INTEGER, group_id TEXT, person_id TEXT,
        PRIMARY KEY (year, group_id, person_id),
        FOREIGN KEY (year, group_id) REFERENCES groups ON DELETE CASCADE,
        FOREIGN KEY (year, person_id) REFERENCES people ON DELETE CASCADE
      ) STRICT, WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS submissions (
        year INTEGER, person_id TEXT, position INTEGER NOT NULL, blurb TEXT NOT NULL,
        PRIMARY KEY (year, person_id),
        UNIQUE (year, position),
        FOREIGN KEY (year, person_id) REFERENCES people ON DELETE CASCADE
      ) STRICT, WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS grants (
        year INTEGER, viewer_id TEXT, person_id TEXT,
        PRIMARY KEY (year, viewer_id, person_id),
        FOREIGN KEY (year, viewer_id) REFERENCES people ON DELETE CASCADE,
        FOREIGN KEY (year, person_id) REFERENCES submissions ON DELETE CASCADE
      ) STRICT, WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS favourites (
        year INTEGER, person_id TEXT, position INTEGER, title TEXT NOT NULL, kind TEXT NOT NULL,
        PRIMARY KEY (year, person_id, position),
        FOREIGN KEY (year, person_id) REFERENCES submissions ON DELETE CASCADE
      ) STRICT, WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS videos (
        year INTEGER, person_id TEXT, id TEXT NOT NULL UNIQUE, revision TEXT NOT NULL UNIQUE,
        bytes INTEGER NOT NULL CHECK (bytes > 0), checksum TEXT NOT NULL,
        PRIMARY KEY (year, person_id),
        FOREIGN KEY (year, person_id) REFERENCES submissions ON DELETE CASCADE
      ) STRICT, WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS photos (
        id TEXT PRIMARY KEY, year INTEGER NOT NULL, person_id TEXT NOT NULL,
        position INTEGER NOT NULL, mime TEXT NOT NULL, bytes BLOB NOT NULL,
        UNIQUE (year, person_id, position),
        FOREIGN KEY (year, person_id) REFERENCES submissions ON DELETE CASCADE
      ) STRICT;
      CREATE TABLE IF NOT EXISTS portrait_frames (
        id TEXT PRIMARY KEY REFERENCES photos ON DELETE CASCADE,
        frame TEXT NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS photo_files (
        id TEXT PRIMARY KEY REFERENCES photos ON DELETE CASCADE,
        curator_key TEXT NOT NULL,
        revision TEXT NOT NULL,
        fingerprint TEXT NOT NULL,
        variants TEXT NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS photo_jobs (
        id TEXT PRIMARY KEY,
        year INTEGER NOT NULL,
        digest TEXT NOT NULL,
        prior TEXT NOT NULL,
        applied TEXT NOT NULL,
        rolled_back INTEGER NOT NULL DEFAULT 0
      ) STRICT;
      CREATE TABLE IF NOT EXISTS photo_target_versions (
        year INTEGER, person_id TEXT, version TEXT NOT NULL,
        PRIMARY KEY (year, person_id),
        FOREIGN KEY (year) REFERENCES editions ON DELETE CASCADE
      ) STRICT, WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS invitations (
        year INTEGER, viewer_id TEXT, digest TEXT NOT NULL UNIQUE,
        PRIMARY KEY (year, viewer_id),
        FOREIGN KEY (year, viewer_id) REFERENCES people ON DELETE CASCADE
      ) STRICT, WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS curator_preview (
        year INTEGER PRIMARY KEY REFERENCES editions ON DELETE CASCADE,
        digest TEXT NOT NULL,
        redeemed INTEGER NOT NULL CHECK (redeemed IN (0, 1)),
        expires_at INTEGER NOT NULL
      ) STRICT;
      CREATE TRIGGER IF NOT EXISTS clear_curator_preview
      AFTER UPDATE OF published, fixture ON editions
      WHEN NEW.published OR NEW.fixture BEGIN
        DELETE FROM curator_preview WHERE year = NEW.year;
      END;
      CREATE TABLE IF NOT EXISTS sessions (
        digest TEXT PRIMARY KEY, invitation_digest TEXT NOT NULL,
        expires_at INTEGER NOT NULL,
        FOREIGN KEY (invitation_digest) REFERENCES invitations (digest) ON DELETE CASCADE
      ) STRICT, WITHOUT ROWID;
      CREATE INDEX IF NOT EXISTS sessions_invitation ON sessions (invitation_digest);
      CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions (expires_at);
    `)
    db.exec('BEGIN IMMEDIATE')
    const columns = db.prepare('PRAGMA table_info(favourites)').all()
    for (const field of ['credit', 'note']) {
      if (!columns.some(column => column.name === field)) {
        db.exec("ALTER TABLE favourites ADD COLUMN " + field + " TEXT NOT NULL DEFAULT ''")
      }
    }
    db.exec('COMMIT')
    return db
  } catch (error) {
    db.close()
    throw error
  }
}
