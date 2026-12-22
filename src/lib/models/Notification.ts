import mongoose, { Schema, Document } from 'mongoose';

export type NotificationType =
  | 'order_new'
  | 'order_updated'
  | 'order_deleted'
  | 'duty'
  | 'menu'
  | 'orders_open'
  | 'orders_closed'
  | 'order_request'
  | 'duty_swap';

export interface INotification extends Document {
  type: NotificationType;
  title: string;
  message: string;
  actorName: string;
  actorEmail: string;
  actorAvatar: string;
  orderNumber: string;
  itemsText: string;
  amount: number;
  link: string;
  targetName: string;
  changes: { field: string; label: string; from: string; to: string }[];
  createdAt: Date;
  updatedAt: Date;
}

const NotificationSchema = new Schema<INotification>(
  {
    type: { type: String, required: true, index: true },
    title: { type: String, default: '' },
    message: { type: String, default: '' },
    actorName: { type: String, default: '' },
    actorEmail: { type: String, default: '' },
    actorAvatar: { type: String, default: '' },
    orderNumber: { type: String, default: '' },
    itemsText: { type: String, default: '' },
    amount: { type: Number, default: 0 },
    link: { type: String, default: '' },
    targetName: { type: String, default: '' },
    changes: {
      type: [
        {
          _id: false,
          field: { type: String, default: '' },
          label: { type: String, default: '' },
          from: { type: String, default: '' },
          to: { type: String, default: '' },
        },
      ],
      default: [],
    },
  },
  { timestamps: true }
);

// Newest-first listing, and automatic cleanup after 30 days
NotificationSchema.index({ createdAt: -1 });
NotificationSchema.index({ createdAt: 1 }, { expireAfterSeconds: 60 * 60 * 24 * 30 });

export default (typeof mongoose !== 'undefined' && mongoose.models && mongoose.models.Notification)
  ? (mongoose.models.Notification as mongoose.Model<INotification>)
  : (typeof mongoose !== 'undefined' && mongoose.model)
  ? mongoose.model<INotification>('Notification', NotificationSchema)
  : (null as any);
