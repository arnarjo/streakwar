const { withAndroidManifest } = require('@expo/config-plugins');

const PORTRAIT_FEATURE = 'android.hardware.screen.portrait';

module.exports = function withOptionalPortraitFeature(config) {
  return withAndroidManifest(config, (config) => {
    const manifest = config.modResults.manifest;
    // Keep the app's preferred orientation without filtering devices in Google Play.
    manifest['uses-feature'] = [
      ...(manifest['uses-feature'] ?? []).filter(feature => feature.$['android:name'] !== PORTRAIT_FEATURE),
      { $: { 'android:name': PORTRAIT_FEATURE, 'android:required': 'false' } },
    ];
    return config;
  });
};
