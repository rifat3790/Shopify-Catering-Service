/**
 * Fixed-window rate limiting shared by every serverless instance (counts live in MongoDB).
 * A small in-memory pre-check stops floods from one instance without a database round trip.
 * Fails open: if the database is unreachable, requests are not blocked by the limiter.
 */
import mongoose, { Schema } from 'mongoose';
import { NextResponse } from 'next/server';
import { connectToDatabase } from './mongodb';

interface IRateLimit {
  _id: string; // key|windowStart
  count: number;
  expiresAt: Date;
}

const RateLimitSchema = new Schema<IRateLimit>(
  {
    _id: { type: String, required: true },
    count: { type: Number, default: 0 },
    expiresAt: { type: Date, required: true },
  },
  { versionKey: false }
);
RateLimitSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

const RateLimit =
  (mongoose.models.RateLimit as mongoose.Model<IRateLimit>) ||
  mongoose.model<IRateLimit>('RateLimit', RateLimitSchema, 'rate_limits');

const local = new Map<string, { count: number; until: number }>();

/**
 * Counts one hit for `key` in a `windowSec` window. Returns a 429 response when more than `limit`
 * hits happened in the window, otherwise null.
 */
export async function rateLimit(key: string, limit: number, windowSec: number): Promise<NextResponse | null> {
  const now = Date.now();
  const windowStart = Math.floor(now / (windowSec * 1000)) * windowSec * 1000;
  const id = `${key}|${windowStart}`;
  const retryAfter = Math.max(1, Math.ceil((windowStart + windowSec * 1000 - now) / 1000));
  const tooMany = () =>
    NextResponse.json(
      { success: false, error: `Too many requests. Please wait ${retryAfter}s and try again.`, code: 'RATE_LIMITED' },
      { status: 429, headers: { 'Retry-After': String(retryAfter) } }
    );

  // Same-instance pre-check
  const l = local.get(id);
  const localCount = (l && l.until > now ? l.count : 0) + 1;
  local.set(id, { count: localCount, until: windowStart + windowSec * 1000 });
  if (local.size > 5000) {
    for (const [k, v] of local) if (v.until <= now) local.delete(k);
  }
  if (localCount > limit) return tooMany();

  try {
    const conn = await connectToDatabase();
    if (!conn) return null;
    const doc = await RateLimit.findOneAndUpdate(
      { _id: id },
      { $inc: { count: 1 }, $setOnInsert: { expiresAt: new Date(windowStart + windowSec * 1000 * 2) } },
      { upsert: true, new: true, lean: true }
    );
    if (doc && doc.count > limit) return tooMany();
  } catch {
    // Fail open: never block real users because the limiter itself had a problem
  }
  return null;
}

/** Caller key: the signed-in email when known, otherwise the client IP. */
export function clientKey(request: Request, email?: string | null): string {
  if (email) return `u:${email.toLowerCase()}`;
  const fwd = request.headers.get('x-forwarded-for') || '';
  const ip = fwd.split(',')[0].trim() || request.headers.get('x-real-ip') || 'unknown';
  return `ip:${ip}`;
}
