import Database from 'better-sqlite3'
import path from 'node:path'

export type AppDb = Database.Database

const DEFAULT_DB_PATH = path.join(process.cwd(), 'mindx.sqlite')

export function openDb(dbPath = process.env.MINDX_DB_PATH ?? DEFAULT_DB_PATH): AppDb {
  const db = new Database(dbPath)
  db.pragma('journal_mode = WAL')
  db.pragma('foreign_keys = ON')
  return db
}

export function migrate(db: AppDb) {
  db.exec(`
    create table if not exists users (
      id text primary key,
      email text not null unique,
      password_hash text not null,
      created_at text not null
    );

    create table if not exists maps (
      id text primary key,
      user_id text not null,
      title text not null,
      data_json text not null,
      created_at text not null,
      updated_at text not null,
      foreign key(user_id) references users(id) on delete cascade
    );

    create index if not exists idx_maps_user_updated on maps(user_id, updated_at desc);
  `)
}

