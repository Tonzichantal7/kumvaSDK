import { getDB } from './db';

export type Device = {
  id?:            number;
  mac:            string;
  name:           string;
  secret_key:     string;
  category:       string;
  min_temp:       number;
  max_temp:       number;
  registered_at?: string;
  last_synced_at?: string;
};

export type Reading = {
  id?:            number;
  mac:            string;
  temperature:    number;
  humidity:       number;
  battery:        number;
  recorded_at?:   string;
};

export const registerDevice = async (device: Device): Promise<void> => {
  const db = await getDB();
  await db.executeSql(
    `INSERT INTO devices (mac, name, secret_key, category, min_temp, max_temp)
    VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(mac) DO UPDATE SET
       name=excluded.name, secret_key=excluded.secret_key,
       category=excluded.category, min_temp=excluded.min_temp, max_temp=excluded.max_temp`,
    [device.mac, device.name, device.secret_key,
     device.category, device.min_temp, device.max_temp]
  );
};

export const getAllDevices = async (): Promise<Device[]> => {
  const db = await getDB();
  const [result] = await db.executeSql(
    `SELECT * FROM devices ORDER BY registered_at DESC`
  );
  return Array.from(
    { length: result.rows.length },
    (_, i) => result.rows.item(i)
  );
};

export const getDeviceByMac = async (mac: string): Promise<Device | null> => {
  const db = await getDB();
  const [result] = await db.executeSql(
    `SELECT * FROM devices WHERE mac = ? LIMIT 1`, [mac]
  );
  return result.rows.length > 0 ? result.rows.item(0) : null;
};

export const updateDeviceSyncTime = async (mac: string, timestamp?: string): Promise<void> => {
  const db = await getDB();
  const recordedAt = timestamp ?? new Date().toISOString().replace('T', ' ').split('.')[0];
  await db.executeSql(
    `UPDATE devices SET last_synced_at = ? WHERE mac = ?`,
    [recordedAt, mac]
  );
};

export const isDeviceRegistered = async (mac: string): Promise<boolean> => {
  const device = await getDeviceByMac(mac);
  return device !== null;
};

export const deleteDevice = async (mac: string): Promise<void> => {
  const db = await getDB();
  await db.executeSql(`DELETE FROM readings WHERE mac = ?`, [mac]);
  await db.executeSql(`DELETE FROM devices  WHERE mac = ?`, [mac]);
};

// saves one reading to SQLite — supports custom timestamp for historical data
export const saveReading = async (reading: Reading): Promise<void> => {
  const db = await getDB();
  // Ensure format is YYYY-MM-DD HH:MM:SS to match SQLite DEFAULT CURRENT_TIMESTAMP
  const recordedAt = reading.recorded_at 
    ? reading.recorded_at.replace('T', ' ').split('.')[0] 
    : new Date().toISOString().replace('T', ' ').split('.')[0];

  await db.executeSql(
    `INSERT INTO readings (mac, temperature, humidity, battery, recorded_at)
     VALUES (?, ?, ?, ?, ?)`,
    [reading.mac, reading.temperature, reading.humidity, reading.battery, recordedAt]
  );
};

export const getReadingsForDevice = async (
  mac: string,
  limit = 50
): Promise<Reading[]> => {
  const db = await getDB();
  const [result] = await db.executeSql(
    `SELECT * FROM readings WHERE mac = ?
     ORDER BY recorded_at DESC LIMIT ?`,
    [mac, limit]
  );
  return Array.from(
    { length: result.rows.length },
    (_, i) => result.rows.item(i)
  );
};

// readings from the last 7 days for charting
export const getReadingsLast7Days = async (mac: string): Promise<Reading[]> => {
  const db = await getDB();
  const [result] = await db.executeSql(
    `SELECT * FROM readings
     WHERE mac = ?
       AND recorded_at >= datetime('now', '-7 days')
     ORDER BY recorded_at ASC`,
    [mac]
  );
  return Array.from(
    { length: result.rows.length },
    (_, i) => result.rows.item(i)
  );
};

// count how many readings exceeded threshold for a device
export const getIncidentCount = async (mac: string): Promise<number> => {
  const db = await getDB();
  const device = await getDeviceByMac(mac);
  if (!device) return 0;
  const [result] = await db.executeSql(
    `SELECT COUNT(*) as count FROM readings
     WHERE mac = ? AND (temperature < ? OR temperature > ?)`,
    [mac, device.min_temp, device.max_temp]
  );
  return result.rows.item(0).count as number;
};

// get incident counts for all devices at once
export const getAllIncidentCounts = async (): Promise<Record<string, number>> => {
  const db = await getDB();
  const [result] = await db.executeSql(
    `SELECT r.mac, COUNT(*) as count 
     FROM readings r
     JOIN devices d ON r.mac = d.mac
     WHERE r.temperature < d.min_temp OR r.temperature > d.max_temp
     GROUP BY r.mac`
  );
  const counts: Record<string, number> = {};
  for (let i = 0; i < result.rows.length; i++) {
    const row = result.rows.item(i);
    counts[row.mac] = row.count;
  }
  return counts;
};
