import { useState } from 'react';
import { FiDownload, FiUpload } from 'react-icons/fi';
import Alert from '@/components/ui/Alert';
import Button from '@/components/ui/Button';
import Modal from '@/components/ui/Modal';
import { useAuthStore } from '@/store/authStore';
import { toast } from '@/store/toastStore';
import { errorMessage, pluralise } from '@/utils/errors';
import { downloadBlob } from '@/utils/exportUtils';
import { getTenantId } from '@/utils/tenantHelper';
import { MAX_FILE_ROWS, PartialImportError, importInBatches, parseCsv, parseSheet } from '@/utils/csvImport';
import type { ColumnSpec, ParseResult, RowError, SendRows } from '@/utils/csvImport';
import { buildTemplate, readExcel } from '@/utils/excelFile';

const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const MAX_FILE_BYTES = 10 * 1024 * 1024;
/** Fixing a hundred rows and uploading again beats scrolling through thousands of lines. */
const MAX_ERRORS_SHOWN = 100;

const COPY = {
  families: { sheet: 'Families', one: 'family', page: 'Families' },
  members: { sheet: 'Members', one: 'member', page: 'Members' },
};

interface ExcelImportProps {
  entity: keyof typeof COPY;
  /** The template's columns with the Mahallu's current lists; null when there is nothing to fill in yet. */
  loadColumns: (tenantId: string) => Promise<ColumnSpec[] | null>;
  /** Rules that need more than one cell. */
  checkRows?: (rows: Record<string, string>[]) => RowError[];
  /** Something the admin should know before saving, worked out from the file's rows. */
  notice?: (rows: Record<string, string>[], columns: ColumnSpec[]) => string | undefined;
  /** Sends one batch. `fileRows` is every row of the file, for what must be decided over all of them. */
  onImport: (...args: [...Parameters<SendRows>, fileRows: Record<string, string>[]]) => ReturnType<SendRows>;
  onImported: () => void;
}

/**
 * The two bulk-add buttons of a list page: "Import template" downloads the Excel sheet to fill in, "Upload Excel"
 * uploads the filled sheet. For the Mahallu admin and the super admin, as the API requires.
 */
export default function ExcelImport({ entity, loadColumns, checkRows, notice, onImport, onImported }: ExcelImportProps) {
  const { user, currentTenantId, isSuperAdmin } = useAuthStore();
  const copy = COPY[entity];
  const [loading, setLoading] = useState<'template' | 'upload' | null>(null);
  const [columns, setColumns] = useState<ColumnSpec[] | null>(null);
  const [parsed, setParsed] = useState<ParseResult | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [reading, setReading] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);
  const [result, setResult] = useState('');

  if (!isSuperAdmin && user?.role !== 'mahall') return null;

  const withColumns = async (action: 'template' | 'upload', run: (loaded: ColumnSpec[]) => Promise<void> | void) => {
    const tenantId = getTenantId(user, currentTenantId);
    if (!tenantId) {
      toast.error('Please select a Mahallu from the top menu first.');
      return;
    }
    try {
      setLoading(action);
      const loaded = await loadColumns(tenantId);
      if (loaded) await run(loaded);
    } catch (err) {
      toast.error(errorMessage(err, { action: action === 'template' ? 'download the template' : 'open the upload' }));
    } finally {
      setLoading(null);
    }
  };

  const downloadTemplate = () =>
    withColumns('template', async (loaded) => {
      const file = await buildTemplate(copy.sheet, loaded);
      downloadBlob(new Blob([file], { type: XLSX_TYPE }), `${entity}-template.xlsx`);
    });

  const clearFile = () => {
    setParsed(null);
    setErrors([]);
    setResult('');
  };

  const openUpload = () =>
    withColumns('upload', (loaded) => {
      clearFile();
      setColumns(loaded);
    });

  const saving = progress !== null;
  const close = () => {
    if (!saving) setColumns(null);
  };

  const sheetRow = (from: ParseResult, { row, message }: RowError) => `Row ${from.rowNumbers[row - 1]}: ${message}`;

  const readFile = async (file: File) => {
    clearFile();
    if (file.size > MAX_FILE_BYTES) {
      setErrors(['That file is too large. Please split it into files under 10 MB.']);
      return;
    }
    try {
      setReading(true);
      const read = /\.csv$/i.test(file.name)
        ? parseCsv(await file.text(), columns!, MAX_FILE_ROWS)
        : parseSheet(await readExcel(await file.arrayBuffer(), copy.sheet), columns!, MAX_FILE_ROWS);
      setParsed(read);
      setErrors([...read.errors, ...(checkRows?.(read.rows) ?? []).map((e) => sheetRow(read, e))]);
    } catch {
      setErrors(["We couldn't read that file. Please use the template, saved as an Excel workbook (.xlsx)."]);
    } finally {
      setReading(false);
    }
  };

  const save = async () => {
    if (!parsed) return;
    const total = parsed.rows.length;
    try {
      setProgress('Checking…');
      setErrors([]);
      const { imported, signInsFailed, rowErrors } = await importInBatches(
        parsed.rows,
        (batch, options) => onImport(batch, options, parsed.rows),
        (saved) => setProgress(`Saving ${saved} of ${total}…`)
      );
      if (rowErrors.length > 0) {
        setErrors(rowErrors.map((e) => sheetRow(parsed, e)));
        return;
      }
      setParsed(null);
      setResult(
        `${pluralise(imported, copy.one)} added.` +
          (signInsFailed > 0
            ? ` ${pluralise(signInsFailed, 'family head')} did not get a sign-in: open the member, choose Edit and save again.`
            : '')
      );
      onImported();
    } catch (err) {
      if (err instanceof PartialImportError) {
        // Uploading the same file again would add the saved rows twice.
        setParsed(null);
        setErrors([
          `Saving stopped after ${pluralise(err.saved, copy.one)}, up to row ${parsed.rowNumbers[err.saved - 1]} of your file. ` +
            `Check the ${copy.page} list, delete the saved rows from the file, and upload the rest.`,
        ]);
        onImported();
      } else {
        setErrors([errorMessage(err, { action: `add these ${entity}` })]);
      }
    } finally {
      setProgress(null);
    }
  };

  const ready = parsed !== null && parsed.rows.length > 0 && errors.length === 0;
  const noticeText = ready ? notice?.(parsed.rows, columns ?? []) : undefined;

  return (
    <>
      <Button variant="outline" icon={<FiDownload />} collapseLabel isLoading={loading === 'template'} onClick={downloadTemplate}>
        Import template
      </Button>
      <Button variant="outline" icon={<FiUpload />} collapseLabel isLoading={loading === 'upload'} onClick={openUpload}>
        Upload Excel
      </Button>

      <Modal
        isOpen={columns !== null}
        onClose={close}
        disableBackdropClose={saving}
        title="Upload Excel"
        description={`Upload the filled template to add all your ${entity} at once.`}
        footer={
          <>
            <Button variant="outline" onClick={close} disabled={saving}>
              Close
            </Button>
            <Button icon={<FiUpload />} onClick={save} disabled={!ready} isLoading={saving} loadingText={progress ?? undefined}>
              {ready ? `Add ${pluralise(parsed.rows.length, copy.one)}` : `Add ${entity}`}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <p className="text-sm text-muted-foreground">
            Use the Excel sheet from <b className="font-medium text-foreground">Import template</b>. Up to{' '}
            {MAX_FILE_ROWS.toLocaleString('en-IN')} rows per file. Nothing is added until every row is correct.
          </p>

          <input
            aria-label="Choose the filled Excel file"
            type="file"
            accept=".xlsx,.csv"
            disabled={saving || reading}
            className="block w-full text-sm file:mr-3 file:rounded-lg file:border-0 file:bg-primary/10 file:px-3 file:py-2 file:text-primary"
            // Cleared first, so that choosing the same file again, once corrected, is noticed.
            onClick={(event) => { event.currentTarget.value = ''; }}
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void readFile(file);
            }}
          />

          {(reading || ready) && (
            <p className="text-sm font-medium text-foreground" role="status">
              {reading ? 'Reading the file…' : `${pluralise(parsed!.rows.length, copy.one)} found`}
            </p>
          )}

          {noticeText && <Alert variant="info">{noticeText}</Alert>}

          {parsed && parsed.unknownColumns.length > 0 && (
            <Alert variant="warning" title="These columns will not be added">
              {parsed.unknownColumns.join(', ')}. Their headings are not in the template.
            </Alert>
          )}

          {errors.length > 0 && (
            <Alert variant="error" title="Correct the file and choose it again">
              <ul className="max-h-60 space-y-1 overflow-y-auto">
                {errors.slice(0, MAX_ERRORS_SHOWN).map((error, i) => (
                  <li key={i}>{error}</li>
                ))}
                {errors.length > MAX_ERRORS_SHOWN && <li>+{errors.length - MAX_ERRORS_SHOWN} more</li>}
              </ul>
            </Alert>
          )}

          {result && <Alert variant="success">{result}</Alert>}
        </div>
      </Modal>
    </>
  );
}
