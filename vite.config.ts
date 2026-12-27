import fs from 'node:fs';
import path from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import {defineConfig, type Plugin} from 'vite';

const BLOCKED_ARCHIVE_PATTERN = /\.(zip|tar|tar\.gz|tgz|7z|rar)$/i;
const BLOCKED_PUBLIC_FILE_PATTERN =
  /(?:\.(zip|tar|tar\.gz|tgz|7z|rar|sql|sql\.gz|dump|sqlite|sqlite3|pem|key|p12|pfx|p8)$|^\.env(?:\.|$)|service-account.*\.json$|firebase-adminsdk.*\.json$)/i;

function findBlockedArchives(dirPath: string, baseDir: string = dirPath): string[] {
  if (!fs.existsSync(dirPath)) return [];
  const matches: string[] = [];
  for (const entry of fs.readdirSync(dirPath, {withFileTypes: true})) {
    const fullPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      matches.push(...findBlockedArchives(fullPath, baseDir));
    } else if (BLOCKED_ARCHIVE_PATTERN.test(entry.name) || BLOCKED_PUBLIC_FILE_PATTERN.test(entry.name)) {
      matches.push(path.relative(baseDir, fullPath));
    }
  }
  return matches;
}

function blockPublicSourceArchivesPlugin(): Plugin {
  let publicDir = path.resolve(__dirname, 'public');
  let outDir = path.resolve(__dirname, 'dist');

  return {
    name: 'nexora-block-public-source-archives',
    configResolved(config) {
      if (config.publicDir) {
        publicDir = path.resolve(config.root, config.publicDir);
      }
      outDir = path.resolve(config.root, config.build.outDir);
    },
    buildStart() {
      const exposedInPublic = findBlockedArchives(publicDir);
      if (exposedInPublic.length > 0) {
        throw new Error(
          `[Security Guard F-001] Refusing to build because sensitive/archive file(s) exist in the public directory: ${exposedInPublic.join(', ')}. Move or remove these files manually after reviewing them; the build will never delete source files automatically.`
        );
      }
    },
    closeBundle() {
      const exposedInDist = findBlockedArchives(outDir);
      if (exposedInDist.length > 0) {
        throw new Error(
          `[Security Guard F-001] Blocked build output: sensitive/archive file(s) found in dist directory (${exposedInDist.join(', ')}).`
        );
      }
    },
  };
}

export default defineConfig(() => {
  return {
    plugins: [react(), tailwindcss(), blockPublicSourceArchivesPlugin()],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
