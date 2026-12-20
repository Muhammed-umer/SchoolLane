'use client';

import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { BusFront, LocateFixed, Minus, Plus } from 'lucide-react';
import type { Point, Position, Route, Trip, Vehicle } from '../lib/model';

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
}) {
  const panel = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const drag = useRef<{ x: number; y: number; dx: number; dy: number } | null>(null);
  const [size, setSize] = useState({ width: 640, height: 360 });
  const [zoom, setZoom] = useState<number | null>(null);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [failedTiles, setFailedTiles] = useState<string[]>([]);
  const [loadedTiles, setLoadedTiles] = useState<string[]>([]);
  const mapPoints = routes.flatMap((route) => route.stops);
  const bounds = mapPoints.length && {
    lat: (Math.min(...mapPoints.map((p) => p.lat)) + Math.max(...mapPoints.map((p) => p.lat))) / 2,
    lng: (Math.min(...mapPoints.map((p) => p.lng)) + Math.max(...mapPoints.map((p) => p.lng))) / 2,
  };
  const followed = follow ? positions.find((item) => item.trip_id === selected) : undefined;
  const position = followed ?? positions.find((item) => item.trip_id === selected) ?? positions[0];
  const mapZoom = zoom ?? (followed ? 15 : bounds || position ? 13 : 2);
  const center = project(followed || bounds || position || worldCenter, mapZoom);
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
      for (const { x, y } of line) {
        context.beginPath();
        context.arc(x - origin.x, y - origin.y, 5, 0, 2 * Math.PI);
        context.fillStyle = '#fff';
        context.fill();
        context.lineWidth = 2.5;
        context.stroke();
      }
    }
  }, [routes, size, mapZoom, origin.x, origin.y]);

  return (
    <div
      ref={panel}
      className="fleet-map"
      aria-label="Map of bus locations and scheduled stops"
      onPointerDown={(event) => {
        if ((event.target as HTMLElement).closest('button, a')) return;
        drag.current = { x: event.clientX, y: event.clientY, dx: offset.x, dy: offset.y };
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={(event) => {
        if (drag.current)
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
      {positions.map((position) => {
        const trip = trips.find((item) => item.id === position.trip_id && item.status === 'running');
        const vehicle = vehicles.find((item) => item.id === trip?.vehicle_id);
        if (!trip || !vehicle) return null;
        const point = project(position, mapZoom);
        const color = routes.find((route) => route.id === trip.route_id)?.color ?? '#345d43';
        // Short tag on the marker: "Bus A" -> "A", "Bus 7" -> "7"; long names keep 3 letters.
        const tag = vehicle.label.replace(/^bus\s*/i, '').trim().slice(0, 3) || vehicle.label.slice(0, 3);
        return (
          <button
            className={`map-pin ${selected === trip.id ? 'selected' : ''}`}
            key={trip.id}
            title={focusLabel ? vehicle.label : `Monitor ${vehicle.label} only`}
            aria-label={focusLabel ? vehicle.label : `Monitor ${vehicle.label} only`}
            style={{ left: point.x - origin.x, top: point.y - origin.y, '--pin': color } as CSSProperties}
            onClick={() => onSelect(trip.id)}
          >
            <BusFront size={17} aria-hidden="true" />
            <span className="map-pin-tag" aria-hidden="true">
              {tag}
            </span>
          </button>
        );
      })}
      <div className="map-mode">
        <i />
        {focusLabel ? `Monitoring ${focusLabel}` : 'Fleet GPS'}
      </div>
      {focusLabel && onShowAll && (
        <button type="button" className="map-show-all" onClick={onShowAll}>
          Show all buses
        </button>
      )}
      {(tilesUnavailable || (!bounds && !position)) && <p className="map-empty-state" role="status">
        {tilesUnavailable ? 'Map background could not load. Check your connection or map provider.' : 'Add route stops or start sharing a bus location to focus the map.'}
      </p>}
      <div className="map-controls">
        <button
          title="Zoom in"
          aria-label="Zoom in"
          onClick={() => setZoom(Math.min(18, mapZoom + 1))}
        >
          <Plus size={16} />
        </button>
        <button
          title="Zoom out"
          aria-label="Zoom out"
          onClick={() => setZoom(Math.max(2, mapZoom - 1))}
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
