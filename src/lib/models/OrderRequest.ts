import mongoose, { Schema, Document } from 'mongoose';

/** A member's order sent to the super admin after the cutoff (or while ordering is closed). */
export interface IOrderRequest extends Document {
  date: string; // Bangladesh day it was requested (YYYY-MM-DD)
  requesterEmail: string;
  requesterName: string;
  requesterAvatar: string;
  requesterRole: string;
  order: Record<string, any>; // the order payload, created as-is when approved
  itemsText: string;
  totalBill: number;
  note: string;
  status: 'pending' | 'approving' | 'approved' | 'rejected' | 'cancelled';
  decidedByEmail: string;
  decidedByName: string;
  decidedAt?: Date;
  decisionNote: string;
  orderNumber: string;
  createdAt: Date;
  updatedAt: Date;
}

const OrderRequestSchema = new Schema<IOrderRequest>(
  {
    date: { type: String, required: true, index: true },
    requesterEmail: { type: String, required: true, lowercase: true, trim: true, index: true },
    requesterName: { type: String, default: '' },
    requesterAvatar: { type: String, default: '' },
    requesterRole: { type: String, default: 'user' },
    order: { type: Schema.Types.Mixed, required: true },
    itemsText: { type: String, default: '' },
    totalBill: { type: Number, default: 0 },
    note: { type: String, default: '' },
    status: { type: String, enum: ['pending', 'approving', 'approved', 'rejected', 'cancelled'], default: 'pending', index: true },
    decidedByEmail: { type: String, default: '' },
    decidedByName: { type: String, default: '' },
    decidedAt: { type: Date },
    decisionNote: { type: String, default: '' },
    orderNumber: { type: String, default: '' },
  },
  { timestamps: true }
);

OrderRequestSchema.index({ createdAt: -1 });
// Old requests clean themselves up after 30 days
OrderRequestSchema.index({ createdAt: 1 }, { expireAfterSeconds: 60 * 60 * 24 * 30 });

export default (typeof mongoose !== 'undefined' && mongoose.models && mongoose.models.OrderRequest)
  ? (mongoose.models.OrderRequest as mongoose.Model<IOrderRequest>)
  : (typeof mongoose !== 'undefined' && mongoose.model)
  ? mongoose.model<IOrderRequest>('OrderRequest', OrderRequestSchema)
  : (null as any);
