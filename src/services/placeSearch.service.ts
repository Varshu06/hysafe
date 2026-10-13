export interface PlaceSearchResult {
  id: string;
  name: string;
  street: string;
  city: string;
  region: string;
  postalCode: string;
  country: string;
  fullAddress: string;
  latitude: number;
  longitude: number;
}

function toPlaceSearchResult(feature: any, index: number, coordinates?: { latitude: number; longitude: number }): PlaceSearchResult | null {
  const [resultLongitude, resultLatitude] = feature?.geometry?.coordinates || [];
  const latitude = coordinates?.latitude ?? resultLatitude;
  const longitude = coordinates?.longitude ?? resultLongitude;
  const properties = feature?.properties || {};
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  if (coordinates && ![properties.name, properties.street, properties.city, properties.district, properties.state, properties.county, properties.postcode, properties.country].some(Boolean)) return null;

  const name = String(properties.name || properties.street || properties.city || properties.state || 'Selected place');
  const street = [properties.housenumber, properties.street].filter(Boolean).join(' ');
  const city = String(properties.city || properties.district || '');
  const region = String(properties.state || properties.county || '');
  const postalCode = String(properties.postcode || '');
  const country = String(properties.country || '');
  const fullAddress = [...new Set([name, street, city, region, postalCode, country].filter(Boolean))].join(', ');

  return {
    id: `${properties.osm_type || 'place'}-${properties.osm_id || index}-${latitude}-${longitude}`,
    name,
    street,
    city,
    region,
    postalCode,
    country,
    fullAddress,
    latitude,
    longitude,
  };
}

export async function searchOpenStreetMapPlaces(query: string): Promise<PlaceSearchResult[]> {
  const url = new URL('https://photon.komoot.io/api/');
  url.searchParams.set('q', query.trim());
  url.searchParams.set('limit', '5');
  url.searchParams.set('lang', 'en');

  const response = await fetch(url.toString(), { headers: { Accept: 'application/json' } });
  if (!response.ok) throw new Error('Place search is temporarily unavailable.');

  const data = await response.json();
  const features = Array.isArray(data?.features) ? data.features : [];
  return features.map((feature: any, index: number) => toPlaceSearchResult(feature, index)).filter((result: PlaceSearchResult | null): result is PlaceSearchResult => Boolean(result));
}

export async function reverseGeocodeOpenStreetMapPlace(latitude: number, longitude: number): Promise<PlaceSearchResult | null> {
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) {
    throw new Error('Invalid coordinates for address lookup.');
  }
  const url = new URL('https://photon.komoot.io/reverse');
  url.searchParams.set('lat', String(latitude));
  url.searchParams.set('lon', String(longitude));
  url.searchParams.set('limit', '1');
  url.searchParams.set('lang', 'en');
  const response = await fetch(url.toString(), { headers: { Accept: 'application/json' } });
  if (!response.ok) throw new Error('Address lookup is temporarily unavailable.');
  const data = await response.json();
  const feature = Array.isArray(data?.features) ? data.features[0] : null;
  return feature ? toPlaceSearchResult(feature, 0, { latitude, longitude }) : null;
}
