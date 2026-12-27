// テキストからアンケートを作る処理の確認。実行: npm run test:survey
import { expect, it } from 'vitest'
import { parseSurvey, readText, sections } from '../src/lib/survey'

const shape = (text: string) => { const r = parseSurvey(text); return { title: r.title, description: r.description, steps: sections(r.questions).map((s) => [s.name, ...s.items.map((i) => `${i.no} ${i.q.text}`)]) } }

it('A、B、C をステップに、番号付きの行を質問にする', () => {
  expect(shape('確認項目\n\n説明の文。\n\nA. 最初の10分\n\n迷いましたか。\n何秒で分かりましたか。\n\nB. 面白さ\n3. 笑った場面は。\n4. 一番の敵は。\n※時刻も書く。\n\n書き方：番号\n使った環境：機種')).toEqual({
    title: '確認項目', description: '説明の文。\n\n書き方：番号\n使った環境：機種',
    steps: [['A. 最初の10分', '1 迷いましたか。', '2 何秒で分かりましたか。'], ['B. 面白さ', '3 笑った場面は。', '4 一番の敵は。\n※時刻も書く。']],
  })
})
it('書かれた順番によらず、A から順番に並べる', () => {
  expect(shape('題\nC. 三\n1. う\nA. 一\n1. あ\nB. 二\n1. い').steps).toEqual([['A. 一', '1 あ'], ['B. 二', '2 い'], ['C. 三', '3 う']])
})
it('見出しと番号の書き方の違いを読み取る', () => {
  expect(shape('題\n【Ａ】先\nＱ１．あ\n(2) い\n③う\n問4 え\nQ. お\nステップB 後\n1) か\n続き\n２、き\nAボタンは押しやすいですか').steps).toEqual([
    ['【Ａ】先', '1 あ', '2 い', '3 う', '4 え', '5 お'], ['ステップB 後', '6 か\n続き', '7 き\nAボタンは押しやすいですか']])
  expect(shape('題\nStep1 起動\n1. あ\nStep2 終了\n1. い').steps).toEqual([['Step1 起動', '1 あ'], ['Step2 終了', '2 い']])
  expect(shape('題\nあ\nい').steps).toEqual([['', '1 あ', '2 い']])
  expect(shape('題\n1. あ\n2. い').steps).toEqual([['', '1 あ', '2 い']])
})
it('英文の略語や、小文字で始まる行を見出しと間違えない', () => {
  expect(shape('題\nA. 一\ne.g. 例\nb. 小文字').steps).toEqual([['A. 一', '1 e.g. 例', '2 b. 小文字']])
})
it('メモ帳で保存した文字の形式を読める', async () => {
  const utf16 = new Uint8Array(new Uint16Array([0xfeff, ...[...'確認'].map((c) => c.charCodeAt(0))]).buffer)
  expect(parseSurvey(`${await readText(new File([utf16], 'a.txt'))}\n1. あ`).title).toBe('確認')
  expect(await readText(new File([new Uint8Array([0x8a, 0x6d, 0x94, 0x46])], 'a.txt'))).toBe('確認')
})
