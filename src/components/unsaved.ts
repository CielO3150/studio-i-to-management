import { useEffect, useRef } from 'react'
import { useBlocker } from 'react-router'
import { useFeedback } from './ui'

/** 保存していない入力があるとき、別の画面へ移る前と閉じる前に確認する。保存後は戻り値の current を true にして移動する。 */
export function useUnsaved(dirty: boolean) {
  const { confirm } = useFeedback()
  const leaving = useRef(false)
  const blocker = useBlocker(({ currentLocation, nextLocation }) => dirty && !leaving.current && currentLocation.pathname !== nextLocation.pathname)
  useEffect(() => {
    if (blocker.state !== 'blocked') return
    void confirm({ title: '保存していない内容があります', body: 'このまま移動すると、入力した内容は失われます。', ok: '破棄して移動', danger: true }).then((ok) => (ok ? blocker.proceed() : blocker.reset()))
  }, [blocker, confirm])
  useEffect(() => {
    if (!dirty) return
    const warn = (e: BeforeUnloadEvent) => e.preventDefault()
    addEventListener('beforeunload', warn)
    return () => removeEventListener('beforeunload', warn)
  }, [dirty])
  return leaving
}
