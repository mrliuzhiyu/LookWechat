import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import {readFileSync,readdirSync} from 'node:fs';
import {resolve} from 'node:path';
// Serve dependency assets read-only in dev; emit them directly during production builds.
// Never rewrite shared public files when dev, tests and builds run concurrently.
const pdfAssets=new Map<string,string>();
for(const folder of ['cmaps','standard_fonts','wasm'])for(const entry of readdirSync(`node_modules/pdfjs-dist/${folder}`,{withFileTypes:true})) {
  if(entry.isFile())pdfAssets.set(`pdfjs/${folder}/${entry.name}`,resolve(`node_modules/pdfjs-dist/${folder}/${entry.name}`));
}
export default defineConfig({
  plugins: [react(),{
    name:'local-pdf-resources',
    configureServer(server){server.middlewares.use((request,response,next)=>{
      const path=pdfAssets.get((request.url||'').split('?')[0].replace(/^\//,''));if(!path){next();return;}
      response.setHeader('Content-Type',path.endsWith('.wasm')?'application/wasm':'application/octet-stream');response.end(readFileSync(path));
    });},
    generateBundle(){for(const [fileName,path] of pdfAssets)this.emitFile({type:'asset',fileName,source:readFileSync(path)});},
  }], server: {
    port: 1421, strictPort: true,
    // Cargo/PyInstaller outputs can be locked on Windows; they are not frontend sources.
    watch: { ignored: ['**/target/**', '**/.venv/**', '**/collector/.build/**', '**/src-tauri/**', '**/legacy/**', '**/artifacts/**', '**/test-results/**'] },
  },
  clearScreen: false, build: { target: 'es2022' },
});
