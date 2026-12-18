const { withAndroidManifest } = require("@expo/config-plugins");

module.exports = function withTermuxBridge(config) {
  return withAndroidManifest(config, (config) => {
    const manifest = config.modResults.manifest;
    const queries = manifest.queries || [];
    const hasTermux = queries.some((entry) =>
      (entry.package || []).some((item) => item.$ && item.$["android:name"] === "com.termux")
    );
    if (!hasTermux) {
      queries.push({ package: [{ $: { "android:name": "com.termux" } }] });
    }
    manifest.queries = queries;
    return config;
  });
};
