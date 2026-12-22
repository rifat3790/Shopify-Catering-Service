import mongoose, { Schema, Document } from 'mongoose';

/**
 * A member asks another member to take their duty date.
 * Flow: pending_partner -> (partner agrees) pending_admin -> (admin approves) approved.
 * Ends early as declined (partner), rejected (admin), cancelled (requester) or expired (date passed).
 */
export type DutySwapStatus =
  | 'pending_partner'
  | 'pending_admin'
  | 'approving'
  | 'approved'
  | 'declined'
  | 'rejected'
  | 'cancelled'
  | 'expired';

export interface IDutySwap extends Document {
  date: string; // the requester's duty date to hand over (YYYY-MM-DD)
  fromEmail: string;
  fromName: string;
  fromAvatar: string;
  toEmail: string;
  toName: string;
  toAvatar: string;
  /** The partner's own next turn when the request was made: they swap turns. */
  toDate: string;
  note: string;
  status: DutySwapStatus;
  partnerRespondedAt?: Date;
  decidedByEmail: string;
  decidedByName: string;
  decidedAt?: Date;
  decisionNote: string;
  createdAt: Date;
  updatedAt: Date;
}

const DutySwapSchema = new Schema<IDutySwap>(
  {
    date: { type: String, required: true, index: true },
    fromEmail: { type: String, required: true, lowercase: true, trim: true, index: true },
    fromName: { type: String, default: '' },
    fromAvatar: { type: String, default: '' },
    toEmail: { type: String, required: true, lowercase: true, trim: true, index: true },
    toName: { type: String, default: '' },
    toAvatar: { type: String, default: '' },
    toDate: { type: String, default: '' },
    note: { type: String, default: '' },
    status: {
      type: String,
      enum: ['pending_partner', 'pending_admin', 'approving', 'approved', 'declined', 'rejected', 'cancelled', 'expired'],
      default: 'pending_partner',
      index: true,
    },
    partnerRespondedAt: { type: Date },
    decidedByEmail: { type: String, default: '' },
    decidedByName: { type: String, default: '' },
    decidedAt: { type: Date },
    decisionNote: { type: String, default: '' },
  },
  { timestamps: true }
);

// Finished requests clean themselves up after 60 days
DutySwapSchema.index({ createdAt: 1 }, { expireAfterSeconds: 60 * 60 * 24 * 60 });

export default (typeof mongoose !== 'undefined' && mongoose.models && mongoose.models.DutySwap)
  ? (mongoose.models.DutySwap as mongoose.Model<IDutySwap>)
  : (typeof mongoose !== 'undefined' && mongoose.model)
  ? mongoose.model<IDutySwap>('DutySwap', DutySwapSchema)
  : (null as any);
