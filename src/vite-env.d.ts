/// <reference types="vite/client" />
declare const __APP_VERSION__: string

type UpdateState = { state: 'idle' | 'checking' | 'downloading' | 'ready' | 'latest' | 'error'; version?: string; percent?: number
  /** 失敗した理由: 通信できない / 配布ページが見えない / ファイルが壊れている / その他 */
  reason?: 'offline' | 'missing' | 'broken' | 'other' }
interface Window {
  // Windows版(Electron)だけに存在する
  studioDesktop?: {
    version: string
    savePdf(name: string): Promise<boolean>
    checkForUpdates(): Promise<void>
    openDownloadPage(): Promise<void>
    installUpdate(): Promise<void>
    /** アプリの中の画面を、もう1つの窓で開く */
    openWindow(path: string, pinned: boolean): Promise<void>
    setPinned(on: boolean): Promise<boolean>
    isPinned(): Promise<boolean>
    onUpdate(listener: (s: UpdateState) => void): () => void
  }
}
