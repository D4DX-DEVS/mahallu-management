import type { CellValue, DataValidation, Worksheet } from 'exceljs';
import { MAX_FILE_ROWS } from './csvImport.ts';
import type { ColumnSpec, Sheet } from './csvImport.ts';

/*
 * The Excel side of the import: writing the template a Mahallu fills in, and reading the filled file back.
 * exceljs is large, so it is loaded only when one of the two is used.
 */
const loadExcel = async () => (await import('exceljs')).default;

/** exceljs can put one rule on a whole range, but its types only know the one-cell form. */
type RangeValidations = Worksheet & { dataValidations: { add: (range: string, rule: DataValidation) => void } };

const LISTS_SHEET = 'Lists';
const HEADER_FILL = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F6F54' } } as const;
const BOLD = { name: 'Calibri', size: 11, bold: true };
const HEADER_FONT = { ...BOLD, color: { argb: 'FFFFFFFF' } };

/**
 * A workbook with three sheets: the empty table to fill in (first, named `sheetName`), what each column takes, and
 * the lists behind the dropdowns. No sample record is put in the table, because it would be imported.
 */
export async function buildTemplate(sheetName: string, columns: ColumnSpec[]): Promise<ArrayBuffer> {
  const ExcelJS = await loadExcel();
  const workbook = new ExcelJS.Workbook();
  const shown = columns.filter((c) => !c.notInTemplate);

  const table = workbook.addWorksheet(sheetName, { views: [{ state: 'frozen', ySplit: 1 }] });
  const guide = workbook.addWorksheet('How to fill');
  const lists = workbook.addWorksheet(LISTS_SHEET);

  let listCount = 0;
  shown.forEach((column, i) => {
    const sheetColumn = table.getColumn(i + 1);
    const title = `${column.label}${column.required ? ' *' : ''}`;
    sheetColumn.width = Math.max(16, title.length + 4);
    // Text, so Excel leaves "12/345" and 05-02-1992 as typed instead of turning them into its own dates.
    sheetColumn.numFmt = '@';
    const header = table.getCell(1, i + 1);
    header.value = title;
    header.font = HEADER_FONT;
    header.fill = HEADER_FILL;

    if (!column.choices?.length) return;
    listCount += 1;
    const list = lists.getColumn(listCount);
    list.values = [column.label, ...column.choices];
    list.width = Math.max(18, ...column.choices.map((c) => Math.min(60, c.length + 2)));
    lists.getCell(1, listCount).font = BOLD;
    (table as RangeValidations).dataValidations.add(`${sheetColumn.letter}2:${sheetColumn.letter}${MAX_FILE_ROWS + 1}`, {
      type: 'list',
      allowBlank: true,
      formulae: [`${LISTS_SHEET}!$${list.letter}$2:$${list.letter}$${column.choices.length + 1}`],
      showErrorMessage: !column.freeText,
      errorTitle: 'Not in the list',
      error: `Choose the ${column.label} from the dropdown.`,
    });
  });

  guide.addRow([`Fill in the "${sheetName}" sheet, one record per row. Leave the header row as it is.`]);
  guide.addRow(['Columns marked * are required. Leave the others blank when you do not know the value.']);
  guide.addRow([`One file can hold up to ${MAX_FILE_ROWS.toLocaleString('en-IN')} records.`]);
  guide.addRow([]);
  guide.addRow(['Column', 'Required', 'What to enter', 'Example']);
  guide.getRow(5).eachCell((cell) => {
    cell.font = HEADER_FONT;
    cell.fill = HEADER_FILL;
  });
  shown.forEach((column) => {
    const choose = column.choices?.length
      ? column.freeText ? 'Choose from the dropdown or type your own.' : 'Choose from the dropdown.'
      : '';
    guide.addRow([
      column.label,
      column.required ? 'Yes' : 'No',
      [column.hint, choose].filter(Boolean).join(' '),
      column.example ?? column.choices?.[0] ?? '',
    ]);
  });
  [30, 10, 70, 30].forEach((width, i) => { guide.getColumn(i + 1).width = width; });

  return workbook.xlsx.writeBuffer() as unknown as Promise<ArrayBuffer>;
}

/** What a cell shows, as text. A real Excel date becomes 'YYYY-MM-DD'. */
const cellText = (value: CellValue | undefined): string => {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? '' : value.toISOString().slice(0, 10);
  if (typeof value !== 'object') return String(value).trim();
  if ('richText' in value) return value.richText.map((part) => part.text).join('').trim();
  if ('formula' in value || 'sharedFormula' in value) return cellText(value.result as CellValue);
  if ('text' in value) return cellText(value.text as CellValue);
  return '';
};

/** The cells of `sheetName` (or of the first sheet, for a file not made from the template). Blank rows are skipped. */
export async function readExcel(data: ArrayBuffer, sheetName: string): Promise<Sheet> {
  const ExcelJS = await loadExcel();
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(data);
  const sheet = workbook.getWorksheet(sheetName) ?? workbook.worksheets[0];

  const cellsOf = (row: number): string[] => {
    const source = sheet.getRow(row);
    return Array.from({ length: source.cellCount }, (_, i) => cellText(source.getCell(i + 1).value));
  };
  const records: Sheet['records'] = [];
  for (let row = 2; row <= sheet.rowCount; row += 1) {
    const cells = cellsOf(row);
    if (cells.some(Boolean)) records.push({ row, cells });
  }
  return { header: cellsOf(1), records };
}
