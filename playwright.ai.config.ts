import {defineConfig} from '@playwright/test';
import base from './playwright.config';
// Isolated production preview: do not compete with desktop development on port 1421.
// Build first: npm run build -- --outDir artifacts/ai-build
export default defineConfig({...base,testMatch:['ai.spec.ts','ai-recovery.spec.ts','accounts.spec.ts'],outputDir:'artifacts/ai-test-results',
  use:{...base.use,baseURL:'http://127.0.0.1:1422'},
  webServer:{command:'node node_modules/vite/bin/vite.js preview --host 127.0.0.1 --port 1422 --strictPort --outDir artifacts/ai-build',url:'http://127.0.0.1:1422',timeout:120000,reuseExistingServer:false},
});
