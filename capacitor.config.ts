import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.helixorigin.lzlauncher',
  appName: 'LZ Launcher',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
  },
};

export default config;
