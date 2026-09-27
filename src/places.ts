export type PlaceResult = {
  placeId: string;
  name: string;
  category: string | null;
  website: string | null;
  domain: string | null;
  email: string | null;
  phone: string | null;
  address: string | null;
  latitude: number;
  longitude: number;
  distanceMeters: number;
};

type OsmElement = {
  type: string;
  id: number;
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  tags?: Record<string, string>;
};

const headers = { 'User-Agent': 'LeadDesk/1.0 (personal business prospecting tool)' };
const suggestionCache = new Map<string, { expiresAt: number; places: ReturnType<typeof mapSuggestions> }>();
let geocoderQueue: Promise<void> = Promise.resolve();
let lastGeocoderRequest = 0;

export async function suggestPlaces(query: string) {
  const cacheKey = query.trim().toLowerCase();
  const cached = suggestionCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) return cached.places;
  await waitForGeocoderSlot();
  const url = new URL('https://nominatim.openstreetmap.org/search');
  url.search = new URLSearchParams({ q: query, format: 'jsonv2', addressdetails: '1', limit: '6' }).toString();
  const response = await fetch(url, { headers, signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw new Error('Location suggestions are temporarily unavailable.');
  const results = (await response.json()) as Array<{ place_id: number; display_name: string; lat: string; lon: string }>;
  const places = mapSuggestions(results);
  if (suggestionCache.size >= 200) suggestionCache.delete(suggestionCache.keys().next().value as string);
  suggestionCache.set(cacheKey, { expiresAt: Date.now() + 15 * 60 * 1000, places });
  return places;
}

function mapSuggestions(results: Array<{ place_id: number; display_name: string; lat: string; lon: string }>) {
  return results.map((place) => ({
    id: String(place.place_id),
    label: place.display_name,
    latitude: Number(place.lat),
    longitude: Number(place.lon),
  }));
}

function waitForGeocoderSlot() {
  const request = geocoderQueue.then(async () => {
    const remaining = 1000 - (Date.now() - lastGeocoderRequest);
    if (remaining > 0) await new Promise((resolve) => setTimeout(resolve, remaining));
    lastGeocoderRequest = Date.now();
  });
  geocoderQueue = request.catch(() => undefined);
  return request;
}

export async function findBusinesses(latitude: number, longitude: number, radiusMeters: number): Promise<PlaceResult[]> {
  const query = `[out:json][timeout:25];(nwr(around:${radiusMeters},${latitude},${longitude})[name][~"^(shop|amenity|office|craft|tourism|leisure)$"~"."];);out center tags 60;`;
  const response = await fetch('https://overpass-api.de/api/interpreter', {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ data: query }),
    signal: AbortSignal.timeout(30000),
  });
  if (!response.ok) throw new Error('Business search is temporarily unavailable. Please try again shortly.');
  const data = (await response.json()) as { elements: OsmElement[] };

  return data.elements.flatMap((element) => {
    const tags = element.tags ?? {};
    const point = element.center ?? (element.lat !== undefined && element.lon !== undefined
      ? { lat: element.lat, lon: element.lon }
      : null);
    if (!point || !tags.name) return [];

    const website = tags.website ?? tags['contact:website'] ?? null;
    const email = tags.email ?? tags['contact:email'] ?? null;
    return [{
      placeId: `${element.type}/${element.id}`,
      name: tags.name,
      category: tags.shop ?? tags.amenity ?? tags.office ?? tags.craft ?? tags.tourism ?? tags.leisure ?? null,
      website,
      domain: website ? hostname(website) : null,
      email,
      phone: tags.phone ?? tags['contact:phone'] ?? null,
      address: formatAddress(tags),
      latitude: point.lat,
      longitude: point.lon,
      distanceMeters: Math.round(distance(latitude, longitude, point.lat, point.lon)),
    }];
  }).sort((left, right) => left.distanceMeters - right.distanceMeters);
}

function hostname(value: string) {
  try {
    return new URL(value.startsWith('http') ? value : `https://${value}`).hostname.replace(/^www\./, '');
  } catch {
    return value;
  }
}

function formatAddress(tags: Record<string, string>) {
  const street = [tags['addr:housenumber'], tags['addr:street']].filter(Boolean).join(' ');
  return [street, tags['addr:city'] ?? tags['addr:town'], tags['addr:postcode']].filter(Boolean).join(', ') || null;
}

function distance(lat1: number, lon1: number, lat2: number, lon2: number) {
  const radians = (degrees: number) => (degrees * Math.PI) / 180;
  const dLat = radians(lat2 - lat1);
  const dLon = radians(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(radians(lat1)) * Math.cos(radians(lat2)) * Math.sin(dLon / 2) ** 2;
  return 6_371_000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}