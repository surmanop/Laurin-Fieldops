// Build a Word document (.docx) in the browser, in the style of the WCHS Weekly Trade Meeting Agenda.
// doc = { file, blocks: [...] }. Blocks:
//   { h: 1|2|3, text }                      heading
//   { p: 'text' | [{ t, b, i, c }] }         paragraph (runs: bold, italic, colour hex)
//   { bullets: ['text' | runs, ...] }        bulleted list
//   { numbers: ['text' | runs, ...] }        numbered list
//   { table: { heads, rows, widths } }      table; widths are relative (they are scaled to the page); '\n' breaks a line;
//                                           a row { span: 'text' } fills the whole width
//   { panel: 'text' }                        shaded note
import { esc, zip } from './exportFile.js';
import { STYLES, NUMBERING, SETTINGS, FOOTER } from './agendaTemplate.js';

const W = 9360; // text width on a letter page with 1" margins, in twentieths of a point
const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';

const run = (r) => {
  const o = typeof r === 'string' ? { t: r } : r;
  const pr = (o.b ? '<w:b/>' : '') + (o.i ? '<w:i/>' : '') + (o.c ? `<w:color w:val="${o.c}"/>` : '') + (o.style ? `<w:rStyle w:val="${o.style}"/>` : '');
  return String(o.t ?? '').split('\n').map((line, k) => `${k ? '<w:r><w:br/></w:r>' : ''}<w:r>${pr ? `<w:rPr>${pr}</w:rPr>` : ''}<w:t xml:space="preserve">${esc(line)}</w:t></w:r>`).join('');
};
const runs = (x) => (Array.isArray(x) ? x : [x]).map(run).join('');
const para = (content, ppr = '') => `<w:p><w:pPr>${ppr}</w:pPr>${runs(content)}</w:p>`;

function table({ heads, rows, widths }) {
  const n = heads.length;
  const rel = widths && widths.length === n ? widths : heads.map(() => 1);
  const tot = rel.reduce((s, x) => s + x, 0);
  const cw = rel.map((x) => Math.round((W * x) / tot));
  const cell = (v, i, head) => `<w:tc><w:tcPr><w:tcW w:w="${cw[i]}" w:type="dxa"/>${head ? '<w:shd w:val="clear" w:color="auto" w:fill="F2F2F2"/>' : ''}</w:tcPr>${
    String(v ?? '').split('\n').map((line) => `<w:p><w:pPr>${head ? '<w:keepNext/>' : ''}</w:pPr>${run(head ? { t: line, style: 'TableHead' } : line)}</w:p>`).join('')}</w:tc>`;
  const head = `<w:tr><w:trPr><w:tblHeader/></w:trPr>${heads.map((h, i) => cell(h, i, true)).join('')}</w:tr>`;
  // A row given as { span: 'text' } is one cell across the whole table (used for "None.").
  const spanRow = (t) => `<w:tr><w:tc><w:tcPr><w:tcW w:w="${W}" w:type="dxa"/><w:gridSpan w:val="${n}"/></w:tcPr><w:p>${run({ t, i: true, c: '515151' })}</w:p></w:tc></w:tr>`;
  const body = rows.map((r) => (r && r.span != null ? spanRow(r.span) : `<w:tr><w:trPr><w:cantSplit/></w:trPr>${Array.from({ length: n }, (_, i) => cell(r[i], i, false)).join('')}</w:tr>`)).join('');
  return `<w:tbl><w:tblPr><w:tblStyle w:val="TableGrid"/><w:tblW w:w="${W}" w:type="dxa"/><w:tblLayout w:type="fixed"/><w:tblLook w:val="04A0" w:firstRow="1" w:lastRow="0" w:firstColumn="0" w:lastColumn="0" w:noHBand="0" w:noVBand="1"/></w:tblPr><w:tblGrid>${cw.map((w) => `<w:gridCol w:w="${w}"/>`).join('')}</w:tblGrid>${head}${body}</w:tbl><w:p/>`;
}

// Numbered lists each restart at 1: every list gets its own w:num pointing at the decimal list definition.
export function docxBlob(blocks) {
  let numbering = NUMBERING; let nextNum = 100;
  const body = blocks.map((b) => {
    if (b.h) return para(b.text, `<w:pStyle w:val="Heading${b.h}"/>`);
    if (b.p != null) return para(b.p);
    if (b.panel) return para(b.panel, '<w:pStyle w:val="PanelInfo"/>');
    if (b.bullets) return b.bullets.map((x) => para(x, '<w:pStyle w:val="ListParagraph"/><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>')).join('');
    if (b.numbers) {
      const id = nextNum++;
      numbering = numbering.replace('</w:numbering>', `<w:num w:numId="${id}"><w:abstractNumId w:val="1"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="1"/></w:lvlOverride></w:num></w:numbering>`);
      return b.numbers.map((x) => para(x, `<w:pStyle w:val="ListParagraph"/><w:numPr><w:ilvl w:val="0"/><w:numId w:val="${id}"/></w:numPr>`)).join('');
    }
    if (b.table) return table(b.table);
    return '';
  }).join('');
  const doc = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ${NS}><w:body>${body}<w:sectPr><w:footerReference w:type="default" r:id="rIdFooter"/><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body></w:document>`;
  const files = [
    ['[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/><Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/><Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/></Types>'],
    ['_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'],
    ['word/_rels/document.xml.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/><Relationship Id="rIdSettings" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings" Target="settings.xml"/><Relationship Id="rIdFooter" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/></Relationships>'],
    ['word/document.xml', doc], ['word/styles.xml', STYLES], ['word/numbering.xml', numbering], ['word/settings.xml', SETTINGS], ['word/footer1.xml', FOOTER],
  ];
  return zip(files, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
}

export function downloadDocx(blocks, file) {
  const url = URL.createObjectURL(docxBlob(blocks));
  const a = document.createElement('a'); a.href = url; a.download = file + '.docx';
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 4000);
}
