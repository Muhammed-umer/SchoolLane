'use client';

import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { Download, FileSpreadsheet, X } from 'lucide-react';
import { authorizedPost, failureText } from '../lib/api';
import type { Snapshot } from '../lib/model';
import { parseCsv } from '../lib/roster';
import { emailPattern } from '../lib/validation';

type Role = 'teacher' | 'driver' | 'attendant';
type Row = { line: number; name: string; email: string; role: Role | null; problem?: string };
type Outcome = { line: number; name: string; ok: boolean; message: string };

const template =
  'Name,Email,Role\n' +
  'Priya Raman,priya.raman@example.com,Teacher\n' +
  'Murugan K,murugan.k@example.com,Driver\n' +
  'Selvi P,selvi.p@example.com,Attender\n';
const roleNames: Record<Role, string> = { teacher: 'Teacher', driver: 'Driver', attendant: 'Attender' };
const key = (value: unknown) => String(value ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');

// Words schools use for each role.
function roleOf(value: string): Role | null {
  const word = key(value);
  if (/teacher|staff|faculty|classteacher/.test(word)) return 'teacher';
  if (/driver/.test(word)) return 'driver';
  if (/attend|conductor|helper|caretaker|aaya|aya|escort|nanny/.test(word)) return 'attendant';
  return null;
}

function toRows(table: unknown[][], known: Set<string>): { rows: Row[]; missing?: string } {
  const headerIndex = table.findIndex((row) => row.some((cell) => key(cell).includes('email')));
  if (headerIndex < 0) return { rows: [], missing: 'Add a header row with Name, Email and Role columns.' };
  const header = table[headerIndex].map(key);
  const email = header.findIndex((name) => name.includes('email'));
  const name = header.findIndex((cell) => cell === 'name' || cell.includes('fullname') || cell.includes('staffname') || (cell.includes('name') && !cell.includes('email')));
  const role = header.findIndex((cell) => cell.includes('role') || cell.includes('designation') || cell.includes('position') || cell.includes('type'));
  if (name < 0) return { rows: [], missing: 'Add a “Name” column.' };
  if (role < 0) return { rows: [], missing: 'Add a “Role” column (Teacher, Driver or Attender).' };
  const cell = (row: unknown[], index: number) => String(row[index] ?? '').trim();
  const seen = new Set<string>();
  const rows = table
    .slice(headerIndex + 1)
    .map((row, offset): Row | null => {
      const parsed: Row = {
        line: headerIndex + offset + 2,
        name: cell(row, name).replace(/\s+/g, ' '),
        email: cell(row, email).toLowerCase(),
        role: roleOf(cell(row, role)),
      };
      if (!parsed.name && !parsed.email) return null;
      if (!parsed.name) parsed.problem = 'Name is missing';
      else if (parsed.name.length > 100) parsed.problem = 'Name is too long';
      else if (!emailPattern.test(parsed.email)) parsed.problem = parsed.email ? 'Email is not valid' : 'Email is missing';
      else if (!parsed.role) parsed.problem = `Role “${cell(row, role) || 'empty'}” is not Teacher, Driver or Attender`;
      else if (seen.has(parsed.email)) parsed.problem = 'This email appears twice in the file';
      else if (known.has(parsed.email)) parsed.problem = 'Already invited or on the staff list';
      seen.add(parsed.email);
      return parsed;
    })
    .filter((row): row is Row => row !== null);
  return { rows };
}

export default function StaffUpload({
  data,
  onClose,
  onSaved,
}: {
  data: Snapshot;
  onClose: () => void;
  onSaved: (next?: Snapshot, message?: string) => Promise<void>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [fileName, setFileName] = useState('');
  const [rows, setRows] = useState<Row[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [results, setResults] = useState<Outcome[] | null>(null);
  const valid = rows.filter((row) => !row.problem);
  // Emails already in the school (invitations; profile emails are not in the snapshot).
  const known = new Set((data.staff_invitations ?? []).map((item) => item.email.toLowerCase()));

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  async function choose(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    setError('');
    setResults(null);
    setRows([]);
    setFileName(file?.name ?? '');
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) return setError('Choose a file smaller than 2 MB.');
    try {
      let table: unknown[][];
      if (/\.xlsx$/i.test(file.name)) {
        const { readSheet } = await import('read-excel-file/browser');
        table = (await readSheet(file)) as unknown[][];
      } else if (/\.(csv|txt)$/i.test(file.name)) {
        table = parseCsv((await file.text()).replace(/^\uFEFF/, ''));
      } else {
        return setError('Upload an Excel (.xlsx) or CSV file. Older .xls files: use Save As → .xlsx first.');
      }
      const parsed = toRows(table, known);
      if (parsed.missing) setError(parsed.missing);
      else if (!parsed.rows.length) setError('The file has no staff rows below the header.');
      else if (parsed.rows.length > 200) setError('Upload at most 200 staff at a time.');
      else setRows(parsed.rows);
    } catch {
      setError('The file could not be read. Check that it is a valid Excel or CSV file.');
    }
  }

  // One invitation at a time, through the same queue as Invite staff.
  async function submit() {
    if (busy || !valid.length) return;
    setBusy(true);
    setError('');
    const outcomes: Outcome[] = [];
    for (const [index, row] of valid.entries()) {
      setProgress(index + 1);
      try {
        await authorizedPost('/api/invitations/staff', { name: row.name, email: row.email, role: row.role });
        outcomes.push({ line: row.line, name: row.name, ok: true, message: `${roleNames[row.role!]} invited` });
      } catch (failure) {
        outcomes.push({ line: row.line, name: row.name, ok: false, message: failureText(failure, 'Could not invite') });
      }
    }
    setResults(outcomes);
    setBusy(false);
    const sent = outcomes.filter((item) => item.ok).length;
    await onSaved(undefined, `${sent} staff invitation${sent === 1 ? '' : 's'} queued.`);
  }

  return (
    <dialog
      ref={dialog}
      className="edit-dialog roster-dialog"
      aria-labelledby="staff-upload-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
    >
      <div className="dialog-heading">
        <h2 id="staff-upload-title">Upload staff</h2>
        <button className="icon-button" disabled={busy} aria-label="Close" onClick={onClose}>
          <X size={21} />
        </button>
      </div>
      <div className="form-stack">
        <p className="form-hint">
          Upload an Excel or CSV file with <strong>Name</strong>, <strong>Email</strong> and <strong>Role</strong>{' '}
          columns. Role can be Teacher, Driver or Attender (Conductor and Helper also work). Each person gets an
          email with a one-time code to set their password, the same as Invite staff.
        </p>
        <a
          className="secondary-button template-link"
          href={`data:text/csv;charset=utf-8,${encodeURIComponent(template)}`}
          download="schoollane-staff-template.csv"
        >
          <Download size={15} /> Download template
        </a>
        <label className="file-picker">
          <FileSpreadsheet size={18} />
          <span>{fileName || 'Choose Excel or CSV file'}</span>
          <input
            type="file"
            accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            onChange={(event) => void choose(event)}
            disabled={busy}
          />
        </label>

        {!!rows.length && !results && (
          <>
            <p className="form-hint">
              {valid.length} of {rows.length} rows ready
              {rows.length - valid.length ? ` · ${rows.length - valid.length} will be skipped` : ''}.
            </p>
            <div className="roster-preview">
              <table>
                <thead>
                  <tr>
                    <th>Row</th>
                    <th>Name</th>
                    <th>Email</th>
                    <th>Role</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.line} className={row.problem ? 'invalid' : ''}>
                      <td>{row.line}</td>
                      <td>
                        {row.name || '—'}
                        {row.problem && <small className="row-problem">{row.problem}</small>}
                      </td>
                      <td>{row.email || '—'}</td>
                      <td>{row.role ? roleNames[row.role] : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
        {busy && (
          <p className="form-hint" role="status">
            Inviting {progress} of {valid.length}…
          </p>
        )}
        {results && (
          <div className="roster-results" role="status">
            <p>
              <strong>{results.filter((item) => item.ok).length}</strong> invited ·{' '}
              <strong>{results.filter((item) => !item.ok).length}</strong> not invited
            </p>
            <p className="form-hint">Emails are sent within a few minutes. People appear under Staff → Invitations.</p>
            {results.some((item) => !item.ok) && (
              <ul>
                {results
                  .filter((item) => !item.ok)
                  .map((item) => (
                    <li key={item.line}>
                      Row {item.line} ({item.name}): {item.message}
                    </li>
                  ))}
              </ul>
            )}
          </div>
        )}
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <div className="dialog-actions">
          <button className="secondary-button" type="button" onClick={onClose} disabled={busy}>
            {results ? 'Done' : 'Cancel'}
          </button>
          {!results && (
            <button className="primary-button" onClick={() => void submit()} disabled={busy || !valid.length}>
              {busy ? 'Inviting…' : `Invite ${valid.length} staff`}
            </button>
          )}
        </div>
      </div>
    </dialog>
  );
}
