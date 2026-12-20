'use client';

import { useEffect, useState } from 'react';
import { Bell, MapPin, ShieldCheck } from 'lucide-react';

type State = 'granted' | 'prompt' | 'denied' | 'unsupported';
const laterKey = 'clickfieldai-permissions-later';

function pushSupported() {
  return (
    !!process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY &&
    'Notification' in window &&
    'serviceWorker' in navigator &&
    'PushManager' in window
  );
}

async function locationState(): Promise<State> {
  if (!window.isSecureContext || !navigator.geolocation) return 'unsupported';
  try {
    const status = await navigator.permissions.query({ name: 'geolocation' });
    return status.state;
  } catch {
    return 'prompt';
  }
}

// Asks for notifications (everyone) and location (drivers and attendants) when
// the app opens. Browsers only show their permission prompt after a tap, so the
// card offers one "Allow" button instead of prompting on load.
export default function PermissionPrompt({
  needsLocation,
  onEnablePush,
}: {
  needsLocation: boolean;
  onEnablePush: () => Promise<void>;
}) {
  const [push, setPush] = useState<State>('unsupported');
  const [location, setLocation] = useState<State>('unsupported');
  const [hidden, setHidden] = useState(true);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    void (async () => {
      const notice: State = !pushSupported()
        ? 'unsupported'
        : Notification.permission === 'default'
          ? 'prompt'
          : Notification.permission;
      const place = needsLocation ? await locationState() : 'unsupported';
      if (!active) return;
      setPush(notice);
      setLocation(place);
      setHidden(sessionStorage.getItem(laterKey) === '1');
      // Already allowed but this device has no push subscription yet (new phone, cleared data).
      if (notice === 'granted') {
        const registration = await navigator.serviceWorker.getRegistration();
        if (active && !(await registration?.pushManager.getSubscription())) await onEnablePush();
      }
    })();
    return () => {
      active = false;
    };
    // onEnablePush changes identity on every render; checking once per sign-in is enough.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [needsLocation]);

  const askPush = push === 'prompt';
  const askLocation = needsLocation && location === 'prompt';
  const blocked = [push === 'denied' && 'notifications', needsLocation && location === 'denied' && 'location'].filter(
    Boolean,
  ) as string[];
  if (hidden || (!askPush && !askLocation && !blocked.length)) return null;

  async function allow() {
    setBusy(true);
    // Notifications first: their prompt must start straight from the tap.
    if (askPush) {
      await onEnablePush();
      setPush(Notification.permission === 'default' ? 'prompt' : Notification.permission);
    }
    if (askLocation) {
      await new Promise<void>((done) =>
        navigator.geolocation.getCurrentPosition(
          () => {
            setLocation('granted');
            done();
          },
          (issue) => {
            setLocation(issue.code === issue.PERMISSION_DENIED ? 'denied' : 'granted');
            done();
          },
          { enableHighAccuracy: true, timeout: 10000 },
        ),
      );
    }
    setBusy(false);
  }

  function later() {
    sessionStorage.setItem(laterKey, '1');
    setHidden(true);
  }

  return (
    <aside className="permission-card" role="dialog" aria-labelledby="permission-title">
      <div className="permission-head">
        <span className="permission-icon">
          <ShieldCheck size={20} />
        </span>
        <h2 id="permission-title">
          {askPush || askLocation ? 'Allow ClickfieldAI to keep you updated' : 'Some permissions are blocked'}
        </h2>
      </div>
      <ul>
        {(askPush || push === 'denied') && (
          <li>
            <Bell size={16} />
            <span>
              <strong>Notifications</strong>
              {needsLocation
                ? 'Trip changes, cancellations and group messages.'
                : 'Bus departed, approaching your stop, boarded and dropped off.'}
            </span>
          </li>
        )}
        {needsLocation && (askLocation || location === 'denied') && (
          <li>
            <MapPin size={16} />
            <span>
              <strong>Location</strong>
              Shares the bus position with parents while your trip is running. Needed for the live map
              and arrival alerts.
            </span>
          </li>
        )}
      </ul>
      {!!blocked.length && (
        <p className="permission-blocked">
          {blocked.join(' and ')} {blocked.length > 1 ? 'are' : 'is'} blocked. Open your browser’s site
          settings for ClickfieldAI (the icon left of the address) and allow {blocked.length > 1 ? 'them' : 'it'}.
        </p>
      )}
      <div className="permission-actions">
        {(askPush || askLocation) && (
          <button className="primary-button" disabled={busy} onClick={() => void allow()}>
            {busy ? 'Waiting for your answer…' : 'Allow'}
          </button>
        )}
        <button className="secondary-button" disabled={busy} onClick={later}>
          {askPush || askLocation ? 'Not now' : 'Close'}
        </button>
      </div>
    </aside>
  );
}
