const { withAndroidManifest, withDangerousMod } = require('@expo/config-plugins');
const fs = require('node:fs');
const path = require('node:path');

/**
 * Adds to AndroidManifest.xml:
 * Registers the bundled privacy policy for both Health Connect intent versions
 * and makes the Health Connect package visible for the settings shortcut.
 */
module.exports = function withHealthConnectManifest(config) {
  config = withAndroidManifest(config, (config) => {
    const manifest = config.modResults.manifest;
    const application = manifest.application[0];

    const rationaleActions = [
      'androidx.health.connect.client.SHOW_PERMISSIONS_RATIONALE',
      'androidx.health.ACTION_SHOW_PERMISSIONS_RATIONALE',
    ];
    const rationale = '.PermissionsRationaleActivity';
    const mainActivity = application.activity?.find(item => item.$['android:name']?.endsWith('.MainActivity'));
    if (mainActivity?.['intent-filter']) {
      mainActivity['intent-filter'] = mainActivity['intent-filter'].filter(item =>
        !item.action?.some(action => rationaleActions.includes(action.$['android:name']))
      );
    }
    application.activity = (application.activity ?? []).filter(item => item.$['android:name'] !== rationale);
    application.activity.push({
      $: { 'android:name': rationale, 'android:exported': 'true' },
      'intent-filter': rationaleActions.map(action => ({
        action: [{ $: { 'android:name': action } }],
        category: [{ $: { 'android:name': 'android.intent.category.DEFAULT' } }],
      })),
    });
    const alias = '.ViewPermissionUsageActivity';
    application['activity-alias'] = (application['activity-alias'] ?? []).filter(item => item.$['android:name'] !== alias);
    application['activity-alias'].push({
      $: {
        'android:name': alias,
        'android:targetActivity': rationale,
        'android:exported': 'true',
        'android:permission': 'android.permission.START_VIEW_PERMISSION_USAGE',
      },
      'intent-filter': [{
        action: [{ $: { 'android:name': 'android.intent.action.VIEW_PERMISSION_USAGE' } }],
        category: [{ $: { 'android:name': 'android.intent.category.HEALTH_PERMISSIONS' } }],
      }],
    });
    application['meta-data'] = (application['meta-data'] ?? []).filter(
      item => item.$['android:name'] !== 'health_permissions_privacy_policy',
    );

    // Allow the app to open Health Connect settings.
    if (!manifest.queries) manifest.queries = [{}];
    const queries = manifest.queries[0];

    if (!queries.package) queries.package = [];
    const hcPackage = 'com.google.android.apps.healthdata';
    if (!queries.package.some((p) => p.$?.['android:name'] === hcPackage)) {
      queries.package.push({ $: { 'android:name': hcPackage } });
    }

    if (!queries.intent) queries.intent = [];
    const hcIntentAction = 'androidx.health.connect.client.SHOW_PERMISSIONS_RATIONALE';
    if (!queries.intent.some((i) => i.action?.[0]?.$?.['android:name'] === hcIntentAction)) {
      queries.intent.push({ action: [{ $: { 'android:name': hcIntentAction } }] });
    }

    // Declare android-health-connect:// scheme so Linking.canOpenURL works on Android 11+.
    // Must include an action so PackageManager.queryIntentActivities() matches correctly.
    if (!queries.intent.some((i) => i.data?.[0]?.$?.['android:scheme'] === 'android-health-connect')) {
      queries.intent.push({
        action: [{ $: { 'android:name': 'android.intent.action.VIEW' } }],
        data: [{ $: { 'android:scheme': 'android-health-connect' } }],
      });
    }

    return config;
  });

  return withDangerousMod(config, ['android', config => {
    const root = config.modRequest.platformProjectRoot;
    const packageName = config.android.package;
    // An Android package segment can be a Kotlin keyword, such as `is`.
    const kotlinPackage = packageName.split('.').map(segment => '`' + segment + '`').join('.');
    const main = path.join(root, 'app', 'src', 'main');
    const sourceDir = path.join(main, 'java', ...packageName.split('.'));
    const assetsDir = path.join(main, 'assets');
    fs.mkdirSync(sourceDir, { recursive: true });
    fs.mkdirSync(assetsDir, { recursive: true });
    fs.copyFileSync(
      path.join(config.modRequest.projectRoot, 'docs', 'privacy-policy.html'),
      path.join(assetsDir, 'streakwar-privacy.html'),
    );
    fs.writeFileSync(path.join(sourceDir, 'PermissionsRationaleActivity.kt'), `package ${kotlinPackage}

import android.app.Activity
import android.os.Bundle
import android.webkit.WebView

class PermissionsRationaleActivity : Activity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    val policy = WebView(this).apply {
      settings.blockNetworkLoads = true
      settings.allowFileAccess = false
    }
    setContentView(policy)
    val html = assets.open("streakwar-privacy.html").bufferedReader().use { it.readText() }
    policy.loadDataWithBaseURL(null, html, "text/html", "UTF-8", null)
  }
}
`);
    return config;
  }]);
};
