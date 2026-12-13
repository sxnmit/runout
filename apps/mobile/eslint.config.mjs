import { defineConfig, globalIgnores } from "eslint/config";
import nextTs from "eslint-config-next/typescript";
import reactHooks from "eslint-plugin-react-hooks";

export default defineConfig([...nextTs, reactHooks.configs.flat.recommended, globalIgnores([".expo/**", "dist/**"])]);
