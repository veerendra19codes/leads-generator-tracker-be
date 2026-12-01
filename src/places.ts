import { logger, serializeError } from './logger.js';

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

type FoursquarePlace = {
  fsq_place_id?: string;
  name?: string;
  categories?: Array<{ name?: string }>;
  location?: {
    address?: string;
    formatted_address?: string;
    locality?: string;
    region?: string;
    postcode?: string;
    country?: string;
  };
  latitude?: number;
  longitude?: number;
  distance?: number;
  website?: string;
  email?: string;
  tel?: string;
};

type PlacesProviderErrorCode =
  | 'PLACES_PROVIDER_NOT_CONFIGURED'
  | 'PLACES_PROVIDER_AUTH_FAILED'
  | 'PLACES_PROVIDER_UNAVAILABLE';

export class PlacesProviderError extends Error {
  constructor(readonly code: PlacesProviderErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'PlacesProviderError';
  }
}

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

export async function findBusinesses(
  latitude: number,
  longitude: number,
  radiusMeters: number,
  requestId = 'unknown',
): Promise<PlaceResult[]> {
  const apiKey = process.env.FOURSQUARE_API_KEY;
  if (!apiKey) {
    throw new PlacesProviderError(
      'PLACES_PROVIDER_NOT_CONFIGURED',
      'Set FOURSQUARE_API_KEY in backend/.env to enable business search.',
    );
  }

  const url = new URL('https://places-api.foursquare.com/places/search');
  url.search = new URLSearchParams({
    ll: `${latitude},${longitude}`,
    radius: String(radiusMeters),
    limit: '50',
    fields: 'fsq_place_id,name,categories,location,latitude,longitude,distance,website,email,tel',
  }).toString();

  const startedAt = Date.now();
  let response: Response;
  try {
    response = await fetch(url, {
      headers: {
        ...headers,
        Authorization: `Bearer ${apiKey}`,
        Accept: 'application/json',
        'X-Places-Api-Version': '2025-06-17',
      },
      signal: AbortSignal.timeout(15000),
    });
  } catch (error) {
    logger.error('places.provider_request_failed', {
      requestId,
      provider: 'foursquare',
      durationMs: Date.now() - startedAt,
      error: serializeError(error),
    });
    throw new PlacesProviderError(
      'PLACES_PROVIDER_UNAVAILABLE',
      'Business search provider is temporarily unavailable. Please try again shortly.',
      { cause: error },
    );
  }

  if (!response.ok) {
    const code = response.status === 401 || response.status === 403
      ? 'PLACES_PROVIDER_AUTH_FAILED'
      : 'PLACES_PROVIDER_UNAVAILABLE';
    logger.error('places.provider_request_failed', {
      requestId,
      provider: 'foursquare',
      status: response.status,
      providerRequestId: response.headers.get('x-request-id'),
      durationMs: Date.now() - startedAt,
    });
    throw new PlacesProviderError(
      code,
      code === 'PLACES_PROVIDER_AUTH_FAILED'
        ? 'Foursquare rejected the API key. Check FOURSQUARE_API_KEY in backend/.env.'
        : 'Business search provider is temporarily unavailable. Please try again shortly.',
    );
  }

  let data: { results?: FoursquarePlace[] };
  try {
    data = (await response.json()) as { results?: FoursquarePlace[] };
  } catch (error) {
    logger.error('places.provider_response_invalid', {
      requestId,
      provider: 'foursquare',
      status: response.status,
      durationMs: Date.now() - startedAt,
      error: serializeError(error),
    });
    throw new PlacesProviderError(
      'PLACES_PROVIDER_UNAVAILABLE',
      'Business search provider returned an invalid response. Please try again shortly.',
      { cause: error },
    );
  }
  const providerResults = Array.isArray(data.results) ? data.results : [];
  logger.info('places.provider_request', {
    requestId,
    provider: 'foursquare',
    status: response.status,
    durationMs: Date.now() - startedAt,
    resultCount: providerResults.length,
  });

  return providerResults.flatMap((place) => {
    if (
      typeof place.latitude !== 'number'
      || typeof place.longitude !== 'number'
      || !place.fsq_place_id
      || !place.name
    ) return [];
    const location = place.location;
    const address = location?.formatted_address ?? (
      [
        location?.address,
        location?.locality,
        location?.region,
        location?.postcode,
        location?.country,
      ].filter(Boolean).join(', ')
      || null
    );
    const website = place.website ?? null;
    const distanceMeters = typeof place.distance === 'number'
      ? place.distance
      : Math.round(distance(latitude, longitude, place.latitude, place.longitude));
    return [{
      placeId: place.fsq_place_id,
      name: place.name,
      category: place.categories?.[0]?.name ?? null,
      website,
      domain: website ? hostname(website) : null,
      email: place.email ?? null,
      phone: place.tel ?? null,
      address,
      latitude: place.latitude,
      longitude: place.longitude,
      distanceMeters,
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

function distance(lat1: number, lon1: number, lat2: number, lon2: number) {
  const radians = (degrees: number) => (degrees * Math.PI) / 180;
  const dLat = radians(lat2 - lat1);
  const dLon = radians(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(radians(lat1)) * Math.cos(radians(lat2)) * Math.sin(dLon / 2) ** 2;
  return 6_371_000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}