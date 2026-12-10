// Shared (client + server) list of live-update topics. Keep this file dependency-free.
export const LIVE_TOPICS = [
  'orders',
  'users',
  'menu',
  'settings',
  'duty',
  'permissions',
  'telegram',
  'audit',
  'notifications',
  'calls',
  'chat',
] as const;

export type LiveTopic = (typeof LIVE_TOPICS)[number];
export type LiveVersions = Partial<Record<LiveTopic, number>>;
