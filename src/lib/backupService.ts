/**
 * Automatic database backups.
 *
 * Once a day (after 02:00 Bangladesh time) every collection is copied into a separate backup database
 * on the same cluster ("<db>_backups"), one collection per day: `YYYY-MM-DD__<collection>`.
 * The last RETAIN_DAYS (7) days are kept (Atlas free tier limits the number of collections); older copies are dropped. The super admin can also download a full
 * JSON export at any time.
 *
 * Note: this protects against mistakes in the app (wrong delete, bad edit). It is on the same Atlas cluster,
 * so it does not replace Atlas' own cluster backups against losing the cluster itself.
 */
import mongoose from 'mongoose';
import { connectToDatabase, DatabaseUnavailableError } from './mongodb';
import Setting from './models/Setting';

const RETAIN_DAYS = 7;
const BACKUP_HOUR_BD = 2;
const STATE_KEY = 'db_backup_state';
/** Short-lived or derived data that is not worth keeping. */
const SKIP = new Set(['rate_limits', 'sessions']);

const bdNow = () => new Date(Date.now() + 6 * 3600 * 1000);
const bdToday = () => bdNow().toISOString().slice(0, 10);

function backupDb() {
  const main = mongoose.connection.db;
  if (!main) throw new DatabaseUnavailableError();
  return mongoose.connection.useDb(`${main.databaseName}_backups`, { useCache: true }).db!;
}

async function sourceCollections(): Promise<string[]> {
  const main = mongoose.connection.db;
  if (!main) throw new DatabaseUnavailableError();
  const list = await main.listCollections({}, { nameOnly: true }).toArray();
  return list.map((c) => c.name).filter((n) => !n.startsWith('system.') && !SKIP.has(n));
}

export interface BackupSummary {
  date: string;
  collections: number;
  documents: number;
  ms: number;
}

/** Copies every collection into the backup database under today's date. */
export async function createBackup(label = bdToday()): Promise<BackupSummary> {
  const started = Date.now();
  const conn = await connectToDatabase();
  if (!conn) throw new DatabaseUnavailableError();
  const main = mongoose.connection.db!;
  const target = backupDb();
  let documents = 0;
  const names = await sourceCollections();

  for (const name of names) {
    const dest = `${label}__${name}`;
    await target.collection(dest).drop().catch(() => {}); // re-running the same day replaces it
    const cursor = main.collection(name).find({}, { batchSize: 500 });
    let batch: any[] = [];
    for await (const doc of cursor) {
      batch.push(doc);
      if (batch.length >= 500) {
        await target.collection(dest).insertMany(batch, { ordered: false });
        documents += batch.length;
        batch = [];
      }
    }
    if (batch.length) {
      await target.collection(dest).insertMany(batch, { ordered: false });
      documents += batch.length;
    }
  }

  await pruneOldBackups();
  const summary = { date: label, collections: names.length, documents, ms: Date.now() - started };
  await Setting.updateOne(
    { key: STATE_KEY },
    { $set: { 'value.lastDate': label, 'value.lastSummary': summary, 'value.finishedAt': new Date().toISOString() } },
    { upsert: true }
  );
  return summary;
}

async function pruneOldBackups() {
  const target = backupDb();
  const cutoff = new Date(Date.now() + 6 * 3600 * 1000 - RETAIN_DAYS * 86400000).toISOString().slice(0, 10);
  const list = await target.listCollections({}, { nameOnly: true }).toArray();
  for (const c of list) {
    const date = c.name.split('__')[0];
    if (/^\d{4}-\d{2}-\d{2}$/.test(date) && date < cutoff) {
      await target.collection(c.name).drop().catch(() => {});
    }
  }
}

/** Called by the minute cron: runs at most once per Bangladesh day, after 02:00. */
export async function runDailyBackupIfDue(): Promise<BackupSummary | null> {
  if (bdNow().getUTCHours() < BACKUP_HOUR_BD) return null;
  const today = bdToday();
  const conn = await connectToDatabase();
  if (!conn || !Setting) return null;

  // Atomic claim so two overlapping cron runs never back up twice
  await Setting.updateOne({ key: STATE_KEY }, { $setOnInsert: { value: { lastDate: '' } } }, { upsert: true }).catch(() => null);
  const claimed = await Setting.findOneAndUpdate(
    { key: STATE_KEY, 'value.claimedFor': { $ne: today } },
    { $set: { 'value.claimedFor': today, 'value.startedAt': new Date().toISOString() } },
    { new: true }
  ).lean();
  if (!claimed) return null;

  try {
    return await createBackup(today);
  } catch (e) {
    // Release the claim so the next cron minute retries
    await Setting.updateOne({ key: STATE_KEY }, { $set: { 'value.claimedFor': '' } }).catch(() => null);
    console.warn('Daily backup failed:', e);
    return null;
  }
}

export interface BackupListEntry {
  date: string;
  collections: number;
  documents: number;
}

/** Days that have a backup, newest first. */
export async function listBackups(): Promise<{ backups: BackupListEntry[]; last: any }> {
  const conn = await connectToDatabase();
  if (!conn) throw new DatabaseUnavailableError();
  const target = backupDb();
  const list = await target.listCollections({}, { nameOnly: true }).toArray();
  const byDate = new Map<string, string[]>();
  for (const c of list) {
    const [date] = c.name.split('__');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    byDate.set(date, [...(byDate.get(date) || []), c.name]);
  }
  const backups: BackupListEntry[] = [];
  for (const [date, cols] of byDate) {
    let documents = 0;
    for (const name of cols) documents += await target.collection(name).estimatedDocumentCount();
    backups.push({ date, collections: cols.length, documents });
  }
  backups.sort((a, b) => b.date.localeCompare(a.date));
  const state: any = await Setting.findOne({ key: STATE_KEY }).lean();
  return { backups, last: state?.value?.lastSummary || null };
}

/** Full JSON export: live data now, or a stored day when `date` is given. */
export async function exportBackupJson(date?: string): Promise<Record<string, any[]>> {
  const conn = await connectToDatabase();
  if (!conn) throw new DatabaseUnavailableError();
  const out: Record<string, any[]> = {};
  if (date) {
    const target = backupDb();
    const list = await target.listCollections({}, { nameOnly: true }).toArray();
    for (const c of list) {
      if (!c.name.startsWith(`${date}__`)) continue;
      out[c.name.slice(date.length + 2)] = await target.collection(c.name).find({}).toArray();
    }
  } else {
    const main = mongoose.connection.db!;
    for (const name of await sourceCollections()) out[name] = await main.collection(name).find({}).toArray();
  }
  return out;
}
