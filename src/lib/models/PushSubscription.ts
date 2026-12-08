import mongoose, { Schema, Document } from 'mongoose';

/** One browser/device that agreed to receive push notifications, linked to the member who enabled it. */
export interface IPushSubscription extends Document {
  endpoint: string;
  keys: { p256dh: string; auth: string };
  email: string;
  userAgent: string;
  lastSuccessAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const PushSubscriptionSchema = new Schema<IPushSubscription>(
  {
    endpoint: { type: String, required: true, unique: true },
    keys: {
      p256dh: { type: String, required: true },
      auth: { type: String, required: true },
    },
    email: { type: String, required: true, lowercase: true, trim: true, index: true },
    userAgent: { type: String, default: '' },
    lastSuccessAt: { type: Date },
  },
  { timestamps: true }
);

export default (typeof mongoose !== 'undefined' && mongoose.models && mongoose.models.PushSubscription)
  ? (mongoose.models.PushSubscription as mongoose.Model<IPushSubscription>)
  : (typeof mongoose !== 'undefined' && mongoose.model)
  ? mongoose.model<IPushSubscription>('PushSubscription', PushSubscriptionSchema)
  : (null as any);
