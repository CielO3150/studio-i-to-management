// 画面が出る前に明暗を決めておく。色の計算は src/lib/theme.ts で行う。
(function () {
  var t = 'light'
  try { t = JSON.parse(localStorage.getItem('studio-display') || '{}').theme || 'light' } catch (e) { /* 既定の明るい表示 */ }
  if (t === 'system') t = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
  document.documentElement.dataset.theme = t === 'dark' ? 'dark' : 'light'
})()
