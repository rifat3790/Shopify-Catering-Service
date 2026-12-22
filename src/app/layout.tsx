import type { Metadata, Viewport } from 'next';
import './globals.css';
import { AuthProvider } from '@/context/AuthContext';
import { ThemeProvider } from '@/context/ThemeContext';
import { LanguageProvider } from '@/context/LanguageContext';
import { ToastProvider } from '@/context/ToastContext';
import GlobalCallManager from '@/components/GlobalCallManager';
import ThemeSelectorModal from '@/components/ThemeSelectorModal';
import OrderCutoffTicker from '@/components/OrderCutoffTicker';
import UserActivityTracker from '@/components/UserActivityTracker';
import DailyDutyNotificationDialog from '@/components/DailyDutyNotificationDialog';
import LiveSyncPoller from '@/components/LiveSyncPoller';
import PushNotificationManager from '@/components/PushNotificationManager';
import PwaInstall from '@/components/PwaInstall';
import { NotificationProvider } from '@/context/NotificationContext';

export const metadata: Metadata = {
  title: 'Shopify Catering Service — Order & Payment Tracker',
  description: 'Shopify catering and refreshment ordering system with real-time bill and collection ledger.',
  icons: {
    icon: [
      { url: '/icon', type: 'image/png' },
      { url: '/icon.svg', type: 'image/svg+xml' },
      { url: '/favicon.ico', sizes: '32x32' },
    ],
    shortcut: '/favicon.ico',
    apple: '/apple-icon',
  },
  applicationName: 'Shopify Catering',
  appleWebApp: { capable: true, title: 'Catering', statusBarStyle: 'black-translucent' },
  formatDetection: { telephone: false },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: '#05110d',
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className="dark">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        {/* Loaded in parallel with the app CSS (a CSS @import would wait for it first) */}
        <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Cinzel:wght@600;700;800;900&family=Playfair+Display:ital,wght@0,600;0,700;0,900;1,600&family=Plus+Jakarta+Sans:wght@500;600;700;800&family=Space+Grotesk:wght@500;600;700&display=swap" />
        <link rel="dns-prefetch" href="https://images.unsplash.com" />
        <link rel="dns-prefetch" href="https://lh3.googleusercontent.com" />
        <link rel="dns-prefetch" href="https://firebasestorage.googleapis.com" />
        <link rel="dns-prefetch" href="https://ui-avatars.com" />
      </head>
      <body className="bg-slate-950 text-slate-100 min-h-dvh flex flex-col overflow-x-hidden antialiased selection:bg-emerald-500 selection:text-slate-950">
        <AuthProvider>
          <ThemeProvider>
            <LanguageProvider>
              <ToastProvider>
                <NotificationProvider>
                <LiveSyncPoller />
                <GlobalCallManager />
                <ThemeSelectorModal />
                <OrderCutoffTicker />
                <UserActivityTracker />
                <DailyDutyNotificationDialog />
                <PushNotificationManager />
                <PwaInstall />
                <div className="flex-1 min-h-0 flex flex-col min-w-0">
                  {children}
                </div>
                </NotificationProvider>
              </ToastProvider>
            </LanguageProvider>
          </ThemeProvider>
        </AuthProvider>
      </body>
    </html>
  );
}

