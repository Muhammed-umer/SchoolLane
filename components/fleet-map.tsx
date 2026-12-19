'use client';

import { useEffect, useRef, useState } from 'react';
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
}: {
  routes: Route[];
  trips: Trip[];
  vehicles: Vehicle[];
  positions: Position[];
  selected?: string;
  onSelect: (id: string) => void;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const drag = useRef<{ x: number; y: number; dx: number; dy: number } | null>(null);
  const [size, setSize] = useState({ width: 640, height: 360 });
  const [zoom, setZoom] = useState(13);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const mapPoints = routes.flatMap((route) => route.stops);
  const bounds = mapPoints.length && {
    lat: (Math.min(...mapPoints.map((p) => p.lat)) + Math.max(...mapPoints.map((p) => p.lat))) / 2,
    lng: (Math.min(...mapPoints.map((p) => p.lng)) + Math.max(...mapPoints.map((p) => p.lng))) / 2,
  };
  const center = project(bounds || worldCenter, zoom);
  const origin = { x: center.x - size.width / 2 - offset.x, y: center.y - size.height / 2 - offset.y };
  const tileSource = process.env.NEXT_PUBLIC_MAP_TILE_URL || '';
  const tiles = [];
  for (
    let row = Math.floor(origin.y / tileSize);
    row <= Math.floor((origin.y + size.height) / tileSize);
    row++
  ) {
    if (row < 0 || row >= 2 ** zoom) continue;
    for (
      let col = Math.floor(origin.x / tileSize);
      col <= Math.floor((origin.x + size.width) / tileSize);
      col++
    ) {
      const tileX = ((col % 2 ** zoom) + 2 ** zoom) % 2 ** zoom;
      tiles.push({
        key: `${zoom}/${col}/${row}`,
        url: tileSource
          .replace('{z}', String(zoom))
          .replace('{x}', String(tileX))
          .replace('{y}', String(row)),
        left: col * tileSize - origin.x,
        top: row * tileSize - origin.y,
      });
    }
  }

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
      const line = route.stops.map((stop) => project(stop, zoom));
      if (line.length === 0) continue;
      context.beginPath();
      line.forEach(({ x, y }, index) => {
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
  }, [routes, size, zoom, origin.x, origin.y]);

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
              onError={(event) => {
                event.currentTarget.style.visibility = 'hidden';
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
        const point = project(position, zoom);
        return (
          <button
            className={`map-pin ${selected === trip.id ? 'selected' : ''}`}
            key={trip.id}
            title={`View ${vehicle.label}`}
            style={{ left: point.x - origin.x, top: point.y - origin.y }}
            onClick={() => onSelect(trip.id)}
          >
            <BusFront size={15} /> <span>{vehicle.label}</span>
          </button>
        );
      })}
      <div className="map-mode">
        <i />
        Fleet GPS
      </div>
      <div className="map-controls">
        <button
          title="Zoom in"
          aria-label="Zoom in"
          onClick={() => setZoom((value) => Math.min(18, value + 1))}
        >
          <Plus size={16} />
        </button>
        <button
          title="Zoom out"
          aria-label="Zoom out"
          onClick={() => setZoom((value) => Math.max(3, value - 1))}
        >
          <Minus size={16} />
        </button>
        <button
          title="Reset map view"
          aria-label="Reset map view"
          onClick={() => {
            setOffset({ x: 0, y: 0 });
            setZoom(13);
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
