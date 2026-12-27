import { Fragment, type ReactNode } from 'react'

// 全角の記号や括弧は URL に含めない
const URLS = /(?:https?:\/\/|www\.)[^\s<>"'`　、。，．「」『』【】（）〈〉《》［］｛｝！？…]+/gi
const TAIL = /[.,;:!?)\]}]+$/
const trim = (raw: string) => {
  const cut = raw.replace(TAIL, '')
  // 「(」が URL の中にあれば、対応する「)」は残す
  return raw[cut.length] === ')' && cut.split('(').length > cut.split(')').length ? `${cut})` : cut
}
const parts = (text: string) => {
  const out: { text: string; href?: string }[] = []
  let at = 0
  for (const m of text.matchAll(URLS)) {
    const url = trim(m[0])
    const href = /^www\./i.test(url) ? `https://${url}` : url
    if (!URL.canParse(href)) continue
    if (m.index > at) out.push({ text: text.slice(at, m.index) })
    out.push({ text: url, href })
    at = m.index + url.length
  }
  if (at < text.length) out.push({ text: text.slice(at) })
  return out
}
export const Anchor = ({ href, children }: { href: string; children: ReactNode }) => (
  <a className="link underline break-all" href={href} target="_blank" rel="noopener noreferrer">{children}</a>
)

/** 文章の中の URL をクリックできるようにして表示する */
export const LinkText = ({ children }: { children: string }) =>
  parts(children).map((p, i) => (p.href ? <Anchor key={i} href={p.href}>{p.text}</Anchor> : <Fragment key={i}>{p.text}</Fragment>))

/** 入力欄に書いた URL を、欄の下に開けるリンクとして並べる */
export function LinksIn({ text }: { text: string }) {
  const links = [...new Set(parts(text).flatMap((p) => p.href ?? []))]
  if (!links.length) return null
  return <ul className="mt-1.5 space-y-0.5 text-sm">{links.map((l) => <li key={l}><Anchor href={l}>{l}</Anchor></li>)}</ul>
}

/** 仕様書の本文。行頭の # は見出し、- は箇条書きになる。 */
export function DocText({ children }: { children: string }) {
  const blocks: ReactNode[] = []
  const lines = children.split(/\r?\n/)
  for (let i = 0; i < lines.length;) {
    const h = /^(#{1,3})\s+(.+)$/.exec(lines[i])
    const start = i
    if (h) {
      const Tag = (['h3', 'h4', 'h5'] as const)[h[1].length - 1]
      blocks.push(<Tag key={i} className={['mt-7 mb-2 border-b border-line pb-1 text-lg font-bold', 'mt-5 mb-1 text-base font-bold', 'mt-4 mb-1 font-bold'][h[1].length - 1]}><LinkText>{h[2]}</LinkText></Tag>)
      i++
    } else if (/^\s*[-・]\s+/.test(lines[i])) {
      while (i < lines.length && /^\s*[-・]\s+/.test(lines[i])) i++
      blocks.push(<ul key={start} className="my-1.5 list-disc space-y-0.5 pl-6">{lines.slice(start, i).map((l, n) => (
        <li key={n} style={{ marginLeft: `${Math.min(4, Math.floor(/^\s*/.exec(l)![0].length / 2))}em` }}><LinkText>{l.replace(/^\s*[-・]\s+/, '')}</LinkText></li>
      ))}</ul>)
    } else {
      while (i < lines.length && !/^(#{1,3}\s+.|\s*[-・]\s+)/.test(lines[i])) i++
      blocks.push(<p key={start} className="break-words whitespace-pre-wrap"><LinkText>{lines.slice(start, i).join('\n')}</LinkText></p>)
    }
  }
  return <div className="leading-7 [&>:first-child]:mt-0">{blocks}</div>
}
