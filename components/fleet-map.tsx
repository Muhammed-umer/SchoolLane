'use client';

import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { LocateFixed, Maximize2, Minimize2, Minus, Plus } from 'lucide-react';
import type { Point, Position, Route, Trip, Vehicle } from '../lib/model';
import { useMapGestures } from './map-gestures';

const tileSize = 256;
const worldCenter = { lat: 0, lng: 0 };

function project(point: Point, zoom: number) {
  const scale = tileSize * 2 ** zoom;
  const radian = (Math.max(-85, Math.min(85, point.lat)) * Math.PI) / 180;
  return {
    x: ((point.lng + 180) / 360) * scale,
    y: ((1 - Math.asinh(Math.tan(radian)) / Math.PI) / 2) * scale,
  };
}

// Direction of the road at the bus, in screen degrees (0 = east, 90 = south): the route segment
// nearest to the bus, in the route's driving order.
function heading(route: Route | undefined, at: Point, zoom: number) {
  const line: Point[] =
    route?.path && route.path.length >= 2 ? route.path.map(([lat, lng]) => ({ lat, lng })) : (route?.stops ?? []);
  if (line.length < 2) return 0;
  const p = project(at, zoom);
  let best = -1;
  let bestDistance = Infinity;
  let angle = 0;
  for (let index = 0; index < line.length - 1; index++) {
    const a = project(line[index], zoom);
    const b = project(line[index + 1], zoom);
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const length = dx * dx + dy * dy;
    if (!length) continue;
    const share = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / length));
    const distance = Math.hypot(a.x + dx * share - p.x, a.y + dy * share - p.y);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = index;
      angle = (Math.atan2(dy, dx) * 180) / Math.PI;
    }
  }
  return best < 0 ? 0 : Math.round(angle);
}

const fullScreenKey = 'clickfieldaiMapFullScreen';

export default function FleetMap({
  routes,
  trips,
  vehicles,
  positions,
  selected,
  onSelect,
  follow = false,
  focusLabel,
  onShowAll,
  showAllLabel = 'Show all buses',
}: {
  routes: Route[];
  trips: Trip[];
  vehicles: Vehicle[];
  positions: Position[];
  selected?: string;
  onSelect: (id: string) => void;
  // Keep the map centred on the selected bus as it moves (monitoring one bus).
  follow?: boolean;
  // When one bus is being monitored: its name and a way back to all buses.
  focusLabel?: string;
  onShowAll?: () => void;
  showAllLabel?: string;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const drag = useRef<{ x: number; y: number; dx: number; dy: number } | null>(null);
  const [size, setSize] = useState({ width: 640, height: 360 });
  const [zoom, setZoom] = useState<number | null>(null);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [failedTiles, setFailedTiles] = useState<string[]>([]);
  const [loadedTiles, setLoadedTiles] = useState<string[]>([]);
  // Full screen: the map covers the whole window (works on phones too, unlike the browser API).
  // Opening it adds a history entry, so the phone's or browser's Back button closes the map
  // instead of leaving the site. The entry also keeps full screen on when the map re-mounts
  // (for example after tapping a bus to monitor it).
  const [expanded, setExpanded] = useState(false);
  useEffect(() => {
    if (window.history.state?.[fullScreenKey]) setExpanded(true);
  }, []);
  const openFullScreen = () => {
    if (!window.history.state?.[fullScreenKey]) window.history.pushState({ [fullScreenKey]: true }, '');
    setExpanded(true);
  };
  const closeFullScreen = () => {
    // Going back removes the entry; the popstate listener below then closes the map.
    if (window.history.state?.[fullScreenKey]) window.history.back();
    else setExpanded(false);
  };

  useEffect(() => {
    if (!expanded) return;
    const back = () => {
      if (!window.history.state?.[fullScreenKey]) setExpanded(false);
    };
    window.addEventListener('popstate', back);
    return () => window.removeEventListener('popstate', back);
  }, [expanded]);

  useEffect(() => {
    if (!expanded) return;
    const close = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeFullScreen();
    };
    const scroll = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', close);
    return () => {
      document.body.style.overflow = scroll;
      window.removeEventListener('keydown', close);
    };
  }, [expanded]);
  const mapPoints = routes.flatMap((route) => route.stops);
  const bounds = mapPoints.length && {
    lat: (Math.min(...mapPoints.map((p) => p.lat)) + Math.max(...mapPoints.map((p) => p.lat))) / 2,
    lng: (Math.min(...mapPoints.map((p) => p.lng)) + Math.max(...mapPoints.map((p) => p.lng))) / 2,
  };
  const followed = follow ? positions.find((item) => item.trip_id === selected) : undefined;
  const position = followed ?? positions.find((item) => item.trip_id === selected) ?? positions[0];
  const mapZoom = zoom ?? (followed ? 15 : bounds || position ? 13 : 2);
  const center = project(followed || bounds || position || worldCenter, mapZoom);

  // Zoom one level around a point on the map (fingers, cursor, or the middle for the buttons),
  // keeping that spot under it.
  const view = useRef({ mapZoom, offset, size });
  view.current = { mapZoom, offset, size };
  const zoomAt = (step: 1 | -1, x: number, y: number) => {
    const { mapZoom: level, offset: shift, size: box } = view.current;
    const next = Math.max(2, Math.min(18, level + step));
    if (next === level) return;
    const factor = 2 ** (next - level);
    const cx = box.width / 2;
    const cy = box.height / 2;
    setOffset({ x: (cx + shift.x - x) * factor + (x - cx), y: (cy + shift.y - y) * factor + (y - cy) });
    setZoom(next);
  };
  // Buses are placed from a fixed point near the view (reset on zoom), not from the world's
  // corner: deep zoom puts world pixels past what browsers can position.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const anchor = useMemo(() => ({ x: Math.round(center.x), y: Math.round(center.y) }), [mapZoom]);
  const gestures = useMapGestures(panel, zoomAt, () => {
    drag.current = null;
  });
  const origin = { x: center.x - size.width / 2 - offset.x, y: center.y - size.height / 2 - offset.y };
  const tileSource = process.env.NEXT_PUBLIC_MAP_TILE_URL?.trim() || 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
  const tiles = [];
  for (
    let row = Math.floor(origin.y / tileSize);
    row <= Math.floor((origin.y + size.height) / tileSize);
    row++
  ) {
    if (row < 0 || row >= 2 ** mapZoom) continue;
    for (
      let col = Math.floor(origin.x / tileSize);
      col <= Math.floor((origin.x + size.width) / tileSize);
      col++
    ) {
      const tileX = ((col % 2 ** mapZoom) + 2 ** mapZoom) % 2 ** mapZoom;
      tiles.push({
        key: `${mapZoom}/${col}/${row}`,
        url: tileSource
          .replace('{z}', String(mapZoom))
          .replace('{x}', String(tileX))
          .replace('{y}', String(row)),
        left: col * tileSize - origin.x,
        top: row * tileSize - origin.y,
      });
    }
  }

  const tilesUnavailable = tiles.length > 0 && tiles.every((tile) => failedTiles.includes(tile.key)) && !tiles.some((tile) => loadedTiles.includes(tile.key));

  useEffect(() => {
    setFailedTiles([]);
    setLoadedTiles([]);
  }, [mapZoom, tileSource]);

  useEffect(() => {
    const element = panel.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) =>
      setSize({ width: entry.contentRect.width, height: entry.contentRect.height }),
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const element = canvas.current;
    const context = element?.getContext('2d');
    if (!element || !context) return;
    const ratio = window.devicePixelRatio || 1;
    element.width = size.width * ratio;
    element.height = size.height * ratio;
    context.scale(ratio, ratio);
    // Route lines first, then every stop on top, so one route's line never covers another's stops.
    for (const route of routes) {
      const line = route.stops.map((stop) => project(stop, mapZoom));
      if (line.length === 0) continue;
      // Road-following geometry from the routing integration, else straight stop-to-stop lines.
      const road = route.path?.length
        ? route.path.map(([lat, lng]) => project({ lat, lng }, mapZoom))
        : line;
      context.beginPath();
      road.forEach(({ x, y }, index) => {
        if (index === 0) context.moveTo(x - origin.x, y - origin.y);
        else context.lineTo(x - origin.x, y - origin.y);
      });
      context.lineJoin = 'round';
      context.lineCap = 'round';
      context.strokeStyle = '#fff';
      context.lineWidth = 8;
      context.stroke();
      context.strokeStyle = route.color;
      context.lineWidth = 4;
      context.stroke();
    }
    // Each stop is a dot in its bus's route colour. The last stop of a route (the school, often
    // shared by every route) is a larger white marker instead.
    const ends = new Set(routes.map((route) => route.stops[route.stops.length - 1]).filter(Boolean).map((stop) => `${stop.lat},${stop.lng}`));
    for (const route of routes) {
      for (const stop of route.stops) {
        if (ends.has(`${stop.lat},${stop.lng}`)) continue;
        const { x, y } = project(stop, mapZoom);
        context.beginPath();
        context.arc(x - origin.x, y - origin.y, 6.5, 0, 2 * Math.PI);
        context.fillStyle = route.color;
        context.fill();
        context.lineWidth = 2.5;
        context.strokeStyle = '#fff';
        context.stroke();
      }
    }
    for (const key of ends) {
      const [lat, lng] = key.split(',').map(Number);
      const { x, y } = project({ lat, lng }, mapZoom);
      context.beginPath();
      context.arc(x - origin.x, y - origin.y, 9, 0, 2 * Math.PI);
      context.fillStyle = '#fff';
      context.fill();
      context.lineWidth = 3;
      context.strokeStyle = '#24372a';
      context.stroke();
      context.beginPath();
      context.arc(x - origin.x, y - origin.y, 3.5, 0, 2 * Math.PI);
      context.fillStyle = '#24372a';
      context.fill();
    }
  }, [routes, size, mapZoom, origin.x, origin.y]);

  return (
    <div
      ref={panel}
      className={`fleet-map ${expanded ? 'expanded' : ''}`}
      aria-label="Map of bus locations and scheduled stops"
      onPointerDown={(event) => {
        if (gestures.active() || (event.target as HTMLElement).closest('button, a')) return;
        drag.current = { x: event.clientX, y: event.clientY, dx: offset.x, dy: offset.y };
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={(event) => {
        if (drag.current && !gestures.active())
          setOffset({
            x: drag.current.dx + event.clientX - drag.current.x,
            y: drag.current.dy + event.clientY - drag.current.y,
          });
      }}
      onPointerUp={() => {
        drag.current = null;
      }}
      onPointerCancel={() => {
        drag.current = null;
      }}
    >
      <div className="map-tiles" aria-hidden="true">
        {tileSource &&
          tiles.map((tile) => (
            <img
              key={tile.key}
              src={tile.url}
              alt=""
              draggable="false"
              onLoad={() => setLoadedTiles((current) => current.includes(tile.key) ? current : [...current, tile.key])}
              onError={(event) => {
                event.currentTarget.style.visibility = 'hidden';
                setFailedTiles((current) => current.includes(tile.key) ? current : [...current, tile.key]);
              }}
              style={{ left: tile.left, top: tile.top }}
            />
          ))}
      </div>
      <canvas ref={canvas} aria-hidden="true" />
      {/* Buses sit in a layer that moves with the map, so a bus glides between GPS updates
          without sliding while the map is dragged. Re-created on zoom so it does not glide then. */}
      <div
        className="map-pins"
        key={mapZoom}
        style={{ transform: `translate(${anchor.x - origin.x}px, ${anchor.y - origin.y}px)` }}
      >
        {positions.map((position) => {
          const trip = trips.find((item) => item.id === position.trip_id && item.status === 'running');
          const vehicle = vehicles.find((item) => item.id === trip?.vehicle_id);
          if (!trip || !vehicle) return null;
          const point = project(position, mapZoom);
          const route = routes.find((item) => item.id === trip.route_id);
          const color = route?.color ?? '#345d43';
          // Short tag on the marker: "Bus A" -> "A", "Bus 7" -> "7"; long names keep 3 letters.
          const tag = vehicle.label.replace(/^bus\s*/i, '').trim().slice(0, 3) || vehicle.label.slice(0, 3);
          return (
            <button
              className={`map-pin ${selected === trip.id ? 'selected' : ''}`}
              key={trip.id}
              title={focusLabel ? vehicle.label : `Monitor ${vehicle.label} only`}
              aria-label={focusLabel ? vehicle.label : `Monitor ${vehicle.label} only`}
              style={
                {
                  left: point.x - anchor.x,
                  top: point.y - anchor.y,
                  '--pin': color,
                  '--heading': `${heading(route, position, mapZoom)}deg`,
                } as CSSProperties
              }
              onClick={() => onSelect(trip.id)}
            >
              <span className="map-pin-body" aria-hidden="true" />
              <span className="map-pin-tag" aria-hidden="true">
                {tag}
              </span>
            </button>
          );
        })}
      </div>
      <div className="map-mode">
        <i />
        {focusLabel ? `Monitoring ${focusLabel}` : 'Fleet GPS'}
      </div>
      {focusLabel && onShowAll && (
        <button type="button" className="map-show-all" onClick={onShowAll}>
          {showAllLabel}
        </button>
      )}
      {(tilesUnavailable || (!bounds && !position)) && <p className="map-empty-state" role="status">
        {tilesUnavailable ? 'Map background could not load. Check your connection or map provider.' : 'Add route stops or start sharing a bus location to focus the map.'}
      </p>}
      <div className="map-controls">
        <button
          title="Zoom in"
          aria-label="Zoom in"
          onClick={() => zoomAt(1, size.width / 2, size.height / 2)}
        >
          <Plus size={16} />
        </button>
        <button
          title="Zoom out"
          aria-label="Zoom out"
          onClick={() => zoomAt(-1, size.width / 2, size.height / 2)}
        >
          <Minus size={16} />
        </button>
        <button
          title="Reset map view"
          aria-label="Reset map view"
          onClick={() => {
            setOffset({ x: 0, y: 0 });
            setZoom(null);
          }}
        >
          <LocateFixed size={16} />
        </button>
        <button
          title={expanded ? 'Exit full screen' : 'Full screen'}
          aria-label={expanded ? 'Exit full screen' : 'Full screen'}
          aria-pressed={expanded}
          onClick={() => (expanded ? closeFullScreen() : openFullScreen())}
        >
          {expanded ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
        </button>
      </div>
      <div className="map-attribution">
        Map data ©{' '}
        <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">
          OpenStreetMap contributors
        </a>{' '}
        {process.env.NEXT_PUBLIC_MAP_TILE_ATTRIBUTION &&
          ` · ${process.env.NEXT_PUBLIC_MAP_TILE_ATTRIBUTION}`}
      </div>
    </div>
  );
}
