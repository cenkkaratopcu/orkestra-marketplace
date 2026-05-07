import { build } from 'esbuild';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

/**
 * Extension bundle build.
 *
 * vsce package --no-dependencies VSIX'e node_modules dahil etmedigi icin
 * runtime bagimliliklari kullanilamiyor ve extension activate sirasinda
 * "Yukleniyor" durumunda kaliyor (MODULE_NOT_FOUND).
 *
 * Strateji:
 *  1) Kendi kodumuzu + @orkestra/shared'i esbuild ile bundle ediyoruz.
 *  2) Buyuk SDK'lari (cursor, mcp) external birakip post-build adiminda
 *     dist/node_modules/ altina KOPYALIYORUZ - boylece VSIX icine bunlar
 *     gerc hard files olarak gomulu gelir. Cursor extension hostunda
 *     require('@cursor/sdk') artik resolve eder.
 */

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const repoRoot = path.resolve(root, '..', '..');
const dist = path.join(root, 'dist');

rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });

// VSIX icine kopyalanacak external runtime paketleri.
// Bunlari bundle ETMIYORUZ; yerine dist/node_modules/...'a kopyaliyoruz.
const externalRuntimes = [
  '@cursor/sdk',
  '@modelcontextprotocol/sdk',
];

const common = {
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'cjs',
  sourcemap: 'linked',
  logLevel: 'info',
  external: ['vscode', ...externalRuntimes],
  loader: { '.node': 'file' },
  mainFields: ['main', 'module'],
  conditions: ['node', 'require', 'default'],
  resolveExtensions: ['.tsx', '.ts', '.jsx', '.js', '.mjs', '.cjs', '.json'],
};

await Promise.all([
  build({
    ...common,
    entryPoints: [path.join(root, 'src', 'extension.ts')],
    outfile: path.join(dist, 'extension.js'),
  }),
  build({
    ...common,
    entryPoints: [path.join(root, 'src', 'conductorMcp.ts')],
    outfile: path.join(dist, 'conductorMcp.js'),
  }),
]);

console.log('[bundle] extension.js + conductorMcp.js ready');

// External paketleri ve gecisli bagimliliklarini topla.
copyExternalsToDist(externalRuntimes);
console.log('[bundle] runtime deps copied into dist/node_modules');

/**
 * pnpm node_modules layout'u symlink-heavy oldugu icin recursive kopyalama
 * yaparken sembolik linkleri takip eder ve referansi olan tum bagimliliklari
 * dahil eder. Sonuc: dist/node_modules altinda bagimsiz bir flat layout olur.
 */
function copyExternalsToDist(packages) {
  const visited = new Set();
  for (const pkg of packages) {
    copyPackageRecursive(pkg, visited, root);
  }
}

function copyPackageRecursive(pkgName, visited, fromDir) {
  const key = `${fromDir}::${pkgName}`;
  if (visited.has(key)) return;
  visited.add(key);

  const src = resolvePackagePath(pkgName, fromDir);
  if (!src) {
    // optionalDependency olabilir; sessizce gec.
    return;
  }
  // Globally already-copied? `node_modules/<pkg>` mevcutsa atla.
  const dest = path.join(dist, 'node_modules', pkgName);
  if (!existsSync(dest)) {
    mkdirSync(path.dirname(dest), { recursive: true });
    cpSync(src, dest, { recursive: true, dereference: true });
  }

  const pjPath = path.join(src, 'package.json');
  if (!existsSync(pjPath)) return;
  let pj;
  try {
    pj = JSON.parse(readFileSync(pjPath, 'utf8'));
  } catch {
    return;
  }
  // Sadece `dependencies` - optional/peer/dev paketlerini kopyalama; cogu
  // build-time aracidir (node-gyp, prebuild-install vs.) ve VSIX'i sisirir.
  const deps = pj.dependencies ?? {};
  for (const dep of Object.keys(deps)) {
    copyPackageRecursive(dep, visited, src);
  }
}

/**
 * Paketin gercek "kok" dizinini bulur. Bazi paketler `dist/cjs/package.json` gibi
 * nested package.json'lar yayinladigi icin require.resolve('pkg/package.json')
 * yanlis konumu donebilir. Bu yuzden paketin main dosyasi/package.json'undan
 * yukari yurudukce "name === pkgName" olan ilk package.json'u kok kabul ediyoruz.
 */
function resolvePackagePath(pkgName, fromDir) {
  const tryFroms = [fromDir, root, repoRoot].filter(Boolean);
  for (const base of tryFroms) {
    const req = createRequire(path.join(base, 'package.json'));
    let candidate;
    try {
      candidate = req.resolve(pkgName);
    } catch {
      try {
        candidate = req.resolve(`${pkgName}/package.json`);
      } catch {
        continue;
      }
    }
    const root = walkUpForRootPackageJson(candidate, pkgName);
    if (root) return root;
  }
  // Manuel fallback - pnpm `.pnpm/<pkg>@<v>/node_modules/<pkg>` veya hoisted lokasyon
  for (const base of tryFroms) {
    const c = path.join(base, 'node_modules', pkgName);
    if (existsSync(path.join(c, 'package.json'))) {
      const j = safeReadJson(path.join(c, 'package.json'));
      if (j?.name === pkgName) return c;
    }
  }
  return undefined;
}

function walkUpForRootPackageJson(filePath, pkgName) {
  let dir = path.dirname(filePath);
  const stop = path.parse(dir).root;
  while (dir && dir !== stop) {
    const pj = path.join(dir, 'package.json');
    if (existsSync(pj)) {
      const j = safeReadJson(pj);
      if (j && j.name === pkgName) return dir;
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return undefined;
}

function safeReadJson(p) {
  try {
    return JSON.parse(readFileSync(p, 'utf8'));
  } catch {
    return undefined;
  }
}

// Marker dosyasi - VSIX icine extra dosyalar dahil olsun diye.
writeFileSync(path.join(dist, '.bundle-info'), `built ${new Date().toISOString()}\n`);
