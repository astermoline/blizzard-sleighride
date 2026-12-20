#!/usr/bin/env node
/**
 * Build-time cache-busting release packager for Foundry VTT.
 * Versions scripts/*.js, styles/module.css, and templates/director-hud.hbs
 * with the release semver so browsers, CDNs, and reverse proxies never serve
 * stale client assets from a previous release.
 *
 * Usage:
 *   node tools/package_release.mjs --repo owner/name --tag v0.1.4 --version 0.1.4 --out-dir /path/to/out
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const key = argv[i];
    if (key.startsWith("--")) {
      const name = key.slice(2);
      const val = argv[i + 1];
      if (val === undefined || val.startsWith("--")) {
        throw new Error(`Missing value for argument ${key}`);
      }
      args[name] = val;
      i++;
    }
  }
  for (const required of ["repo", "tag", "version", "out-dir"]) {
    if (!args[required]) {
      throw new Error(`Missing required argument --${required}`);
    }
  }
  return {
    repo: args.repo,
    tag: args.tag,
    version: args.version,
    outDir: path.resolve(args["out-dir"])
  };
}

function main() {
  const { repo, tag, version, outDir } = parseArgs(process.argv.slice(2));
  const rawManifest = JSON.parse(fs.readFileSync(path.join(ROOT, "module.json"), "utf8"));
  const moduleId = rawManifest.id;

  const projectUrl = `https://github.com/${repo}`;
  const latestManifestUrl = `${projectUrl}/releases/latest/download/module.json`;
  const downloadUrl = `${projectUrl}/releases/download/${tag}/module.zip`;

  const versionedManifest = {
    ...rawManifest,
    version,
    url: projectUrl,
    manifest: latestManifestUrl,
    download: downloadUrl,
    esmodules: [`scripts/module-${version}.js`],
    styles: [`styles/module-${version}.css`]
  };

  fs.mkdirSync(outDir, { recursive: true });
  const stageRoot = fs.mkdtempSync(path.join(os.tmpdir(), "blizzard-release-"));
  const moduleDir = path.join(stageRoot, moduleId);

  try {
    fs.mkdirSync(path.join(moduleDir, "scripts"), { recursive: true });
    fs.mkdirSync(path.join(moduleDir, "styles"), { recursive: true });
    fs.mkdirSync(path.join(moduleDir, "templates"), { recursive: true });

    // Copy static files & directories
    fs.copyFileSync(path.join(ROOT, "README.md"), path.join(moduleDir, "README.md"));
    fs.copyFileSync(path.join(ROOT, "LICENSE"), path.join(moduleDir, "LICENSE"));
    fs.cpSync(path.join(ROOT, "assets"), path.join(moduleDir, "assets"), { recursive: true });
    fs.cpSync(path.join(ROOT, "languages"), path.join(moduleDir, "languages"), { recursive: true });
    if (fs.existsSync(path.join(ROOT, "packs"))) {
      fs.cpSync(path.join(ROOT, "packs"), path.join(moduleDir, "packs"), { recursive: true });
    }

    // Version CSS & Handlebars template
    fs.copyFileSync(
      path.join(ROOT, "styles", "module.css"),
      path.join(moduleDir, "styles", `module-${version}.css`)
    );
    fs.copyFileSync(
      path.join(ROOT, "templates", "director-hud.hbs"),
      path.join(moduleDir, "templates", `director-hud-${version}.hbs`)
    );

    // Version every JS module and rewrite internal relative imports & template reference
    const scriptFiles = fs
      .readdirSync(path.join(ROOT, "scripts"))
      .filter((f) => f.endsWith(".js"))
      .sort();

    const relImportPattern = /(from\s+["']\.\/|import\(\s*["']\.\/)([A-Za-z0-9._-]+)\.js(["'])/g;
    const generatedScripts = [];

    for (const file of scriptFiles) {
      const base = file.slice(0, -3);
      const outName = `${base}-${version}.js`;
      let content = fs.readFileSync(path.join(ROOT, "scripts", file), "utf8");
      content = content.replace(relImportPattern, `$1$2-${version}.js$3`);
      content = content.replaceAll("templates/director-hud.hbs", `templates/director-hud-${version}.hbs`);
      if (file === "constants.js") {
        content = content.replace(
          /export const MODULE_VERSION = "[^"]*";/,
          `export const MODULE_VERSION = "${version}";`
        );
      }
      const outPath = path.join(moduleDir, "scripts", outName);
      fs.writeFileSync(outPath, content, "utf8");
      generatedScripts.push(outPath);
    }

    // Syntax-check every generated script before zipping
    for (const scriptPath of generatedScripts) {
      execFileSync(process.execPath, ["--check", scriptPath], { stdio: "inherit" });
    }

    // Write identical versioned manifest both inside the archive and at outDir/module.json
    const manifestJson = `${JSON.stringify(versionedManifest, null, 2)}\n`;
    fs.writeFileSync(path.join(moduleDir, "module.json"), manifestJson, "utf8");
    fs.writeFileSync(path.join(outDir, "module.json"), manifestJson, "utf8");

    // Package zip cleanly with single top-level <moduleId>/ directory
    const zipPath = path.join(outDir, "module.zip");
    if (fs.existsSync(zipPath)) fs.unlinkSync(zipPath);
    execFileSync("zip", ["-rq", zipPath, moduleId], { cwd: stageRoot, stdio: "inherit" });

    console.log(`Packaged ${moduleId} v${version} -> ${outDir}/module.json & ${zipPath}`);
  } finally {
    fs.rmSync(stageRoot, { recursive: true, force: true });
  }
}

main();
