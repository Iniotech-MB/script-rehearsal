import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  // Never change appId or the hostname/scheme below: the phone's saved scripts, notes and
  // audio live in storage tied to them, and an update with different values would lose it.
  appId: 'com.iniotech.rehearse',
  appName: 'Rehearse',
  webDir: 'dist',
  server: { androidScheme: 'https', hostname: 'localhost' },
  plugins: { LocalNotifications: { smallIcon: 'ic_stat_rehearse', iconColor: '#e0a458' } },
  android: { webContentsDebuggingEnabled: false },
};

export default config;
