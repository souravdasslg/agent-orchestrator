#!/usr/bin/env node
import { createRequire } from "node:module";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const toolRoot = fileURLToPath(new URL("../../", import.meta.url));
const targetFrontend = resolve(process.argv[2] ?? resolve(process.cwd(), "frontend"));
const localPkg = resolve(targetFrontend, "node_modules/@tanstack/router-generator/dist/esm/index.js");
const fallbackPkg = resolve(toolRoot, "frontend/node_modules/@tanstack/router-generator/dist/esm/index.js");
const pkgPath = existsSync(localPkg) ? localPkg : fallbackPkg;

const { Generator, getConfig } = await import(pathToFileURL(pkgPath).href);
process.chdir(targetFrontend);
const config = getConfig(
	{
		routesDirectory: "./src/renderer/routes",
		generatedRouteTree: "./src/renderer/routeTree.gen.ts",
		target: "react",
		autoCodeSplitting: true,
	},
	targetFrontend,
);
const generator = new Generator({ config, root: targetFrontend });
await generator.run();
console.log(`gen-route-tree: regenerated ${resolve(targetFrontend, "src/renderer/routeTree.gen.ts")}`);
