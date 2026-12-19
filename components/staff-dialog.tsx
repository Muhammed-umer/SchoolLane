'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { X } from 'lucide-react';
import { roleLabel, type Person, type Role, type Snapshot } from '../lib/model';
import { supabase } from '../lib/supabase';

export type StaffSelection = { kind: 'account' | 'class' | 'crew'; id: string };
const staffRoles = ['teacher', 'driver', 'attendant'] as const;
type StaffRole = (typeof staffRoles)[number];

export default function StaffDialog({
  selection,
  data,
  onClose,
  onSaved,
}: {
  selection: StaffSelection;
  data: Snapshot;
  onClose: () => void;
  onSaved: (next?: Snapshot) => Promise<void>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const person = data.people.find((item) => item.id === selection.id);
  const schoolClass = data.classes.find((item) => item.id === selection.id);
  const trip = data.trips.find((item) => item.id === selection.id);
  const title =
    selection.kind === 'account'
      ? 'Manage staff access'
      : selection.kind === 'class'
        ? 'Assign class teacher'
        : 'Assign trip crew';

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  function picker(name: string, role: Role, initial: string | null | undefined) {
    return (
      <label>
        {roleLabel[role]}
        <select name={name} defaultValue={initial ?? ''}>
          <option value="">Unassigned</option>
          {data.people
            .filter((member) => member.role === role && (!member.disabled_at || member.id === initial))
            .map((member) => (
              <option key={member.id} value={member.id}>
                {member.name}
                {member.disabled_at ? ' (access suspended)' : ''}
              </option>
            ))}
        </select>
      </label>
    );
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const values = new FormData(event.currentTarget);
    const read = (name: string) => String(values.get(name) ?? '') || null;
    setBusy(true);
    setError('');
    try {
      if (!supabase) throw new Error('Supabase is unavailable.');
      if (selection.kind === 'account' && person) {
        const role = read('role') as StaffRole;
        const enabled = read('access') === 'enabled';
        const result = await supabase.rpc('manage_staff_account', {
          target_staff: person.id,
          next_role: role,
          enable_access: enabled,
        });
        if (result.error) throw result.error;
        await onSaved();
      } else if (selection.kind === 'class' && schoolClass) {
        const teacher = read('teacher');
        const result = await supabase.rpc('set_class_teacher', {
          target_class: schoolClass.id,
          teacher,
        });
        if (result.error) throw result.error;
        await onSaved();
      } else if (selection.kind === 'crew' && trip) {
        const driver = read('driver');
        const attendant = read('attendant');
        const result = await supabase.rpc('set_trip_crew', {
          target_trip: trip.id,
          driver,
          attendant,
        });
        if (result.error) throw result.error;
        await onSaved();
      }
      onClose();
    } catch (issue) {
      setError(
        typeof issue === 'object' && issue && 'message' in issue
          ? String(issue.message)
          : 'Changes could not be saved.',
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <dialog
      ref={dialog}
      className="edit-dialog"
      aria-labelledby="staff-edit-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
    >
      <div className="dialog-heading">
        <h2 id="staff-edit-title">{title}</h2>
        <button
          type="button"
          className="icon-button"
          aria-label="Close"
          disabled={busy}
          onClick={onClose}
        >
          <X size={19} />
        </button>
      </div>
      <form className="form-stack" onSubmit={(event) => void save(event)}>
        {selection.kind === 'account' && person && (
          <>
            <p>{person.name}</p>
            <label>
              Staff role
              <select name="role" defaultValue={person.role}>
                {staffRoles.map((role) => (
                  <option value={role} key={role}>
                    {roleLabel[role]}
                  </option>
                ))}
              </select>
            </label>
            <label>
              App access
              <select name="access" defaultValue={person.disabled_at ? 'suspended' : 'enabled'}>
                <option value="enabled">Enabled</option>
                <option value="suspended">Suspended</option>
              </select>
            </label>
            <small>
              Suspension takes effect immediately. Existing class and trip assignments stay visible for
              reassignment.
            </small>
          </>
        )}
        {selection.kind === 'class' && schoolClass && (
          <>
            <p>{schoolClass.name}</p>
            {picker('teacher', 'teacher', schoolClass.teacher_id)}
          </>
        )}
        {selection.kind === 'crew' && trip && (
          <>
            <p>{trip.label}</p>
            {picker('driver', 'driver', trip.driver_id)}
            {picker('attendant', 'attendant', trip.attendant_id)}
          </>
        )}
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <div className="dialog-actions">
          <button type="button" className="secondary-button" disabled={busy} onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="primary-button" disabled={busy}>
            {busy ? 'Saving…' : 'Save'}
          </button>
        </div>
      </form>
    </dialog>
  );
}
