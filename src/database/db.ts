import SQLite from 'react-native-sqlite-storage';

SQLite.enablePromise(true);

let db: SQLite.SQLiteDatabase;

export const getDB = async (): Promise<SQLite.SQLiteDatabase> => {
  if (!db) {
    db = await SQLite.openDatabase({ name: 'minew.db', location: 'default' });
    await initTables(db);
  }
  return db;
};

const initTables = async (database: SQLite.SQLiteDatabase): Promise<void> => {
  await database.executeSql(`
    CREATE TABLE IF NOT EXISTS devices (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      mac           TEXT    UNIQUE NOT NULL,
      name          TEXT    NOT NULL,
      secret_key    TEXT    NOT NULL,
      category      TEXT    NOT NULL,
      min_temp      REAL    NOT NULL,
      max_temp      REAL    NOT NULL,
      registered_at TEXT    DEFAULT (datetime('now')),
      last_synced_at TEXT
    );
  `);
  try {
    await database.executeSql(`ALTER TABLE devices ADD COLUMN last_synced_at TEXT`);
  } catch (ignored) {
    // column already exists
  }
  await database.executeSql(`
    CREATE TABLE IF NOT EXISTS readings (
      id             INTEGER PRIMARY KEY AUTOINCREMENT,
      mac            TEXT    NOT NULL,
      temperature    REAL,
      humidity       REAL,
      battery        INTEGER,

      recorded_at    TEXT    DEFAULT (datetime('now')),
      FOREIGN KEY (mac) REFERENCES devices(mac)
    );
  `);
};
