import {
  Bug, Camera, ChartColumn, Clapperboard, Code, Gamepad2, Globe, Handshake, Languages, Lightbulb, Map, Megaphone, Mic, Music, Palette, PenLine,
  Scissors, ShieldCheck, Shapes, Users, type LucideIcon,
} from 'lucide-react'

/** 担当分野に付けられる絵柄。キーはデータベースの fields.icon に入る。 */
export const FIELD_ICONS: Record<string, [LucideIcon, string]> = {
  idea: [Lightbulb, '電球'], music: [Music, '音符'], palette: [Palette, 'パレット'], megaphone: [Megaphone, 'メガホン'], scissors: [Scissors, 'はさみ'],
  bug: [Bug, '虫（デバッグ）'], code: [Code, 'コード（プログラム）'], gamepad: [Gamepad2, 'ゲーム機'], pen: [PenLine, 'ペン'], video: [Clapperboard, '映像'],
  camera: [Camera, 'カメラ'], mic: [Mic, 'マイク'], map: [Map, '地図'], shapes: [Shapes, '図形'], language: [Languages, '翻訳'],
  globe: [Globe, '地球'], chart: [ChartColumn, 'グラフ'], check: [ShieldCheck, '確認'], people: [Users, '人'], deal: [Handshake, '握手'],
}
export const fieldIcon = (key: string | null | undefined) => (key ? FIELD_ICONS[key]?.[0] : undefined)
