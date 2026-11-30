import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {aiReviewService} from './ai-service.ts';
import { defineConfig } from 'vitest/config';

// GitHub Pages 子路径部署：所有资源用相对路径。
export default defineConfig({
  base: './',
  plugins: [aiReviewService(), {
    name: 'version-offline-shell',
    apply: 'build',
    enforce: 'post',
    generateBundle(_, bundle) {
      const hash = createHash('sha256');
      for (const file of Object.values(bundle)) hash.update(file.type === 'chunk' ? file.code : file.source);
      const worker = readFileSync(new URL('./public/sw.js', import.meta.url), 'utf8');
      this.emitFile({type: 'asset', fileName: 'sw.js', source: worker.replace('__RELEASE__', hash.digest('hex').slice(0,16))});
    }
  }],
  build: {
    outDir: 'dist',
    manifest: 'asset-manifest.json',
    target: 'es2022'
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts']
  }
});
