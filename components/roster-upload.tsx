'use client';

import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { Download, FileSpreadsheet, X } from 'lucide-react';
import { parseCsv, template, toRows, type ParsedRow } from '../lib/roster';
import type { SchoolClass, Snapshot } from '../lib/model';
import { supabase } from '../lib/supabase';

type Outcome = { email: string; result: string; message?: string };
type Result = { row: number; student: string; created?: boolean; error?: string; parents: Outcome[] };
type Summary = { queued: number; linked: number; recent: number; studentsAdded: number; errors: number };

export default function RosterUpload({
  classes,
  initialClass,
  data,
  onClose,
  onSaved,
}: {
  classes: SchoolClass[];
  initialClass?: string;
  data: Snapshot;
  onClose: () => void;
  onSaved: (next?: Snapshot, message?: string) => Promise<void>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [classId, setClassId] = useState(initialClass ?? classes[0]?.id ?? '');
  const [fileName, setFileName] = useState('');
  const [rows, setRows] = useState<ParsedRow[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<{ results: Result[]; summary: Summary } | null>(null);
  const valid = rows.filter((row) => !row.problem);
  const existing = new Set(
    data.students.filter((student) => student.class_id === classId).map((student) => student.name.toLowerCase()),
  );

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
    if (file.size > 2 * 1024 * 1024) {
      setError('Choose a file smaller than 2 MB.');
      return;
    }
    try {
      let table: unknown[][];
      if (/\.xlsx$/i.test(file.name)) {
        const { readSheet } = await import('read-excel-file/browser');
        table = (await readSheet(file)) as unknown[][];
      } else if (/\.(csv|txt)$/i.test(file.name)) {
        table = parseCsv((await file.text()).replace(/^\uFEFF/, ''));
      } else {
        setError('Upload an Excel (.xlsx) or CSV file. Older .xls files: use Save As → .xlsx first.');
        return;
      }
      const parsed = toRows(table);
      if (parsed.missing) setError(parsed.missing);
      else if (!parsed.rows.length) setError('The file has no student rows below the header.');
      else if (parsed.rows.length > 300) setError('Upload at most 300 rows at a time.');
      else setRows(parsed.rows);
    } catch {
      setError('The file could not be read. Check that it is a valid Excel or CSV file.');
    }
  }

  async function submit() {
    if (busy || !valid.length || !classId || !supabase) return;
    setBusy(true);
    setError('');
    try {
      const { data: session } = await supabase.auth.getSession();
      const response = await fetch('/api/invitations/parents', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.session?.access_token}`,
        },
        body: JSON.stringify({
          classId,
          rows: valid.map(({ studentName, rollNumber, parentName, emails }) => ({
            studentName,
            rollNumber,
            parentName,
            emails,
          })),
        }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error ?? 'The upload failed.');
      setResults(body);
      const { queued, linked, studentsAdded } = body.summary as Summary;
      await onSaved(
        undefined,
        `${queued} invitation emails queued, ${linked} parents linked, ${studentsAdded} students added.`,
      );
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'The upload failed.');
    } finally {
      setBusy(false);
    }
  }

  const problems = results?.results.filter(
    (entry) => entry.error || entry.parents.some((parent) => parent.result === 'error'),
  );

  return (
    <dialog
      ref={dialog}
      className="edit-dialog roster-dialog"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
      aria-labelledby="roster-title"
    >
      <div className="dialog-heading">
        <h2 id="roster-title">Upload students & parents</h2>
        <button className="icon-button" disabled={busy} aria-label="Close" onClick={onClose}>
          <X size={21} />
        </button>
      </div>
      <div className="form-stack">
        <p className="form-hint">
          Upload an Excel or CSV file with a <strong>Student name</strong> column and optionally{' '}
          <strong>Roll number</strong>, <strong>Parent name</strong>, <strong>Parent email</strong> and a second
          parent email. Students are matched by roll number or name, and new students are added to the class. Leave
          the parent email empty to add only the student. Each new parent gets an email with a one-time code.
        </p>
        <a
          className="secondary-button template-link"
          href={`data:text/csv;charset=utf-8,${encodeURIComponent(template)}`}
          download="clickfieldai-students-parents-template.csv"
        >
          <Download size={15} /> Download template
        </a>
        <label>
          Class
          <select
            value={classId}
            onChange={(event) => {
              setClassId(event.target.value);
              setResults(null);
            }}
            disabled={busy}
          >
            {classes.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
        </label>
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
                    <th>Student</th>
                    <th>Roll</th>
                    <th>Parent email</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.line} className={row.problem ? 'invalid' : ''}>
                      <td>{row.line}</td>
                      <td>
                        {row.studentName || '—'}
                        {!row.problem && !existing.has(row.studentName.toLowerCase()) && (
                          <small> · new</small>
                        )}
                        {row.problem && <small className="row-problem">{row.problem}</small>}
                      </td>
                      <td>{row.rollNumber || '—'}</td>
                      <td>{row.emails.join(', ') || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}

        {results && (
          <div className="roster-results" role="status">
            <p>
              <strong>{results.summary.queued}</strong> invitation emails queued ·{' '}
              <strong>{results.summary.linked}</strong> existing parents linked ·{' '}
              <strong>{results.summary.studentsAdded}</strong> students added
              {results.summary.recent ? ` · ${results.summary.recent} already invited in the last 24 hours` : ''}
            </p>
            <p className="form-hint">Emails are sent within a few minutes.</p>
            {!!problems?.length && (
              <ul>
                {problems.map((entry) => (
                  <li key={entry.row}>
                    Row {entry.row} ({entry.student || 'no name'}):{' '}
                    {entry.error ??
                      entry.parents
                        .filter((parent) => parent.result === 'error')
                        .map((parent) => `${parent.email}: ${parent.message}`)
                        .join('; ')}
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
              {busy ? 'Uploading…' : `Save ${valid.length} row${valid.length === 1 ? '' : 's'}`}
            </button>
          )}
        </div>
      </div>
    </dialog>
  );
}
