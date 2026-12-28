import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import * as esbuild from "esbuild";
import { ICON_LICENSE } from "../src/core/icon-license.js";
import { prebuildStyles } from "./prebuild-styles.mjs";
import { collectStaticResources, packStaticResources as packResources } from "./pack-static-resources.mjs";
import { sha256 } from "./delivery-artifact.mjs";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const srcPath = join(repoRoot, "src", "main.js");
const packagePath = join(repoRoot, "package.json");
const distDir = join(repoRoot, "dist");
const distPath = join(distDir, "JHS.user.js");
const rootPath = join(repoRoot, "JHS.user.js");
const vendorStyleEntries = [
  "layui-layer/layer.css",
  "toastify-js/src/toastify.css",
  "viewerjs/dist/viewer.css",
  "tabulator-tables/dist/css/tabulator_semanticui.css",
];

const stripLayerRelativeUrlsPlugin = {
  name: "strip-layer-relative-urls",
  setup(build) {
    build.onLoad({ filter: /layui-layer[\\/]layer\.css$/ }, async (args) => {
      const raw = await readFile(args.path, "utf8");
      const contents = raw
        .replace(/background\s*:\s*url\(\s*['"]?loading-1\.gif['"]?\s*\)\s*#eee\s+center\s+center\s+no-repeat\s*;/gi, "background-color: #eee;")
        .replace(/background\s*:\s*url\(\s*['"]?(?:icon\.png|icon-ext\.png|loading-[012]\.gif)['"]?\s*\)\s*no-repeat\s*;/gi, "");
      return { contents, loader: "css" };
    });
  },
};

function assertNoRelativeCssUrls(css) {
  for (const match of css.matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)\s]+))\s*\)/gi)) {
    const target = (match[1] ?? match[2] ?? match[3] ?? "").trim();
    if (!/^(?:data:|#|https?:\/\/)/i.test(target)) {
      throw new Error(`Vendor CSS contains relative url(${target})`);
    }
  }
}

let vendorCssPromise = null;

function buildVendorCss() {
  if (!vendorCssPromise) {
    vendorCssPromise = esbuild.build({
      stdin: {
        contents: vendorStyleEntries.map((path) => `@import "${path}";`).join("\n"),
        resolveDir: join(repoRoot, "node_modules"),
        loader: "css",
      },
      bundle: true,
      minify: true,
      legalComments: "none",
      write: false,
      logLevel: "silent",
      plugins: [stripLayerRelativeUrlsPlugin],
    }).then((result) => {
      const css = result.outputFiles[0].text.trim();
      assertNoRelativeCssUrls(css);
      return css;
    }).catch((error) => {
      vendorCssPromise = null;
      throw error;
    });
  }
  return vendorCssPromise;
}

export async function buildUserscript({ outputPaths = [distPath, rootPath], transformMetadata = (value) => value, transformBundle = (value) => value, packStaticResources = false } = {}) {
  const source = await readFile(srcPath, "utf8");
  const packageJson = JSON.parse(await readFile(packagePath, "utf8"));
  const metadataMatch = source.match(/^\/\/ ==UserScript==[\s\S]*?^\/\/ ==\/UserScript==\r?\n?/m);

  if (!metadataMatch) throw new Error("Missing userscript metadata block in src/main.js");

  const sourceMetadata = metadataMatch[0].trimEnd();
  const userscriptVersion = sourceMetadata.match(/^\/\/ @version\s+(.+)$/m)?.[1];
  if (packageJson.version !== userscriptVersion) {
    throw new Error(`Version mismatch: package.json ${packageJson.version}, userscript ${userscriptVersion}`);
  }

  const metadata = transformMetadata(sourceMetadata);
  const resourceRegistry = new Map();
  const worker = await esbuild.build({ entryPoints: [join(repoRoot, "src/platform/userscript/sync-computation-worker.js")], bundle: true, format: "iife", target: "es2020", minify: true, write: false, logLevel: "silent" });
  const vendorCss = await buildVendorCss();
  const vendorCssBytes = Buffer.byteLength(vendorCss, "utf8");
  const buildResult = await esbuild.build({
    entryPoints: [srcPath],
    absWorkingDir: repoRoot,
    bundle: true,
    define: {
      __JHS_SYNC_WORKER_SOURCE__: JSON.stringify(worker.outputFiles[0].text),
      __JHS_VENDOR_CSS__: JSON.stringify(vendorCss),
    },
    format: "iife",
    target: "es2020",
    charset: "utf8",
    legalComments: "none",
    // Contribution manifests carry stable legacy identities, so runtime names are unnecessary.
    keepNames: false,
    minifySyntax: true,
    minifyWhitespace: true,
    minifyIdentifiers: true,
    write: false,
    metafile: true,
    logLevel: "silent",
    plugins: [{
      name: "strip-build-comments",
      setup(build) {
        build.onLoad({ filter: /src[\\/].*\.js$/ }, async (args) => {
          let contents = await readFile(args.path, "utf8");
          contents = await prebuildStyles(relative(repoRoot, args.path), contents);
          if (packStaticResources) {
            for (const [text, owners] of collectStaticResources(relative(repoRoot, args.path), contents)) {
              const registered = resourceRegistry.get(text) || new Set();
              for (const owner of owners) registered.add(owner);
              resourceRegistry.set(text, registered);
            }
          }
          if (args.path === srcPath) contents = contents.replace(/^\/\/ ==UserScript==[\s\S]*?^\/\/ ==\/UserScript==\r?\n?/m, "");
          return { contents: contents.replace(/\/\*\*[\s\S]*?\*\//g, ""), loader: "js" };
        });
      }
    }]
  });
  const rawBundle = buildResult.outputFiles[0].text.trimStart().split(/\r?\n/).map((line) => line.trimEnd()).join("\n");
  const packed = packStaticResources ? await packResources(rawBundle, resourceRegistry, { internRepeatedText: true }) : null;
  const bundledOutput = transformBundle(packed?.code ?? rawBundle);
  const decoderLicense = packed?.license ? `/* ${packed.license} */\n\n` : "";
  const output = `${metadata}\n\n/* ${ICON_LICENSE} */\n\n${decoderLicense}${bundledOutput}`;
  const outputBytes = Buffer.byteLength(output, "utf8");

  for (const outputPath of outputPaths) {
    await mkdir(dirname(outputPath), { recursive: true });
    await writeFile(outputPath, output, "utf8");
  }
  const modules = Object.entries(Object.values(buildResult.metafile.outputs)[0].inputs)
    .map(([path, value]) => ({ path, unpackedBytes: value.bytesInOutput }))
    .sort((left, right) => right.unpackedBytes - left.unpackedBytes);
  return { output, outputBytes, outputPaths, analysis: { outputBytes, sha256: sha256(output), packStaticResources, unpackedBodyBytes: Buffer.byteLength(rawBundle), vendorCssBytes, modules, packing: packed?.report ?? { resourceCount: 0 } } };
}

export { distPath, repoRoot, rootPath, srcPath };

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const result = await buildUserscript();
  console.log(`Built dist/JHS.user.js and JHS.user.js (${result.outputBytes} bytes, vendor CSS ${result.analysis.vendorCssBytes} bytes)`);
}
