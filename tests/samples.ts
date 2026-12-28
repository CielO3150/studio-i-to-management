// 添付ファイルの確認に使う、小さな見本
import { strToU8, zipSync } from 'fflate'

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const zip = (parts: Record<string, string>) => Buffer.from(zipSync(Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, strToU8(v)]))))
const rels = (list: [string, string, string][]) => `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list.map(([id, type, target]) => `<Relationship Id="${id}" Type="${REL}/${type}" Target="${target}"/>`).join('')}</Relationships>`
const S = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"'

export const xlsx = () => zip({
  'xl/workbook.xml': `<workbook ${S} xmlns:r="${REL}"><sheets><sheet name="予算" sheetId="1" r:id="rId1"/><sheet name="隠し" sheetId="2" state="hidden" r:id="rId2"/><sheet name="担当" sheetId="3" r:id="rId3"/></sheets></workbook>`,
  'xl/_rels/workbook.xml.rels': rels([['rId1', 'worksheet', 'worksheets/sheet1.xml'], ['rId2', 'worksheet', 'worksheets/sheet2.xml'], ['rId3', 'worksheet', '/xl/worksheets/sheet3.xml']]),
  'xl/sharedStrings.xml': `<sst ${S}><si><t>体験版</t><rPh sb="0" eb="3"><t>タイケンバン</t></rPh></si><si><r><t>素</t></r><r><t>材</t></r></si></sst>`,
  'xl/styles.xml': `<styleSheet ${S}><numFmts><numFmt numFmtId="170" formatCode="yyyy&quot;年&quot;m&quot;月&quot;d&quot;日&quot;"/></numFmts><fonts><font/><font><b/></font></fonts><fills><fill/><fill><patternFill patternType="solid"><fgColor rgb="FF1D2B45"/></patternFill></fill></fills><cellXfs><xf numFmtId="0"/><xf numFmtId="3"/><xf numFmtId="170"/><xf numFmtId="9" fontId="1" fillId="1"/><xf numFmtId="14"/></cellXfs></styleSheet>`,
  'xl/worksheets/sheet1.xml': `<worksheet ${S}><cols><col min="1" max="1" width="20"/></cols><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c></row><row r="3"><c r="A3" t="s"><v>1</v></c><c r="B3" s="1"><v>1234.4</v></c><c r="C3" s="2"><v>46402</v></c><c r="D3" s="3"><v>0.25</v></c><c r="E3" s="4"><v>46402</v></c></row></sheetData><mergeCells><mergeCell ref="A1:C2"/></mergeCells></worksheet>`,
  'xl/worksheets/sheet2.xml': `<worksheet ${S}><sheetData/></worksheet>`,
  'xl/worksheets/sheet3.xml': `<worksheet ${S}><sheetData><row><c t="inlineStr"><is><t>佐藤</t></is></c><c t="b"><v>1</v></c></row></sheetData></worksheet>`,
})
const docx = () => zip({
  '[Content_Types].xml': '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
  '_rels/.rels': rels([['rId1', 'officeDocument', 'word/document.xml']]),
  'word/document.xml': `<w:document ${W}><w:body><w:p><w:r><w:t>Wordの本文</w:t></w:r></w:p><w:sectPr><w:pgSz w:w="11906" w:h="16838"/></w:sectPr></w:body></w:document>`,
  'word/_rels/document.xml.rels': rels([]),
})
function pdf() {
  const text = 'BT /F1 24 Tf 40 700 Td (PDF sample) Tj ET'
  const objects = ['<</Type/Catalog/Pages 2 0 R>>', '<</Type/Pages/Kids[3 0 R 3 0 R]/Count 2>>', '<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>', `<</Length ${text.length}>>stream\n${text}\nendstream`, '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>']
  let out = '%PDF-1.4\n'
  const at = objects.map((o, i) => { const p = out.length; out += `${i + 1} 0 obj${o}endobj\n`; return p })
  const start = out.length
  return Buffer.from(`${out}xref\n0 6\n0000000000 65535 f \n${at.map((p) => `${String(p).padStart(10, '0')} 00000 n \n`).join('')}trailer<</Size 6/Root 1 0 R>>\nstartxref\n${start}\n%%EOF`, 'latin1')
}
function wav() {
  const b = Buffer.alloc(44 + 8000)
  b.write('RIFF', 0); b.writeUInt32LE(36 + 8000, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22)
  b.writeUInt32LE(8000, 24); b.writeUInt32LE(8000, 28); b.writeUInt16LE(1, 32); b.writeUInt16LE(8, 34); b.write('data', 36); b.writeUInt32LE(8000, 40); b.fill(128, 44)
  return b
}
export const files = (): Record<string, Buffer> => ({ '資料.pdf': pdf(), '表.xlsx': xlsx(), '説明.docx': docx(), '効果音.wav': wav(), '名簿.csv': Buffer.from([0x96, 0xbc, 0x91, 0x4f, 0x2c, 0x33, 0x0a]), '古い.doc': Buffer.from('x') })
