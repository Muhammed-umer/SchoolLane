// Reads a latitude/longitude out of a Google Maps link (or plain "lat, lng" text).
// Short links (maps.app.goo.gl, goo.gl/maps) carry no coordinates; they have to be
// expanded on the server first, see app/api/maps/resolve.

export type LatLng = { lat: number; lng: number };

const number = String.raw`(-?\d{1,3}(?:\.\d+)?)`;

function valid(lat: number, lng: number): LatLng | null {
  return Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 85 && Math.abs(lng) <= 180
    ? { lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)) }
    : null;
}

export function coordinatesFrom(text: string): LatLng | null {
  let value = text.trim();
  try {
    value = decodeURIComponent(value);
  } catch {
    // keep the raw text
  }
  // The dropped pin of a place link (more precise than the map view below).
  const pin = value.match(new RegExp(String.raw`!3d${number}!4d${number}`));
  if (pin) return valid(Number(pin[1]), Number(pin[2]));
  // ?q=lat,lng  ?query=lat,lng  ?ll=lat,lng  ?destination=lat,lng
  const query = value.match(new RegExp(String.raw`[?&](?:q|query|ll|destination|center)=${number},\s*${number}`));
  if (query) return valid(Number(query[1]), Number(query[2]));
  // /@lat,lng,zoom  (the map view of the link)
  const view = value.match(new RegExp(String.raw`@${number},${number}`));
  if (view) return valid(Number(view[1]), Number(view[2]));
  // /place/lat,lng or /search/lat,lng
  const path = value.match(new RegExp(String.raw`/(?:place|search|dir)/${number},\s*\+?${number}`));
  if (path) return valid(Number(path[1]), Number(path[2]));
  // Plain "13.0827, 80.2707"
  const plain = value.match(new RegExp(String.raw`^${number}\s*,\s*${number}$`));
  if (plain) return valid(Number(plain[1]), Number(plain[2]));
  return null;
}

export const shortLinkHosts = ['maps.app.goo.gl', 'goo.gl', 'g.co'];

export function isShortMapsLink(text: string) {
  try {
    const url = new URL(text.trim());
    return url.protocol === 'https:' && shortLinkHosts.includes(url.hostname);
  } catch {
    return false;
  }
}
