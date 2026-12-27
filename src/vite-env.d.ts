/// <reference types="vite/client" />
declare const __APP_VERSION__: string

type UpdateState = { state: 'idle' | 'checking' | 'downloading' | 'ready' | 'latest' | 'error'; version?: string; percent?: number }
interface Window {
  // Windows版(Electron)だけに存在する
  studioDesktop?: {
    version: string
    savePdf(name: string): Promise<boolean>
    checkForUpdates(): Promise<void>
    installUpdate(): Promise<void>
    onUpdate(listener: (s: UpdateState) => void): () => void
  }
}
