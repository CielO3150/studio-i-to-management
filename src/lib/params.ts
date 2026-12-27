import { useSearchParams } from 'react-router'

/** 表示条件を URL に持たせる。直前の変更が画面に反映される前に続けて操作しても、条件が失われないようにする。 */
export function useParamState() {
  const [params, setParams] = useSearchParams()
  const get = (k: string) => params.get(k) ?? ''
  const set = (patch: Record<string, string>) => {
    const next = new URLSearchParams(location.search)
    for (const [k, v] of Object.entries(patch)) { if (v) next.set(k, v); else next.delete(k) }
    setParams(next, { replace: true })
  }
  return { params, get, set }
}
