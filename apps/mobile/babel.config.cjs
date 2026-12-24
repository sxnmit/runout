// NativeWind turns className into React Native styles: jsxImportSource plus its preset
// (https://www.nativewind.dev/docs/getting-started/installation). babel-preset-expo adds the
// Reanimated / worklets plugin on its own.
module.exports = function (api) {
  api.cache(true);
  return {
    presets: [["babel-preset-expo", { jsxImportSource: "nativewind" }], "nativewind/babel"],
  };
};
