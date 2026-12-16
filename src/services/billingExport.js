import JSZip from 'jszip';
import { billingTagTextColor, getEntryBillingTags, normalizeBillingText } from './billingWorkflow';

const xml = value => String(value ?? '').replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
const ns = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
function columnName(index) {
  let name = '';
  for (let n = index; n; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + (n - 1) % 26) + name;
  return name;
}
function cell(ref, value, style = 0) {
  if (typeof value === 'number' && Number.isFinite(value)) return `<c r="${ref}" s="${style}"><v>${value}</v></c>`;
  if (String(value ?? '').length > 32767) throw new Error('Uma célula excede o limite de 32.767 caracteres do Excel. Reduza a observação antes de exportar.');
  return `<c r="${ref}" t="inlineStr" s="${style}"><is><t xml:space="preserve">${xml(value)}</t></is></c>`;
}
function excelValue(label, value) {
  const key = normalizeBillingText(label);
  if (value == null || value === '') return { value: '' };
  if (/pedido|cliente|prefixo|parcela/.test(key) || (key.includes('titulo') && key.includes('numero'))) return { value: String(value) };
  if (/data|emissao|vencimento/.test(key)) {
    const text = String(value);
    const match = text.match(/^(\d{4})-(\d{2})-(\d{2})/) || text.match(/^(\d{2})\/(\d{2})\/(\d{4})$/)?.slice(0).map((v, i, a) => i === 1 ? a[3] : i === 3 ? a[1] : v);
    if (match) {
      const time = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
      const date = new Date(time);
      if (date.getUTCFullYear() === Number(match[1]) && date.getUTCMonth() === Number(match[2]) - 1 && date.getUTCDate() === Number(match[3])) return { value: (time - Date.UTC(1899, 11, 30)) / 86400000, style: 4 };
    }
  }
  if (typeof value === 'number') return { value, style: key.includes('valor') ? 3 : key.includes('%') ? 5 : 0 };
  return { value: String(value) };
}

export async function exportBillingWorkbook(seller, entries, tags, { output = 'blob' } = {}) {
  const selected = entries.filter(entry => entry.seller === seller);
  const columns = [...new Set(selected.flatMap(entry => Object.keys(entry.rowData || {})))].filter(key => !/%abs|%acm/.test(normalizeBillingText(key).replace(/\s/g, '')));
  const headers = [...columns, 'Tags', 'Cores das tags', 'Observação', 'Situação'];
  const lastColumn = columnName(headers.length + 1);
  const colors = [...new Set(tags.map(tag => tag.color).concat('#166534'))].filter(value => /^#[0-9a-f]{6}$/i.test(value));
  const tagStyle = color => 6 + colors.indexOf(color);
  const zip = new JSZip();
  const sheets = [{ name: 'Cobranças', rows: selected.filter(entry => !entry.isPending) }, { name: 'Pendências', rows: selected.filter(entry => entry.isPending) }];
  for (const [i, sheet] of sheets.entries()) {
    const rows = [
      '<row r="1" ht="14" customHeight="1"/>',
      `<row r="2" ht="22" customHeight="1">${headers.map((_, j) => cell(`${columnName(j + 2)}2`, j === 0 ? `${sheet.name} · ${seller}` : '', 1)).join('')}</row>`,
      `<row r="3" ht="14" customHeight="1">${cell('B3', sheet.name)}</row>`,
      `<row r="4" ht="16" customHeight="1">${cell('B4', `${sheet.rows.length} título(s). FINALIZADA = ausente no último upload; não confirma pagamento.`)}</row>`,
      `<row r="5" ht="30" customHeight="1">${headers.map((label, j) => cell(`${columnName(j + 2)}5`, label, 2)).join('')}</row>`,
    ];
    for (const [index, entry] of sheet.rows.entries()) {
      const entryTags = getEntryBillingTags(entry, tags);
      const values = columns.map(key => excelValue(key, entry.rowData?.[key]));
      values.push({ value: entryTags.map(tag => tag.name).join('; '), style: entryTags.length === 1 && colors.includes(entryTags[0].color) ? tagStyle(entryTags[0].color) : 0 },
        { value: entryTags.map(tag => `${tag.name}: ${tag.color}`).join('; ') }, { value: entry.notes || '' },
        { value: entry.pendingFinalized ? 'FINALIZADA' : entry.isPending ? 'Pendência' : 'Cobrança' });
      const maxLines = Math.max(1, ...values.map(v => String(v.value ?? '').split('\n').reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / 40)), 0)));
      rows.push(`<row r="${index + 6}" ht="${Math.min(409, Math.max(28, maxLines * 14))}" customHeight="1">${values.map((v, j) => cell(`${columnName(j + 2)}${index + 6}`, v.value, v.style || 0)).join('')}</row>`);
    }
    const widths = headers.map((key, j) => `<col min="${j + 2}" max="${j + 2}" width="${/observa/i.test(key) ? 60 : /nome|cliente|tags/i.test(key) ? 36 : 22}" customWidth="1"/>`).join('');
    zip.file(`xl/worksheets/sheet${i + 1}.xml`, `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="${ns}"><sheetViews><sheetView workbookViewId="0"><pane xSplit="1" ySplit="5" topLeftCell="B6" activePane="bottomRight" state="frozen"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="14"/><cols><col min="1" max="1" width="2" customWidth="1"/>${widths}</cols><sheetData>${rows.join('')}</sheetData><autoFilter ref="B5:${lastColumn}${Math.max(5, sheet.rows.length + 5)}"/><pageMargins left="0.25" right="0.25" top="0.4" bottom="0.4" header="0.2" footer="0.2"/><pageSetup orientation="landscape" paperSize="9" fitToWidth="1" fitToHeight="0"/></worksheet>`);
  }
  const colorFills = colors.map(color => `<fill><patternFill patternType="solid"><fgColor rgb="FF${color.slice(1).toUpperCase()}"/><bgColor indexed="64"/></patternFill></fill>`).join('');
  const xf = (font = 0, fill = 0, border = 0, num = 0) => `<xf fontId="${font}" fillId="${fill}" borderId="${border}" numFmtId="${num}" xfId="0" applyAlignment="1" applyNumberFormat="1" applyFill="1" applyFont="1"><alignment vertical="center" wrapText="1"/></xf>`;
  const styles = [xf(), xf(1, 0, 1), xf(0, 2), xf(0, 0, 0, 164), xf(0, 0, 0, 165), xf(0, 0, 0, 9), ...colors.map((color, i) => xf(billingTagTextColor(color) === '#ffffff' ? 2 : 0, i + 3))];
  zip.file('xl/styles.xml', `<?xml version="1.0" encoding="UTF-8"?><styleSheet xmlns="${ns}"><numFmts count="2"><numFmt numFmtId="164" formatCode="&quot;R$&quot; #,##0.00"/><numFmt numFmtId="165" formatCode="dd/mm/yyyy"/></numFmts><fonts count="3"><font><sz val="10"/><name val="Helvetica Neue"/></font><font><sz val="14"/><name val="Helvetica Neue"/><b/></font><font><sz val="10"/><name val="Helvetica Neue"/><color rgb="FFFFFFFF"/></font></fonts><fills count="${colors.length + 3}"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE5E7EB"/><bgColor indexed="64"/></patternFill></fill>${colorFills}</fills><borders count="2"><border/><border><bottom style="thin"><color rgb="FF9CA3AF"/></bottom></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${styles.length}">${styles.join('')}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`);
  zip.file('xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="${ns}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><bookViews><workbookView activeTab="0"/></bookViews><sheets>${sheets.map((sheet, i) => `<sheet name="${sheet.name}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets><calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>`);
  zip.file('xl/_rels/workbook.xml.rels', `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`);
  zip.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>');
  zip.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>');
  return zip.generateAsync({ type: output === 'blob' ? 'blob' : 'uint8array', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', compression: 'DEFLATE' });
}
