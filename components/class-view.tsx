'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { BusFront, GraduationCap, Link2, Mail, Plus, UserPlus, UsersRound, X } from 'lucide-react';
import { authorizedPost, failureText } from '../lib/api';
import type { Snapshot } from '../lib/model';

type Parent = { student_id: string; name: string; email: string; state: string };
type Unlinked = { id: string; name: string; email: string; setup_complete: boolean };
type Details = { teacher: { name: string; email: string } | null; parents: Parent[]; unlinked: Unlinked[] };
type UploadReply = {
  results: { error?: string; created?: boolean; parents: { email: string; result: string; message?: string }[] }[];
};

const stateText: Record<string, string> = {
  active: 'Signed in',
  invited: 'Invited',
  pending: 'Email queued',
  processing: 'Sending',
  sent: 'Email sent',
  needs_review: 'Email failed',
  suspended: 'Suspended',
};

// Everything about one class in one place: its teacher, how many students ride each bus, and a
// table of students with their bus, stop and parents. Missing parents (and parent accounts with
// no child) can be added right here, one at a time.
export default function ClassView({
  classId,
  data,
  manager,
  canEdit,
  onClose,
  onSaved,
}: {
  classId: string;
  data: Snapshot;
  manager: boolean;
  canEdit: boolean;
  onClose: () => void;
  onSaved: (next?: Snapshot, message?: string) => Promise<void>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [details, setDetails] = useState<Details | null>(null);
  const [loadError, setLoadError] = useState('');
  const [filter, setFilter] = useState<'all' | 'missing' | string>('all');
  const [adding, setAdding] = useState(''); // student id whose "add parent" form is open
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error?: boolean } | null>(null);
  const schoolClass = data.classes.find((item) => item.id === classId);

  const load = useCallback(async () => {
    try {
      setDetails(await authorizedPost('/api/classes/details', { classId }));
      setLoadError('');
    } catch (failure) {
      setLoadError(failureText(failure, 'The class could not be loaded.'));
    }
  }, [classId]);

  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  if (!schoolClass) return null;

  const students = data.students
    .filter((student) => student.class_id === classId)
    .sort(
      (a, b) =>
        (Number.parseInt(a.roll_number ?? '', 10) || Infinity) - (Number.parseInt(b.roll_number ?? '', 10) || Infinity) ||
        a.name.localeCompare(b.name),
    );
  // A student's regular bus and pickup stop come from the weekly schedules they are on.
  const rides = (studentId: string) =>
    data.schedule_riders
      .filter((rider) => rider.student_id === studentId)
      .map((rider) => {
        const plan = data.schedules.find((item) => item.id === rider.schedule_id);
        const route = data.routes.find((item) => item.id === plan?.route_id);
        return {
          bus: data.vehicles.find((item) => item.id === plan?.vehicle_id),
          stop: route?.stops.find((stop) => stop.id === rider.pickup_stop_id)?.name,
          plan: plan?.label,
        };
      });
  const parentsOf = (studentId: string) => details?.parents.filter((item) => item.student_id === studentId) ?? [];
  const busCounts = new Map<string, { label: string; count: number }>();
  let noBus = 0;
  for (const student of students) {
    const buses = [...new Map(rides(student.id).filter((ride) => ride.bus).map((ride) => [ride.bus!.id, ride.bus!])).values()];
    if (!buses.length) noBus++;
    for (const bus of buses) busCounts.set(bus.id, { label: bus.label, count: (busCounts.get(bus.id)?.count ?? 0) + 1 });
  }
  const missing = details ? students.filter((student) => !parentsOf(student.id).length).length : 0;
  const shown = students.filter((student) =>
    filter === 'all'
      ? true
      : filter === 'missing'
        ? details && !parentsOf(student.id).length
        : filter === 'none'
          ? !rides(student.id).some((ride) => ride.bus)
          : rides(student.id).some((ride) => ride.bus?.id === filter),
  );

  // Adds a student and/or a parent through the same endpoint the Excel upload uses.
  async function save(row: { studentName: string; rollNumber?: string; parentName?: string; email?: string }) {
    setBusy(true);
    setNotice(null);
    try {
      const reply: UploadReply = await authorizedPost('/api/invitations/parents', {
        classId,
        rows: [
          {
            studentName: row.studentName,
            rollNumber: row.rollNumber ?? '',
            parentName: row.parentName ?? '',
            emails: row.email ? [row.email] : [],
          },
        ],
      });
      const entry = reply.results[0];
      const parent = entry?.parents[0];
      if (entry?.error || parent?.result === 'error') throw new Error(entry?.error ?? parent?.message);
      const text = [
        entry?.created ? `${row.studentName} added to ${schoolClass!.name}.` : '',
        parent?.result === 'linked'
          ? `${row.email} linked to ${row.studentName}.`
          : parent?.result === 'queued'
            ? `Invitation email queued for ${row.email}.`
            : parent
              ? `${row.email} was already invited in the last 24 hours; the child is linked when they sign in.`
              : '',
      ]
        .filter(Boolean)
        .join(' ');
      setNotice({ text: text || 'Saved.' });
      setAdding('');
      await Promise.all([load(), onSaved(undefined, text || 'Saved.')]);
      return true;
    } catch (failure) {
      setNotice({ text: failureText(failure, 'Could not save.'), error: true });
      return false;
    } finally {
      setBusy(false);
    }
  }

  function addParent(event: FormEvent<HTMLFormElement>, studentName: string, rollNumber: string) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void save({
      studentName,
      rollNumber,
      parentName: String(form.get('parentName') ?? '').trim(),
      email: String(form.get('email') ?? '').trim().toLowerCase(),
    });
  }

  async function addStudent(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const element = event.currentTarget;
    const form = new FormData(element);
    const done = await save({
      studentName: String(form.get('studentName') ?? '').trim(),
      rollNumber: String(form.get('rollNumber') ?? '').trim(),
      parentName: String(form.get('parentName') ?? '').trim(),
      email: String(form.get('email') ?? '').trim().toLowerCase(),
    });
    if (done) element.reset();
  }

  return (
    <dialog
      ref={dialog}
      className="edit-dialog class-view"
      aria-labelledby="class-view-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
    >
      <div className="dialog-heading">
        <h2 id="class-view-title">
          <GraduationCap size={20} /> {schoolClass.name}
        </h2>
        <button className="icon-button" disabled={busy} aria-label="Close" onClick={onClose}>
          <X size={21} />
        </button>
      </div>

      <div className="class-summary">
        <div>
          <small>Class teacher</small>
          <strong>{details ? (details.teacher?.name ?? 'Not assigned') : '…'}</strong>
          {details?.teacher?.email && <span>{details.teacher.email}</span>}
        </div>
        <div>
          <small>Students</small>
          <strong>{students.length}</strong>
        </div>
        <div>
          <small>With a parent</small>
          <strong>{details ? students.length - missing : '…'}</strong>
          {details && missing > 0 && <span className="warn">{missing} missing</span>}
        </div>
      </div>

      <div className="class-filters" role="group" aria-label="Show">
        <button className={filter === 'all' ? 'bus-chip active' : 'bus-chip'} onClick={() => setFilter('all')}>
          <UsersRound size={13} /> All {students.length}
        </button>
        {[...busCounts.entries()]
          .sort((a, b) => a[1].label.localeCompare(b[1].label))
          .map(([id, bus]) => (
            <button key={id} className={filter === id ? 'bus-chip active' : 'bus-chip'} onClick={() => setFilter(id)}>
              <BusFront size={13} /> {bus.label} · {bus.count}
            </button>
          ))}
        {noBus > 0 && (
          <button className={filter === 'none' ? 'bus-chip active' : 'bus-chip'} onClick={() => setFilter('none')}>
            No bus · {noBus}
          </button>
        )}
        {missing > 0 && (
          <button
            className={filter === 'missing' ? 'bus-chip active' : 'bus-chip warn'}
            onClick={() => setFilter('missing')}
          >
            Missing parent · {missing}
          </button>
        )}
      </div>

      {loadError && (
        <p className="form-error" role="alert">
          {loadError}
        </p>
      )}
      {notice && (
        <p className={notice.error ? 'form-error' : 'form-notice'} role={notice.error ? 'alert' : 'status'}>
          {notice.text}
        </p>
      )}

      <div className="class-table">
        <table>
          <thead>
            <tr>
              <th>Roll</th>
              <th>Student</th>
              <th>Bus · pickup stop</th>
              <th>Parents</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((student) => {
              const parents = parentsOf(student.id);
              const ride = rides(student.id).filter((item) => item.bus);
              return (
                <tr key={student.id} className={details && !parents.length ? 'missing' : ''}>
                  <td>{student.roll_number || '—'}</td>
                  <td>
                    <strong>{student.name}</strong>
                  </td>
                  <td>
                    {ride.length
                      ? ride.map((item, index) => (
                          <span key={index} className="class-ride">
                            {item.bus!.label}
                            {item.stop ? ` · ${item.stop}` : ''}
                          </span>
                        ))
                      : <span className="muted">No bus</span>}
                  </td>
                  <td>
                    {!details ? (
                      <span className="muted">Loading…</span>
                    ) : (
                      <>
                        {parents.map((parent) => (
                          <span key={parent.email} className="class-parent">
                            <strong>{parent.name || parent.email.split('@')[0]}</strong>
                            <small>
                              {parent.email} · <em className={`parent-state ${parent.state}`}>{stateText[parent.state] ?? parent.state}</em>
                            </small>
                          </span>
                        ))}
                        {!parents.length && <span className="warn">No parent</span>}
                        {canEdit && parents.length < 2 && adding !== student.id && (
                          <button className="plain-button" disabled={busy} onClick={() => setAdding(student.id)}>
                            <Plus size={13} /> {parents.length ? 'Add second parent' : 'Add parent'}
                          </button>
                        )}
                        {adding === student.id && (
                          <form
                            className="inline-parent"
                            onSubmit={(event) => addParent(event, student.name, student.roll_number ?? '')}
                          >
                            <input name="parentName" placeholder="Parent name" maxLength={100} aria-label="Parent name" />
                            <input
                              name="email"
                              type="email"
                              required
                              placeholder="Parent email"
                              maxLength={254}
                              aria-label="Parent email"
                            />
                            <button className="primary-button" disabled={busy}>
                              {busy ? 'Saving…' : 'Invite'}
                            </button>
                            <button type="button" className="plain-button" onClick={() => setAdding('')} disabled={busy}>
                              Cancel
                            </button>
                          </form>
                        )}
                      </>
                    )}
                  </td>
                </tr>
              );
            })}
            {!shown.length && (
              <tr>
                <td colSpan={4} className="muted">
                  {students.length ? 'No students match this filter.' : 'No students in this class yet.'}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {canEdit && (
        <form className="add-student" onSubmit={(event) => void addStudent(event)}>
          <div className="add-student-head">
            <span className="add-student-icon">
              <UserPlus size={17} />
            </span>
            <div>
              <h3>Add a student</h3>
              <p>Adds a new student to {schoolClass?.name ?? 'this class'}. Parent details are optional.</p>
            </div>
          </div>
          <div className="add-student-grid">
            <fieldset>
              <legend>Student</legend>
              <label className="grow">
                <span>
                  Student name <b aria-hidden="true">*</b>
                </span>
                <input name="studentName" required maxLength={100} placeholder="e.g. Riya Sharma" autoComplete="off" />
              </label>
              <label className="narrow">
                Roll no.
                <input name="rollNumber" maxLength={20} placeholder="e.g. 21" autoComplete="off" />
              </label>
            </fieldset>
            <fieldset>
              <legend>
                Parent <small>optional</small>
              </legend>
              <label className="grow">
                Parent name
                <input name="parentName" maxLength={100} placeholder="e.g. Meena Sharma" autoComplete="off" />
              </label>
              <label className="grow">
                Parent email
                <input name="email" type="email" maxLength={254} placeholder="parent@example.com" autoComplete="off" />
              </label>
            </fieldset>
          </div>
          <div className="add-student-foot">
            <p className="form-hint">
              With an email, the parent gets an invitation with a one-time code. To put the student on a bus, use
              Add student to schedule on Routes &amp; stops.
            </p>
            <button className="primary-button" disabled={busy}>
              <Plus size={15} /> {busy ? 'Saving…' : 'Add student'}
            </button>
          </div>
        </form>
      )}

      {manager && !!details?.unlinked.length && (
        <section className="unlinked-parents">
          <h3>
            <Link2 size={16} /> Parent accounts with no child linked <span>{details.unlinked.length}</span>
          </h3>
          {details.unlinked.map((parent) => (
            <form
              key={parent.id}
              className="unlinked-row"
              onSubmit={(event) => {
                event.preventDefault();
                const student = students.find(
                  (item) => item.id === new FormData(event.currentTarget).get('student'),
                );
                if (student)
                  void save({
                    studentName: student.name,
                    rollNumber: student.roll_number ?? '',
                    parentName: parent.name,
                    email: parent.email,
                  });
              }}
            >
              <span>
                <Mail size={14} /> <strong>{parent.name}</strong> <small>{parent.email}</small>
              </span>
              <select name="student" required aria-label={`Child of ${parent.name}`} defaultValue="">
                <option value="">Link to a student in {schoolClass.name}…</option>
                {students.map((student) => (
                  <option key={student.id} value={student.id}>
                    {student.roll_number ? `${student.roll_number}. ` : ''}
                    {student.name}
                  </option>
                ))}
              </select>
              <button className="secondary-button" disabled={busy || !students.length}>
                Link
              </button>
            </form>
          ))}
        </section>
      )}

      <div className="dialog-actions">
        <button className="secondary-button" type="button" onClick={onClose} disabled={busy}>
          Close
        </button>
      </div>
    </dialog>
  );
}
