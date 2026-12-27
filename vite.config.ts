import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

// 右側にページを並べて開くと本文の幅が狭くなるため、md: や lg: は画面全体ではなく、置かれている場所の幅で切り替える
const containerBreakpoints: Plugin = {
  name: 'container-breakpoints', enforce: 'pre',
  transform: (code, id) => (id.endsWith('.css') ? code.replace(/@media (\(min-width:|\(width\s*(?:>=|<(?!=))|not all and \(min-width:)/g, (_, q: string) => `@container ${q.replace('not all and', 'not')}`) : undefined),
}

export default defineConfig({
  plugins: [react(), tailwindcss(), containerBreakpoints],
  define: { __APP_VERSION__: JSON.stringify(process.env.npm_package_version ?? '0.0.0') },
  build: { chunkSizeWarningLimit: 900 },
})
