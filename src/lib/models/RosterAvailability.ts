import mongoose, { Schema, Document } from 'mongoose';

/**
 * A member's duty availability: recurring weekly off-days and one-off leave ranges.
 * One document per member so admins editing different members never overwrite each other.
 */
export interface IRosterLeave {
  id: string;
  from: string; // YYYY-MM-DD (inclusive)
  to: string; // YYYY-MM-DD (inclusive)
  reason?: string;
  createdByName?: string;
  createdAt?: Date;
}

export interface IRosterAvailability extends Document {
  email: string;
  offDays: number[]; // 0 = Sunday ... 6 = Saturday
  leaves: IRosterLeave[];
  updatedByName?: string;
  createdAt: Date;
  updatedAt: Date;
}

const LeaveSchema = new Schema<IRosterLeave>(
  {
    id: { type: String, required: true },
    from: { type: String, required: true },
    to: { type: String, required: true },
    reason: { type: String, default: '' },
    createdByName: { type: String, default: '' },
    createdAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

const RosterAvailabilitySchema = new Schema<IRosterAvailability>(
  {
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    offDays: { type: [Number], default: [] },
    leaves: { type: [LeaveSchema], default: [] },
    updatedByName: { type: String, default: '' },
  },
  { timestamps: true }
);

export default (typeof mongoose !== 'undefined' && mongoose.models && mongoose.models.RosterAvailability)
  ? (mongoose.models.RosterAvailability as mongoose.Model<IRosterAvailability>)
  : (typeof mongoose !== 'undefined' && mongoose.model)
  ? mongoose.model<IRosterAvailability>('RosterAvailability', RosterAvailabilitySchema)
  : (null as any);
