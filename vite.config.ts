import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'pathe';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import {
  DEFAULT_API_HOST,
  DEFAULT_API_PORT,
  DEFAULT_WEB_HOST,
  DEFAULT_WEB_PORT,
} from './scripts/ports.ts';

const ROOT_DIR = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig(() => {
  return {
    plugins: [react(), tailwindcss()],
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
      // 前端開發伺服器預設埠、監聽地址與 /api 代理目標的預設值都在 scripts/ports.ts；
      // 要改就改那裡，不要在這裡寫死數字或地址（一致性檢查第 28 條會擋）。
      host: process.env.WEB_HOST ?? DEFAULT_WEB_HOST,
      port: Number(process.env.WEB_PORT ?? DEFAULT_WEB_PORT),
      strictPort: true,
      proxy: {
        '/api': {
          target: `http://${process.env.API_HOST ?? DEFAULT_API_HOST}:${process.env.API_PORT ?? DEFAULT_API_PORT}`,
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
      host: process.env.WEB_HOST ?? DEFAULT_WEB_HOST,
      port: Number(process.env.WEB_PORT ?? DEFAULT_WEB_PORT),
      proxy: {
        '/api': {
          target: `http://${process.env.API_HOST ?? DEFAULT_API_HOST}:${process.env.API_PORT ?? DEFAULT_API_PORT}`,
          changeOrigin: false,
        },
      },
    },
  };
});
