import mongoose from 'mongoose';
import dns from 'dns';

// Ensure robust DNS resolution for MongoDB Atlas SRV records
try {
  dns.setServers(['8.8.8.8', '1.1.1.1', '8.8.4.4']);
} catch (e) {
  // Graceful fallback if runtime restricts dns.setServers
}

// Connection string comes only from the environment (.env.local locally, project settings on Vercel).
// Never hard-code credentials here: this file is committed to GitHub.
const MONGODB_URI = (process.env.MONGODB_URI || '').trim();

if (!MONGODB_URI) {
  console.error('MONGODB_URI is not set. Add it to .env.local (local) or the hosting environment variables.');
}

interface MongooseCache {
  conn: typeof mongoose | null;
  promise: Promise<typeof mongoose | null> | null;
  failedUntil?: number;
}

declare global {
  // eslint-disable-next-line no-var
  var mongooseCache: MongooseCache | undefined;
}

const cached: MongooseCache = global.mongooseCache || { conn: null, promise: null, failedUntil: 0 };
if (!global.mongooseCache) {
  global.mongooseCache = cached;
}

const CONNECT_ATTEMPTS = 2;
const FAILURE_COOLDOWN_MS = 3000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const opts: mongoose.ConnectOptions = {
  bufferCommands: false,
  // Keep pool compact per serverless lambda so concurrent instances never exhaust Atlas M0 connection limits
  maxPoolSize: 2,
  minPoolSize: 0,
  // Keep the warm connection between requests: reconnecting (TLS + auth) costs far more than an idle socket
  maxIdleTimeMS: 120000,
  // Read from secondaries seamlessly if primary has a transient TLS/network blip
  readPreference: 'primaryPreferred',
  connectTimeoutMS: 3500,
  serverSelectionTimeoutMS: 3500,
  socketTimeoutMS: 20000,
  heartbeatFrequencyMS: 10000,
};

/** Opens (or re-opens) the shared connection, retrying transient failures. */
async function openConnection(): Promise<typeof mongoose | null> {
  if (!MONGODB_URI) return null;
  for (let attempt = 1; attempt <= CONNECT_ATTEMPTS; attempt++) {
    try {
      const state = mongoose.connection.readyState;
      if (state === 1) {
        cached.failedUntil = 0;
        return mongoose;
      }
      if (state === 2) {
        // Already connecting (initial connect or driver reconnect): wait for it cleanly
        await Promise.race([
          mongoose.connection.asPromise(),
          sleep(4000),
        ]);
      } else {
        if (state === 3) await mongoose.disconnect().catch(() => {});
        await mongoose.connect(MONGODB_URI, opts);
      }
      if (mongoose.connection.readyState === 1) {
        cached.failedUntil = 0;
        if (attempt > 1) console.log(`✅ MongoDB connected on attempt ${attempt}.`);
        return mongoose;
      }
    } catch (err: any) {
      const msg = String(err?.message || err);
      console.warn(`❌ MongoDB connect attempt ${attempt}/${CONNECT_ATTEMPTS} failed:`, msg);
      // Instant TLS rejection or IP whitelist denial won't succeed 250ms later — fail fast cleanly
      if (msg.includes('SSL alert') || msg.includes('tlsv1') || msg.includes('whitelist')) {
        break;
      }
    }
    if (attempt < CONNECT_ATTEMPTS) await sleep(200);
  }
  cached.failedUntil = Date.now() + FAILURE_COOLDOWN_MS;
  return null;
}

/**
 * Returns the live connection, or null if MongoDB is unreachable after retries.
 * Never returns a stale handle: callers that get a value can query immediately.
 */
export async function connectToDatabase(): Promise<typeof mongoose | null> {
  if (mongoose.connection.readyState === 1) {
    cached.conn = mongoose;
    cached.failedUntil = 0;
    return mongoose;
  }
  if (cached.failedUntil && Date.now() < cached.failedUntil) {
    return null;
  }
  if (!cached.promise) {
    // One shared attempt for all concurrent requests on this instance
    cached.promise = openConnection().finally(() => {
      cached.promise = null;
    });
  }
  const conn = await cached.promise;
  const connected = (mongoose.connection.readyState as number) === 1;
  cached.conn = conn && connected ? conn : null;
  return cached.conn;
}

export class DatabaseUnavailableError extends Error {
  constructor() {
    super('Database is temporarily unreachable. Please try again in a moment.');
    this.name = 'DatabaseUnavailableError';
  }
}

/**
 * Like connectToDatabase, but throws instead of returning null.
 * Use for reads whose result is shown to people: an error makes the page keep the data it already has,
 * while an empty fallback list would wrongly show "0 orders" / ৳0 balances.
 */
export async function requireDatabase(): Promise<typeof mongoose> {
  const conn = await connectToDatabase();
  if (!conn) throw new DatabaseUnavailableError();
  return conn;
}
