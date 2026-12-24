// Expo's Metro config with NativeWind, which compiles global.css and the Tailwind classes.
// The repo is a workspace: Expo's default config already watches the repo root and resolves
// @runout/* packages from it.
const { getDefaultConfig } = require("expo/metro-config");
const { withNativeWind } = require("nativewind/metro");

module.exports = withNativeWind(getDefaultConfig(__dirname), { input: "./global.css" });
