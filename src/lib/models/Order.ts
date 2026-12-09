import mongoose, { Schema, Document } from 'mongoose';

export interface IOrderItem {
  itemId?: string;
  name: string;
  quantity: number;
  unitPrice: number;
  subtotal: number;
}

export interface IOrder extends Document {
  orderNumber: string;
  customerName: string;
  customerPhone?: string;
  customerDepartment?: string;
  customerEmail?: string;
  customerAvatar?: string;
  userId?: string;
  itemsText: string;
  items: IOrderItem[];
  totalBill: number;
  paidAmount: number;
  changeDue: number;
  status: 'Paid' | 'Pending' | 'Due' | 'Partial' | 'Cancelled';
  paymentMethod: 'Cash' | 'bKash' | 'Nagad' | 'Card' | 'Credit' | 'Wallet';
  depositChangeToWallet?: boolean;
  notes?: string;
  orderDate: Date;
  dateString: string;
  lastEditedByName?: string;
  lastEditedByEmail?: string;
  lastEditedByAvatar?: string;
  lastEditedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const OrderItemSchema = new Schema<IOrderItem>({
  itemId: { type: String },
  name: { type: String, required: true },
  quantity: { type: Number, required: true, default: 1 },
  unitPrice: { type: Number, required: true, default: 0 },
  subtotal: { type: Number, required: true, default: 0 },
});

const OrderSchema = new Schema<IOrder>(
  {
    orderNumber: { type: String, required: true, unique: true },
    customerName: { type: String, required: true },
    customerPhone: { type: String },
    customerDepartment: { type: String },
    customerEmail: { type: String, default: '' },
    customerAvatar: { type: String, default: '' },
    userId: { type: String, default: '' },
    itemsText: { type: String, default: '' },
    items: [OrderItemSchema],
    totalBill: { type: Number, required: true, default: 0 },
    paidAmount: { type: Number, required: true, default: 0 },
    changeDue: { type: Number, required: true, default: 0 },
    status: {
      type: String,
      enum: ['Paid', 'Pending', 'Due', 'Partial', 'Cancelled'],
      default: 'Pending',
    },
    paymentMethod: {
      type: String,
      enum: ['Cash', 'bKash', 'Nagad', 'Card', 'Credit', 'Wallet'],
      default: 'Cash',
    },
    depositChangeToWallet: { type: Boolean, default: false },
    notes: { type: String },
    lastEditedByName: { type: String },
    lastEditedByEmail: { type: String },
    lastEditedByAvatar: { type: String },
    lastEditedAt: { type: Date },
    orderDate: { type: Date, default: Date.now },
    // Bangladesh calendar date (UTC+6), so orders between 00:00-05:59 BDT land on the right day
    dateString: { type: String, default: () => new Date(Date.now() + 6 * 3600 * 1000).toISOString().split('T')[0] },
  },
  {
    timestamps: true,
  }
);

OrderSchema.index({ createdAt: -1 });
OrderSchema.index({ orderDate: -1 });
OrderSchema.index({ customerEmail: 1 });
OrderSchema.index({ userId: 1 });
OrderSchema.index({ status: 1 });
OrderSchema.index({ dateString: -1 });

export default (typeof mongoose !== 'undefined' && mongoose.models && mongoose.models.Order)
  ? (mongoose.models.Order as mongoose.Model<IOrder>)
  : (typeof mongoose !== 'undefined' && mongoose.model)
  ? mongoose.model<IOrder>('Order', OrderSchema)
  : (null as any);
