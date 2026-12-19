import { DatabaseSync } from 'node:sqlite'
import { retireExamples } from './upgrade.mjs'

// One server process owns each database. Keep a read-through copy of each
// collection so that most socket events don't need to touch the disk.
export class Store {
  users = new Map()
  // Private account records stay out of user profiles and socket snapshots.
  accounts = new Map()
  sessions = new Map()
  // Separate from profiles, credentials and server invites. A password
  // change, recovery, or server deletion must not rewrite the host's link.
  accountInvites = new Map()
  relationships = new Map()
  servers = new Map()
  channels = new Map()
  messages = new Map()
  uploads = new Map()
  gifFavorites = new Map()

  constructor(filename, seed) {
    this.db = new DatabaseSync(filename)
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA secure_delete = ON;
      CREATE TABLE IF NOT EXISTS records (
        collection TEXT NOT NULL, id TEXT NOT NULL, body TEXT NOT NULL,
        PRIMARY KEY(collection, id)
      );
      CREATE UNIQUE INDEX IF NOT EXISTS unique_account_name
        ON records (json_extract(body, '$.username')) WHERE collection='accounts';
    `)
    this.lookup = this.db.prepare(`
      SELECT id FROM records WHERE collection='accounts' AND json_extract(body, '$.username') = ?
    `)
    this.write = this.db.prepare(`
      INSERT INTO records(collection, id, body) VALUES (?, ?, ?)
      ON CONFLICT(collection, id) DO UPDATE SET body = excluded.body
    `)
    this.remove = this.db.prepare('DELETE FROM records WHERE collection = ? AND id = ?')
    for (const { collection, id, body } of this.db.prepare('SELECT * FROM records ORDER BY rowid').iterate()) {
      this[collection].set(id, JSON.parse(body))
    }
    if (!this.accounts.size && this.sessions.size) {
      this.db.close()
      throw new Error('Use a fresh v2 database for accounts. Keep the original guest database separate.')
    }
    retireExamples(this)
    for (const user of this.users.values()) {
      if (user.avatar === '/art/2.webp') this.save(['users', { ...user, avatar: '/art/3.webp' }])
    }
    if (this.users.size === 0) {
      const initial = seed('me')
      this.save(...['users', 'servers', 'channels', 'messages'].flatMap(collection =>
        initial[collection].map(record => [collection, record])))
    }
  }

  accountByName(username) {
    return this.accounts.get(this.lookup.get(username)?.id)
  }

  // Changes that belong together, like a new server and its default channels,
  // are committed together. The in-memory maps change only after success.
  transaction(write) {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      write()
      this.db.exec('COMMIT')
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  // Issuing a replacement session and revoking old ones must commit together,
  // including when a password reset changes the login credentials.
  apply(changes, removals) {
    this.transaction(() => {
      for (const [collection, id] of removals) this.remove.run(collection, id)
      for (const [collection, record] of changes) {
        this.write.run(collection, record.id, JSON.stringify(record))
      }
    })
    for (const [collection, id] of removals) this[collection].delete(id)
    for (const [collection, record] of changes) this[collection].set(record.id, record)
  }

  save(...changes) {
    this.apply(changes, [])
  }

  deleteMany(entries) {
    this.apply([], entries)
  }

  delete(collection, id) {
    this.deleteMany([[collection, id]])
  }

  close() {
    this.db.close()
  }
}
