const config = {
  appId: 'com.kaziai.app',
  appName: 'KAZI AI',
  webDir: 'dist',
  bundledWebRuntime: false,
  server: {
    androidScheme: 'https',
    cleartext: true,
    // Set url: 'https://YOUR_DEPLOYED_SERVER_URL' for thin-wrapper live OTA APK,
    // or set VITE_API_BASE_URL before running `npm run build` for bundled offline APK.
  },
  android: {
    allowMixedContent: true,
    captureInput: true,
    webContentsDebuggingEnabled: false,
  },
};

export default config;
