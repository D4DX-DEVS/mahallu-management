import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import {
  IMPORT_BATCH_SIZE,
  MAX_FILE_ROWS,
  PartialImportError,
  importInBatches,
  parseCsv,
  parseSheet,
} from '../src/utils/csvImport.ts';
import { buildTemplate, readExcel } from '../src/utils/excelFile.ts';
import { familyImportColumns, gradesInFile, newGradesNotice } from '../src/features/families/familyImport.ts';
import { checkMemberRows, memberImportColumns } from '../src/features/members/memberImport.ts';

const FAMILIES = [
  { id: 'id-1', mahallId: 'FID1', houseName: 'Al-Hamd House' },
  { id: 'id-2', mahallId: 'FID2', houseName: 'Baith' },
  { id: 'id-3', mahallId: 'FID3', houseName: 'Baith' },
  { id: 'id-4', houseName: 'Old House' }, // from before Family IDs
];
const familyColumns = familyImportColumns({ varisangyaGrades: [{ name: 'Grade A', amount: 100 }], areaOptions: ['North', 'South'] });
const memberColumns = memberImportColumns(FAMILIES);

/** Fills the downloaded template the way a person does (cells by heading), saves it and reads it back. */
const roundTrip = async (sheetName: string, columns: typeof familyColumns, records: Array<Record<string, unknown> | null>) => {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(await buildTemplate(sheetName, columns));
  const sheet = workbook.getWorksheet(sheetName)!;
  const headings = (sheet.getRow(1).values as string[]).slice(1);
  records.forEach((record, i) =>
    Object.entries(record ?? {}).forEach(([label, value]) => {
      const at = headings.findIndex((h) => h.replace(' *', '') === label);
      assert.ok(at >= 0, `the template has a "${label}" column`);
      sheet.getCell(i + 2, at + 1).value = value as ExcelJS.CellValue;
    })
  );
  const file = (await workbook.xlsx.writeBuffer()) as unknown as ArrayBuffer;
  return parseSheet(await readExcel(file, sheetName), columns, MAX_FILE_ROWS);
};

const MEMBER = {
  Family: 'FID1 | Al-Hamd House', 'Full Name': 'Ahmed Ali', 'Name in Malayalam': 'അഹമ്മദ് അലി',
  'Date of Birth': '25-02-1992', Phone: '9876543210', Gender: 'Male',
};

describe('the Excel template', () => {
  test('opens on an empty table with every form field, required ones marked, and dropdowns from the lists sheet', async () => {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(await buildTemplate('Members', memberColumns));
    assert.deepEqual(workbook.worksheets.map((s) => s.name), ['Members', 'How to fill', 'Lists']);
    const [table, , lists] = workbook.worksheets;
    assert.equal(table.actualRowCount, 1, 'no sample record that would be imported');
    assert.equal(table.getCell('A1').value, 'Family *');
    assert.equal(table.getCell('B1').value, 'Family Head');
    const rule = table.getCell('A2').dataValidation;
    assert.equal(rule.type, 'list');
    assert.deepEqual(rule.formulae, ['Lists!$A$2:$A$5']);
    assert.equal(lists.getCell('A2').value, 'FID1 | Al-Hamd House');
    assert.ok(table.getCell(`A${MAX_FILE_ROWS + 1}`).dataValidation, 'the dropdown reaches the last allowed row');
  });

  test('an untouched template is refused as empty', async () => {
    assert.deepEqual((await roundTrip('Families', familyColumns, [])).errors, ['File needs a header row and at least one data row']);
  });

  test('columns kept only for older CSV files are not offered, but are still read', async () => {
    await assert.rejects(roundTrip('Families', familyColumns, [{ 'Family Head': 'X' }]));
    const csv = parseCsv('houseName,familyHead,varisangyaGrade\nBaith,Ahmed,Grade A\n', familyColumns);
    assert.deepEqual(csv.rows, [{ houseName: 'Baith', familyHead: 'Ahmed', varisangyaGrade: 'Grade A' }]);
  });
});

describe('reading a filled template', () => {
  test('families: labels become stored values, in any case; blank rows are skipped and rows keep their Excel number', async () => {
    const result = await roundTrip('Families', familyColumns, [
      { 'House Name': 'Al-Hamd House', 'House No.': '12/345', 'Contact No.': 9876543210, 'Ward Number': 7, Area: 'north', 'Varisangya Grade': 'Grade A', 'Housing Type': 'Own house', 'Economic Status': 'Needs assistance' },
      null,
      { 'House Name': 'Baith' },
    ]);
    assert.deepEqual(result.errors, []);
    assert.deepEqual(result.rows, [
      { houseName: 'Al-Hamd House', houseNo: '12/345', varisangyaGrade: 'Grade A', contactNo: '9876543210', wardNumber: '7', area: 'North', economicStatus: 'needs_assistance', housingType: 'own' },
      { houseName: 'Baith' },
    ]);
    assert.deepEqual(result.rowNumbers, [2, 4]);
  });

  test('families: a value outside a list, and a missing house name, are refused with the Excel row', async () => {
    const { errors } = await roundTrip('Families', familyColumns, [{ 'House Name': 'A', Area: 'East' }, { 'Contact No.': '9876543210' }]);
    assert.deepEqual(errors, [
      'Row 2: Area "East" is not in the list. Choose one from the dropdown.',
      'Row 3: missing required field(s) House Name',
    ]);
  });

  test('families: a list the Mahallu has not set up yet takes any text', () => {
    const columns = familyImportColumns({ areaOptions: [], varisangyaGrades: [] });
    assert.deepEqual(parseCsv('House Name,Area\nBaith,East\n', columns).rows, [{ houseName: 'Baith', area: 'East' }]);
  });

  test('families: a grade the Mahallu has not set up is kept as typed, and announced once before saving', async () => {
    const { rows, errors } = await roundTrip('Families', familyColumns, [
      { 'House Name': 'A', 'Varisangya Grade': 'Grade 10' },
      { 'House Name': 'B', 'Varisangya Grade': 'grade a', 'Contact No.': '+971 50 123 4567' },
      { 'House Name': 'C', 'Varisangya Grade': 'Grade 2' },
      { 'House Name': 'D', 'Varisangya Grade': 'grade  2' },
      { 'House Name': 'D2', 'Varisangya Grade': 'Grade  E' },
      { 'House Name': 'E' },
    ]);
    assert.deepEqual(errors, []);
    assert.deepEqual(rows.map((r) => r.varisangyaGrade), ['Grade 10', 'Grade A', 'Grade 2', 'grade  2', 'Grade  E', undefined]);
    assert.equal(rows[1].contactNo, '+971501234567');
    assert.deepEqual(gradesInFile(rows), ['Grade 2', 'Grade 10', 'Grade A', 'Grade E']);
    assert.match(newGradesNotice(rows, familyColumns)!, /^New varisangya grades: Grade 2, Grade 10, Grade E\. /);
    assert.equal(newGradesNotice(rows.slice(1, 2), familyColumns), undefined);
  });

  test('members: the family is found by dropdown text, Family ID or a unique house name', async () => {
    const result = await roundTrip('Members', memberColumns, [
      MEMBER,
      { ...MEMBER, Family: 'fid2' },
      { ...MEMBER, Family: 'al-hamd house' },
      { ...MEMBER, Family: 'Old House' },
    ]);
    assert.deepEqual(result.errors, []);
    assert.deepEqual(result.rows.map((r) => r.familyId), ['id-1', 'id-2', 'id-1', 'id-4']);

    const bad = await roundTrip('Members', memberColumns, [{ ...MEMBER, Family: 'Baith' }, { ...MEMBER, Family: 'FID99' }]);
    assert.match(bad.errors[0], /^Row 2: More than one family is called "Baith"/);
    assert.match(bad.errors[1], /^Row 3: Family "FID99" was not found/);
  });

  test('members: a date of birth may be typed, a real Excel date, or the day number a pasted date leaves', async () => {
    const dates = ['25-02-1992', '25/02/1992', new Date(Date.UTC(1992, 1, 25)), '33659'];
    const result = await roundTrip('Members', memberColumns, dates.map((d) => ({ ...MEMBER, 'Date of Birth': d })));
    assert.deepEqual(result.errors, []);
    assert.deepEqual(result.rows.map((r) => r.dateOfBirth), dates.map(() => '1992-02-25'));
    const year = await roundTrip('Members', memberColumns, [{ ...MEMBER, 'Date of Birth': 1992 }]);
    assert.match(year.errors[0], /must be a real date/, 'a year alone is not a date');
  });

  test('members: formulas, links and rich text are read as what they show', async () => {
    const result = await roundTrip('Members', memberColumns, [
      { ...MEMBER, 'Full Name': { richText: [{ text: 'Ahmed ' }, { text: 'Ali' }] }, Occupation: { formula: '"Tea"&"cher"', result: 'Teacher' }, Skills: { text: 'driving', hyperlink: 'https://example.com' } },
    ]);
    assert.deepEqual(result.errors, []);
    assert.equal(result.rows[0].name, 'Ahmed Ali');
    assert.equal(result.rows[0].occupation, 'Teacher');
    assert.equal(result.rows[0].skills, 'driving');
  });

  test('members: Yes/No and qualification', async () => {
    const { rows, errors } = await roundTrip('Members', memberColumns, [
      { ...MEMBER, 'Family Head': 'Yes', Orphan: 'no', Qualification: 'sslc' },
      { ...MEMBER, Qualification: 'B.Tech' },
      { ...MEMBER, 'Family Head': 'Maybe' },
    ]);
    assert.deepEqual([rows[0].isFamilyHead, rows[0].isOrphan, rows[0].education], ['true', 'false', 'SSLC']);
    assert.equal(rows[1].education, 'B.Tech', 'a qualification outside the list may be typed');
    assert.deepEqual(errors, ['Row 4: Family Head "Maybe" is not in the list. Choose one from the dropdown.']);
  });

  test('a heading the template does not have is reported, not dropped silently', () => {
    assert.deepEqual(parseCsv('House Name,Hose No\nBaith,12\n', familyColumns).unknownColumns, ['Hose No']);
  });
});

describe('rules across member rows', () => {
  const row = (over: Record<string, string>) => ({ familyId: 'id-1', name: 'Ahmed', phone: '1', ...over });
  test('one head per family, one phone per head, and "Other" needs its text', () => {
    const errors = checkMemberRows([
      row({ isFamilyHead: 'true' }),
      row({ isFamilyHead: 'true', name: 'Second', phone: '2' }),
      row({ isFamilyHead: 'true', familyId: 'id-2', name: 'Third' }),
      row({ relationship: 'other' }),
      row({ name: 'Child' }),
    ]);
    assert.deepEqual(errors.map((e) => e.row), [2, 3, 4]);
    assert.match(errors[0].message, /already has a head in the file \(Ahmed\)/);
    assert.match(errors[1].message, /Ahmed is also a family head with this phone number/);
  });
});

describe('importInBatches', () => {
  const rows = Array.from({ length: IMPORT_BATCH_SIZE * 2 + 5 }, (_, i) => ({ name: String(i) }));
  const refused = (row: number) => ({ response: { status: 400, data: { errors: [{ row, message: 'Please enter a name.' }] } } });

  test('checks every batch before saving any, then saves them all in order', async () => {
    const calls: string[] = [];
    const seen: number[] = [];
    const result = await importInBatches(rows, async (batch, { dryRun }) => {
      calls.push(`${dryRun ? 'check' : 'save'} ${batch[0].name}+${batch.length}`);
      return { imported: dryRun ? 0 : batch.length, signInsFailed: dryRun ? 0 : 1 };
    }, (n) => seen.push(n));
    assert.deepEqual(calls, ['check 0+100', 'check 100+100', 'check 200+5', 'save 0+100', 'save 100+100', 'save 200+5']);
    assert.deepEqual(result, { imported: 205, signInsFailed: 3, rowErrors: [] });
    assert.deepEqual(seen, [100, 200, 205]);
  });

  test('row errors of every batch come back counted over the whole file, and nothing is saved', async () => {
    let saves = 0;
    const result = await importInBatches(rows, async (batch, { dryRun }) => {
      if (!dryRun) saves += 1;
      if (batch[0].name !== '0') throw refused(3);
      return { imported: 0 };
    });
    assert.deepEqual(result.rowErrors.map((e) => e.row), [103, 203]);
    assert.equal(saves, 0);
  });

  test('a failure after some batches were saved says how many; before any, it is the plain error', async () => {
    const failAt = (n: string) => async (batch: Record<string, string>[], { dryRun }: { dryRun: boolean }) => {
      if (!dryRun && batch[0].name === n) throw new Error('network');
      return { imported: dryRun ? 0 : batch.length };
    };
    await assert.rejects(importInBatches(rows, failAt('100')), (e) => e instanceof PartialImportError && e.saved === 100);
    await assert.rejects(importInBatches(rows, failAt('0')), /network/);
  });
});
