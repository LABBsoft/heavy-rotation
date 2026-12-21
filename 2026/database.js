import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const defaultDataDir = fileURLToPath(new URL('../.heavy-rotation-data/', import.meta.url))
export const fixtureDataDir = join(defaultDataDir, 'fixtures')

export function openDatabase(dataDir) {
  const db = new DatabaseSync(join(dataDir, 'heavy-rotation.sqlite'), { timeout: 5000 })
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
      CREATE TABLE IF NOT EXISTS photos (
        id TEXT PRIMARY KEY, year INTEGER NOT NULL, person_id TEXT NOT NULL,
        position INTEGER NOT NULL, mime TEXT NOT NULL, bytes BLOB NOT NULL,
        UNIQUE (year, person_id, position),
        FOREIGN KEY (year, person_id) REFERENCES submissions ON DELETE CASCADE
      ) STRICT;
      CREATE TABLE IF NOT EXISTS invitations (
        year INTEGER, viewer_id TEXT, digest TEXT NOT NULL UNIQUE,
        PRIMARY KEY (year, viewer_id),
        FOREIGN KEY (year, viewer_id) REFERENCES people ON DELETE CASCADE
      ) STRICT, WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS sessions (
        digest TEXT PRIMARY KEY, invitation_digest TEXT NOT NULL,
        expires_at INTEGER NOT NULL,
        FOREIGN KEY (invitation_digest) REFERENCES invitations (digest) ON DELETE CASCADE
      ) STRICT, WITHOUT ROWID;
      CREATE INDEX IF NOT EXISTS sessions_invitation ON sessions (invitation_digest);
      CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions (expires_at);
      CREATE VIEW IF NOT EXISTS access_paths AS
        SELECT s.year, v.person_id AS viewer_id, s.person_id, m.group_id
        FROM submissions s
        JOIN memberships m USING (year, person_id)
        JOIN memberships v USING (year, group_id)
        JOIN editions e USING (year)
        WHERE e.published = 1
        UNION ALL
        SELECT g.year, g.viewer_id, g.person_id, NULL
        FROM grants g JOIN editions e USING (year)
        WHERE e.published = 1;
    `)
    return db
  } catch (error) {
    db.close()
    throw error
  }
}
