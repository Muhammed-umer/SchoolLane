'use client';

import { useEffect, useRef, useState } from 'react';
import { Link2, LocateFixed, MapPin, Minus, Plus, Search } from 'lucide-react';
import { coordinatesFrom, isShortMapsLink, type LatLng } from '../lib/maps-link';
import type { Stop } from '../lib/model';
import { supabase } from '../lib/supabase';
import { useMapGestures } from './map-gestures';

const tileSize = 256;

function project(point: LatLng, zoom: number) {
  const scale = tileSize * 2 ** zoom;
  const radian = (Math.max(-85, Math.min(85, point.lat)) * Math.PI) / 180;
  return {
    x: ((point.lng + 180) / 360) * scale,
    y: ((1 - Math.asinh(Math.tan(radian)) / Math.PI) / 2) * scale,
  };
}

function unproject(x: number, y: number, zoom: number): LatLng {
  const scale = tileSize * 2 ** zoom;
  const lng = (x / scale) * 360 - 180;
  const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / scale))) * 180) / Math.PI;
  return { lat: Number(lat.toFixed(6)), lng: Number((((lng + 540) % 360) - 180).toFixed(6)) };
}

type Place = { name: string; lat: number; lng: number };

// Choose a stop location four ways: tap the map, search an address, use this
// phone's GPS, or paste a Google Maps link. The result fills the lat/lng fields.
export default function StopPicker({
  nearby,
  colors = {},
  initial,
}: {
  nearby: Stop[];
  // An existing stop's location, when editing it.
  initial?: LatLng;
  // Route colour by route id, so existing stops show in their bus's colour.
  colors?: Record<string, string>;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const press = useRef<{ x: number; y: number; cx: number; cy: number; moved: boolean } | null>(null);
  const start = initial
    ? initial
    : nearby.length > 0
      ? {
          lat: nearby.reduce((sum, stop) => sum + stop.lat, 0) / nearby.length,
          lng: nearby.reduce((sum, stop) => sum + stop.lng, 0) / nearby.length,
        }
      : null;
  const firstZoom = initial ? 16 : start ? 14 : 4;
  const [zoom, setZoom] = useState(firstZoom);
  const [center, setCenter] = useState(() => project(start ?? { lat: 20.5937, lng: 78.9629 }, firstZoom));
  const [width, setWidth] = useState(480);
  const height = 240;
  const [point, setPoint] = useState<LatLng | null>(initial ?? null);
  const [lat, setLat] = useState(initial ? String(initial.lat) : '');
  const [lng, setLng] = useState(initial ? String(initial.lng) : '');
  const [query, setQuery] = useState('');
  const [places, setPlaces] = useState<Place[]>([]);
  const [link, setLink] = useState('');
  const [busy, setBusy] = useState('');
  const [status, setStatus] = useState('');

  useEffect(() => {
    const element = panel.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  function choose(next: LatLng, focusZoom?: number, message?: string) {
    setPoint(next);
    setLat(String(next.lat));
    setLng(String(next.lng));
    const level = focusZoom ?? zoom;
    if (focusZoom) setZoom(level);
    setCenter(project(next, level));
    setStatus(message ?? '');
  }

  // Pinch or wheel zoom: one level around the fingers or cursor, keeping that spot in place.
  const view = useRef({ zoom, center, width });
  view.current = { zoom, center, width };
  const gestures = useMapGestures(
    panel,
    (step, x, y) => {
      const { zoom: level, center: middle, width: across } = view.current;
      const next = Math.max(3, Math.min(19, level + step));
      if (next === level) return;
      const factor = 2 ** (next - level);
      const worldX = middle.x - across / 2 + x;
      const worldY = middle.y - height / 2 + y;
      setZoom(next);
      setCenter({ x: worldX * factor - x + across / 2, y: worldY * factor - y + height / 2 });
    },
    () => {
      press.current = null;
    },
  );

  function changeZoom(level: number) {
    const next = Math.max(3, Math.min(19, level));
    const middle = unproject(center.x, center.y, zoom);
    setZoom(next);
    setCenter(project(middle, next));
  }

  async function search() {
    const text = query.trim();
    if (text.length < 3) return;
    const fromLink = coordinatesFrom(text);
    if (fromLink) {
      choose(fromLink, 17, 'Location set from the coordinates you typed.');
      return;
    }
    setBusy('search');
    setStatus('');
    try {
      const url = new URL('https://nominatim.openstreetmap.org/search');
      url.search = new URLSearchParams({ format: 'jsonv2', limit: '5', q: text }).toString();
      const response = await fetch(url, { headers: { 'Accept-Language': navigator.language || 'en' } });
      const found = (await response.json()) as { display_name: string; lat: string; lon: string }[];
      setPlaces(found.map((item) => ({ name: item.display_name, lat: Number(item.lat), lng: Number(item.lon) })));
      if (!found.length) setStatus('No places found. Try a nearby landmark, area or street name.');
    } catch {
      setStatus('Search is unavailable right now. Tap the map or paste a Google Maps link instead.');
    } finally {
      setBusy('');
    }
  }

  function here() {
    if (!window.isSecureContext || !navigator.geolocation) {
      setStatus('Location needs HTTPS and a browser with location access.');
      return;
    }
    setBusy('here');
    setStatus('Finding your location…');
    navigator.geolocation.getCurrentPosition(
      (position) => {
        setBusy('');
        choose(
          { lat: Number(position.coords.latitude.toFixed(6)), lng: Number(position.coords.longitude.toFixed(6)) },
          17,
          `Location set from this device (accurate to about ${Math.round(position.coords.accuracy)} m).`,
        );
      },
      (issue) => {
        setBusy('');
        setStatus(
          issue.code === issue.PERMISSION_DENIED
            ? 'Location is blocked. Allow it in your browser’s site settings.'
            : 'Could not get a location fix. Try again near a window or outdoors.',
        );
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 },
    );
  }

  async function fromGoogle() {
    const text = link.trim();
    if (!text) return;
    const direct = coordinatesFrom(text);
    if (direct) {
      choose(direct, 17, 'Location set from the Google Maps link.');
      return;
    }
    if (!isShortMapsLink(text)) {
      setStatus('That link has no location in it. In Google Maps, tap the place, then Share, then Copy link.');
      return;
    }
    setBusy('link');
    setStatus('Reading the link…');
    try {
      const { data: session } = await supabase!.auth.getSession();
      const response = await fetch('/api/maps/resolve', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.session?.access_token}`,
        },
        body: JSON.stringify({ url: text }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      choose(result, 17, 'Location set from the Google Maps link.');
    } catch (failure) {
      setStatus(failure instanceof Error && failure.message ? failure.message : 'The link could not be read.');
    } finally {
      setBusy('');
    }
  }

  function typed(nextLat: string, nextLng: string) {
    setLat(nextLat);
    setLng(nextLng);
    const value = { lat: Number(nextLat), lng: Number(nextLng) };
    if (nextLat && nextLng && Math.abs(value.lat) <= 85 && Math.abs(value.lng) <= 180) {
      setPoint(value);
      setCenter(project(value, zoom));
    }
  }

  const origin = { x: center.x - width / 2, y: center.y - height / 2 };
  const tileSource =
    process.env.NEXT_PUBLIC_MAP_TILE_URL?.trim() || 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
  const tiles = [];
  const count = 2 ** zoom;
  for (let row = Math.floor(origin.y / tileSize); row <= Math.floor((origin.y + height) / tileSize); row++) {
    if (row < 0 || row >= count) continue;
    for (let col = Math.floor(origin.x / tileSize); col <= Math.floor((origin.x + width) / tileSize); col++) {
      const tileX = ((col % count) + count) % count;
      tiles.push({
        key: `${zoom}/${col}/${row}`,
        url: tileSource.replace('{z}', String(zoom)).replace('{x}', String(tileX)).replace('{y}', String(row)),
        left: col * tileSize - origin.x,
        top: row * tileSize - origin.y,
      });
    }
  }
  const pin = point && project(point, zoom);

  return (
    <div className="stop-picker">
      <div className="picker-row">
        <input
          type="search"
          value={query}
          placeholder="Search a place or address"
          aria-label="Search a place or address"
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              void search();
            }
          }}
        />
        <button type="button" className="secondary-button" disabled={busy === 'search'} onClick={() => void search()}>
          <Search size={15} /> {busy === 'search' ? 'Searching…' : 'Search'}
        </button>
      </div>
      {!!places.length && (
        <ul className="picker-results">
          {places.map((place) => (
            <li key={`${place.lat},${place.lng}`}>
              <button
                type="button"
                onClick={() => {
                  setPlaces([]);
                  choose(place, 17, 'Pin placed on the search result. Tap the map to fine-tune it.');
                }}
              >
                <MapPin size={14} /> {place.name}
              </button>
            </li>
          ))}
        </ul>
      )}

      <div
        ref={panel}
        className="picker-map"
        style={{ height }}
        onPointerDown={(event) => {
          if (gestures.active() || (event.target as HTMLElement).closest('button')) return;
          press.current = { x: event.clientX, y: event.clientY, cx: center.x, cy: center.y, moved: false };
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerMove={(event) => {
          const start = press.current;
          if (!start) return;
          const dx = event.clientX - start.x;
          const dy = event.clientY - start.y;
          if (Math.abs(dx) + Math.abs(dy) > 6) start.moved = true;
          if (start.moved) setCenter({ x: start.cx - dx, y: start.cy - dy });
        }}
        onPointerUp={(event) => {
          const start = press.current;
          press.current = null;
          if (!start || start.moved) return;
          const box = event.currentTarget.getBoundingClientRect();
          choose(unproject(origin.x + event.clientX - box.left, origin.y + event.clientY - box.top, zoom));
        }}
        onPointerCancel={() => {
          press.current = null;
        }}
      >
        <div className="map-tiles" aria-hidden="true">
          {tiles.map((tile) => (
            <img key={tile.key} src={tile.url} alt="" draggable="false" style={{ left: tile.left, top: tile.top }} />
          ))}
        </div>
        {nearby.map((stop) => {
          const at = project(stop, zoom);
          return (
            <span
              key={stop.id}
              className="picker-stop"
              title={`${stop.sequence}. ${stop.name}`}
              style={{ left: at.x - origin.x, top: at.y - origin.y, background: colors[stop.route_id] }}
            >
              {stop.sequence}
            </span>
          );
        })}
        {pin && (
          <span className="picker-pin" style={{ left: pin.x - origin.x, top: pin.y - origin.y }} aria-hidden="true">
            <MapPin size={30} />
          </span>
        )}
        {!pin && <p className="picker-hint">Tap the map where the bus stops</p>}
        <div className="map-controls">
          <button type="button" aria-label="Zoom in" onClick={() => changeZoom(zoom + 1)}>
            <Plus size={16} />
          </button>
          <button type="button" aria-label="Zoom out" onClick={() => changeZoom(zoom - 1)}>
            <Minus size={16} />
          </button>
        </div>
        <div className="map-attribution">
          ©{' '}
          <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">
            OpenStreetMap
          </a>
        </div>
      </div>

      <div className="picker-row">
        <button type="button" className="secondary-button" disabled={busy === 'here'} onClick={here}>
          <LocateFixed size={15} /> {busy === 'here' ? 'Locating…' : 'Use my location'}
        </button>
      </div>
      <div className="picker-row">
        <input
          type="url"
          value={link}
          placeholder="Paste a Google Maps link"
          aria-label="Paste a Google Maps link"
          onChange={(event) => setLink(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              void fromGoogle();
            }
          }}
        />
        <button type="button" className="secondary-button" disabled={busy === 'link'} onClick={() => void fromGoogle()}>
          <Link2 size={15} /> {busy === 'link' ? 'Reading…' : 'Use link'}
        </button>
      </div>
      {status && (
        <p className="form-hint" role="status">
          {status}
        </p>
      )}
      <div className="form-columns">
        <label>
          Latitude
          <input
            type="number"
            name="lat"
            required
            min={-85}
            max={85}
            step="any"
            value={lat}
            onChange={(event) => typed(event.target.value, lng)}
          />
        </label>
        <label>
          Longitude
          <input
            type="number"
            name="lng"
            required
            min={-180}
            max={180}
            step="any"
            value={lng}
            onChange={(event) => typed(lat, event.target.value)}
          />
        </label>
      </div>
    </div>
  );
}
