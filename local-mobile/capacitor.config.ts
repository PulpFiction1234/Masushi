import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'cl.masushi.local',
  appName: 'MasushiWeb',
  webDir: 'www',
  server: {
    url: 'https://www.masushi.cl',
    appStartPath: '/admin/pedidos-local',
    cleartext: false,
  },
  plugins: {
    PushNotifications: {
      presentationOptions: ['alert', 'sound'],
    },
  },
};

export default config;
