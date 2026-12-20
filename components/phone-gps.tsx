'use client';

import { useEffect, useState } from 'react';
import { Navigation } from 'lucide-react';
import { supabase } from '../lib/supabase';

export default function PhoneGps({
  tripId,
  vehicleId,
  autoStart = true,
}: {
  tripId: string;
  vehicleId: string;
  // Off for demo crew accounts, so a phone's real location does not fight the simulator.
  autoStart?: boolean;
}) {
  const [enabled, setEnabled] = useState(false);
  const [status, setStatus] = useState('');

  // Start sharing straight away when location is already allowed, so the bus
  // shows on the map without the crew remembering to tap the button.
  useEffect(() => {
    if (!autoStart || !window.isSecureContext || !navigator.geolocation || !navigator.permissions) return;
    let active = true;
    navigator.permissions
      .query({ name: 'geolocation' })
      .then((result) => {
        if (active && result.state === 'granted') setEnabled(true);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [autoStart]);

  useEffect(() => {
    const client = supabase;
    if (!enabled || !client) return;

    let active = true;
    let pending = false;
    function capture() {
      if (!active || pending || document.hidden) return;
      pending = true;
      navigator.geolocation.getCurrentPosition(
        async (position) => {
          if (!active || document.hidden) {
            pending = false;
            return;
          }
          try {
            const { data: session } = await client!.auth.getSession();
            const response = await fetch('/api/gps/phone', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${session.session?.access_token ?? ''}`,
              },
              body: JSON.stringify({
                tripId,
                vehicleId,
                lat: position.coords.latitude,
                lng: position.coords.longitude,
                recordedAt: new Date(position.timestamp).toISOString(),
              }),
            });
            const result = await response.json().catch(() => ({}));
            if (!active) return;
            if (response.status === 409) {
              setStatus('Your trip assignment changed. Refresh the trip before sharing again.');
              setEnabled(false);
            } else if (!response.ok) {
              setStatus('GPS update failed. The app will retry while this screen is open.');
            } else if (result.accepted) {
              setStatus('Location sent at ' + new Date(position.timestamp).toLocaleTimeString() + '.');
            } else {
              setStatus('Waiting for a newer GPS reading.');
            }
          } catch {
            if (active) setStatus('GPS update failed. The app will retry while this screen is open.');
          } finally {
            pending = false;
          }
        },
        (issue) => {
          pending = false;
          if (!active) return;
          if (issue.code === issue.PERMISSION_DENIED) {
            setStatus('Allow location access in your browser settings and try again.');
            setEnabled(false);
          } else {
            setStatus('Could not get a location fix. The app will retry automatically.');
          }
        },
        { enableHighAccuracy: true, timeout: 8000, maximumAge: 0 },
      );
    }

    function onVisibility() {
      if (document.hidden) setStatus('GPS sharing is paused while this page is hidden.');
      else capture();
    }

    capture();
    const timer = window.setInterval(capture, 12000);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      active = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [enabled, tripId, vehicleId]);

  function toggle() {
    if (enabled) {
      setEnabled(false);
      setStatus('GPS sharing stopped.');
    } else if (!window.isSecureContext || !navigator.geolocation) {
      setStatus('Phone GPS requires HTTPS and a browser with location access.');
    } else {
      setStatus('Waiting for your phone’s location…');
      setEnabled(true);
    }
  }

  return (
    <div className="trip-actions">
      <button type="button" className="secondary-button" onClick={toggle} aria-pressed={enabled}>
        <Navigation size={16} /> {enabled ? 'Stop phone GPS' : 'Share phone GPS'}
      </button>
      <small role="status">
        {status || 'Set this up while parked and keep Live fleet open during the trip.'}
      </small>
    </div>
  );
}
