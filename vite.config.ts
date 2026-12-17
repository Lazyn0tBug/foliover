import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'node:fs';
import path from 'pathe';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const ROOT_DIR = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig(() => {
  return {
    plugins: [
      react(),
      tailwindcss(),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(ROOT_DIR, 'dist');
          const srcAssets = path.resolve(ROOT_DIR, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, { recursive: true, force: true });
          }
        },
      },
    ],
    build: {
      rolldownOptions: {
        output: {
          // 页面按需加载后，各页面共用的图标会被拆成十几个几百字节的小文件；
          // 合成一个图标文件，减少请求数。
          codeSplitting: {
            groups: [{ name: 'icons', test: /node_modules[\\/]lucide-react/ }],
          },
        },
      },
    },
    resolve: {
      alias: {
        '@': ROOT_DIR,
      },
    },
    server: {
      // 前端開發伺服器固定在 3000 埠；/api 轉給 Bun 上的 Hono API（scripts/dev.ts 一起啟動）。
      host: '0.0.0.0',
      port: Number(process.env.WEB_PORT ?? 3000),
      strictPort: true,
      proxy: {
        '/api': {
          target: `http://127.0.0.1:${process.env.API_PORT ?? 3001}`,
          changeOrigin: false,
        },
      },
      // 先把首頁入口轉譯好，瀏覽器第一次打開不用等。
      warmup: { clientFiles: ['./src/main.tsx'] },
      hmr: process.env.DISABLE_HMR !== 'true',
      // data/ 底下的 SQLite、日誌與備份一直在寫，docs/、apps/ 與測試不屬於前端，
      // 一併排除在監看之外，避免 Windows 上大量檔案事件拖慢開發伺服器。
      watch:
        process.env.DISABLE_HMR === 'true'
          ? null
          : {
              ignored: [
                '**/data/**',
                '**/docs/**',
                '**/apps/**',
                '**/tests/**',
                '**/packages/*/tests/**',
              ],
            },
    },
    preview: {
      port: Number(process.env.WEB_PORT ?? 3000),
      proxy: {
        '/api': { target: `http://127.0.0.1:${process.env.API_PORT ?? 3001}`, changeOrigin: false },
      },
    },
  };
});
