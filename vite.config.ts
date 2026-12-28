import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { resolve, sep } from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

const PDFJS = resolve('node_modules/pdfjs-dist')

// 右側にページを並べて開くと本文の幅が狭くなるため、md: や lg: は画面全体ではなく、置かれている場所の幅で切り替える
const containerBreakpoints: Plugin = {
  name: 'container-breakpoints', enforce: 'pre',
  transform: (code, id) => (id.endsWith('.css') ? code.replace(/@media (\(min-width:|\(width\s*(?:>=|<(?!=))|not all and \(min-width:)/g, (_, q: string) => `@container ${q.replace('not all and', 'not')}`) : undefined),
}

// 日本語のPDFを正しく表示するための文字の対応表など。添付ファイルを開いたときに必要な分だけ読む
const PDF_DIRS = ['cmaps', 'standard_fonts', 'wasm']
const pdfData: Plugin = {
  name: 'pdf-data',
  configureServer: (server) => { server.middlewares.use('/pdfjs', (req, res, next) => { const f = resolve(PDFJS, `.${(req.url ?? '').split('?')[0]}`); if (f.startsWith(PDFJS + sep) && existsSync(f)) res.end(readFileSync(f)); else next() }) },
  generateBundle() {
    for (const dir of PDF_DIRS) for (const f of readdirSync(resolve(PDFJS, dir))) if (!/\.wasm$|quickjs/.test(f)) this.emitFile({ type: 'asset', fileName: `pdfjs/${dir}/${f}`, source: readFileSync(resolve(PDFJS, dir, f)) })
  },
}

export default defineConfig({
  plugins: [react(), tailwindcss(), containerBreakpoints, pdfData],
  define: { __APP_VERSION__: JSON.stringify(process.env.npm_package_version ?? '0.0.0') },
  build: { chunkSizeWarningLimit: 900 },
})
