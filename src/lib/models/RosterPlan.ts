import mongoose, { Schema, Document } from 'mongoose';

/** Per-date roster overrides: an admin-pinned suggestion and the members who declined that date. */
export interface IRosterPlan extends Document {
  date: string; // YYYY-MM-DD
  pinnedEmail?: string;
  pinnedByEmail?: string;
  pinnedByName?: string;
  declinedEmails: string[];
  createdAt: Date;
  updatedAt: Date;
}

const RosterPlanSchema = new Schema<IRosterPlan>(
  {
    date: { type: String, required: true, unique: true },
    pinnedEmail: { type: String, default: '', lowercase: true, trim: true },
    pinnedByEmail: { type: String, default: '', lowercase: true, trim: true },
    pinnedByName: { type: String, default: '' },
    declinedEmails: { type: [String], default: [] },
  },
  { timestamps: true }
);

export default (typeof mongoose !== 'undefined' && mongoose.models && mongoose.models.RosterPlan)
  ? (mongoose.models.RosterPlan as mongoose.Model<IRosterPlan>)
  : (typeof mongoose !== 'undefined' && mongoose.model)
  ? mongoose.model<IRosterPlan>('RosterPlan', RosterPlanSchema)
  : (null as any);
