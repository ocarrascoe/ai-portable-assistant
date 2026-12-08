/** @type {import('@bacons/apple-targets').Config} */
module.exports = (config) => {
  const appGroups = config?.ios?.entitlements?.['com.apple.security.application-groups'];
  const hasAppGroups = Array.isArray(appGroups) && appGroups.length > 0;

  return {
    type: 'watch',
    name: 'AipaWatch',
    displayName: 'AIPA',
    bundleIdentifier: '.watchkitapp',
    deploymentTarget: '10.0',
    icon: '../../assets/icon.png',
    frameworks: ['SwiftUI', 'WatchKit', 'WidgetKit', 'WatchConnectivity', 'AVFoundation', 'Security', 'AppIntents'],
    ...(hasAppGroups
      ? {
          entitlements: {
            'com.apple.security.application-groups': appGroups,
          },
        }
      : {}),
  };
};
