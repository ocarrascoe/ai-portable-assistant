const { withEntitlementsPlist, withInfoPlist } = require('expo/config-plugins');

/**
 * Dynamic Expo config wrapper around app.json.
 * Supports AIPA_APP_NAME, AIPA_IOS_BUNDLE_ID / AIPA_APPLE_TEAM_ID overrides, AIPA_IOS_PROFILE=free|full,
 * AIPA_SUPPORTS_TABLET=0|1, and AIPA_INCLUDE_WATCH=0|1.
 * Default `free` profile keeps only AIPA Assistant (iPhone + iPad when enabled) and AipaWatch
 * without paid-only entitlements (App Groups, Push aps-environment).
 */
module.exports = ({ config }) => {
  const profile = String(process.env.AIPA_IOS_PROFILE || 'free').trim().toLowerCase();
  const isFullProfile = profile === 'full';
  const supportsTablet = String(process.env.AIPA_SUPPORTS_TABLET || '1').trim() !== '0';
  const includeWatch = String(process.env.AIPA_INCLUDE_WATCH || '1').trim() !== '0';
  const customAppName = String(process.env.AIPA_APP_NAME || '').trim();
  const customBundleId = String(process.env.AIPA_IOS_BUNDLE_ID || '').trim();
  const customTeamId = String(process.env.AIPA_APPLE_TEAM_ID || '').trim();

  const baseIos = { ...(config.ios || {}), supportsTablet };
  if (customBundleId) {
    baseIos.bundleIdentifier = customBundleId;
  }
  if (customTeamId) {
    baseIos.appleTeamId = customTeamId;
  }

  if (!isFullProfile) {
    const nextEntitlements = { ...(baseIos.entitlements || {}) };
    delete nextEntitlements['com.apple.security.application-groups'];
    delete nextEntitlements['aps-environment'];
    if (Object.keys(nextEntitlements).length > 0) {
      baseIos.entitlements = nextEntitlements;
    } else {
      delete baseIos.entitlements;
    }
  } else if (baseIos.bundleIdentifier) {
    baseIos.entitlements = {
      ...(baseIos.entitlements || {}),
      'com.apple.security.application-groups': [`group.${baseIos.bundleIdentifier}`],
    };
  }

  const basePlugins = Array.isArray(config.plugins) ? config.plugins : [];
  const nextPlugins = basePlugins
    .map((entry) => {
      const name = Array.isArray(entry) ? entry[0] : entry;
      if (name === '@bacons/apple-targets') {
        if (!includeWatch) {
          return null;
        }
        return ['@bacons/apple-targets', { match: isFullProfile ? '*' : 'watch' }];
      }
      return entry;
    })
    .filter(Boolean);

  let nextConfig = {
    ...config,
    ...(customAppName ? { name: customAppName } : {}),
    ios: baseIos,
    plugins: nextPlugins,
  };

  nextConfig = withInfoPlist(nextConfig, (mod) => {
    if (customAppName) {
      mod.modResults.CFBundleDisplayName = customAppName;
    }
    mod.modResults.NSAppTransportSecurity = {
      NSAllowsArbitraryLoads: false,
      NSAllowsLocalNetworking: true,
    };
    mod.modResults.NSLocalNetworkUsageDescription =
      `${customAppName || 'AIPA'} usa la red local o tu tunel seguro para conectarse con tu broker.`;
    return mod;
  });

  if (!isFullProfile) {
    nextConfig = withEntitlementsPlist(nextConfig, (mod) => {
      delete mod.modResults['com.apple.security.application-groups'];
      delete mod.modResults['aps-environment'];
      return mod;
    });
  }

  return nextConfig;
};
