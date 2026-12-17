import { NextRequest, NextResponse } from 'next/server';
import { requireAuthorizedRequest } from '@/lib/server-auth';
import { SupermarketResult } from '@/lib/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function haversineDistanceMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

export async function POST(req: NextRequest) {
  const authResult = await requireAuthorizedRequest(req);
  if (!authResult.ok) {
    return authResult.response;
  }

  try {
    const apiKey =
      process.env.GOOGLE_MAPS_API_KEY || process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY || '';

    if (!apiKey || apiKey === 'MY_GOOGLE_MAPS_API_KEY') {
      return NextResponse.json(
        {
          error:
            'Google Maps Platform todavía no está configurado con una clave activa. Actívalo en los ajustes de Google Maps.',
          missingKey: true,
        },
        { status: 503 }
      );
    }

    let body: Record<string, unknown>;
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      return NextResponse.json(
        { error: 'La solicitud de búsqueda no tiene un formato válido.' },
        { status: 400 }
      );
    }
    let lat = typeof body.lat === 'number' && Number.isFinite(body.lat) ? body.lat : null;
    let lng = typeof body.lng === 'number' && Number.isFinite(body.lng) ? body.lng : null;
    const query = typeof body.query === 'string' ? body.query.trim().slice(0, 160) : '';
    const radiusMeters = Math.max(500, Math.min(10000, Number(body.radiusMeters) || 3000));
    let resolvedLabel = '';

    // Manual address/town/postal code geocoding via Geocoding REST API (server-side proxy avoids CF1 CORS)
    if ((lat === null || lng === null) && query) {
      const geoUrl = new URL('https://maps.googleapis.com/maps/api/geocode/json');
      geoUrl.searchParams.set('address', query);
      geoUrl.searchParams.set('language', 'es');
      geoUrl.searchParams.set('region', 'es');
      geoUrl.searchParams.set('key', apiKey);

      const geoRes = await fetch(geoUrl.toString());
      if (geoRes.status === 429) {
        return NextResponse.json(
          { error: 'Se ha alcanzado el límite temporal de consultas de Google Maps.', quotaExceeded: true },
          { status: 429 }
        );
      }
      const geoData = await geoRes.json().catch(() => ({}));
      if (geoData.status === 'OVER_QUERY_LIMIT' || geoData.status === 'OVER_DAILY_LIMIT') {
        return NextResponse.json(
          { error: 'Se ha alcanzado el límite de consultas de Google Maps.', quotaExceeded: true },
          { status: 429 }
        );
      }
      if (geoData.status !== 'OK' || !Array.isArray(geoData.results) || geoData.results.length === 0) {
        return NextResponse.json(
          {
            error:
              'No hemos encontrado esa población, código postal o dirección. Prueba escribiendo el nombre del municipio y la provincia.',
          },
          { status: 404 }
        );
      }

      const first = geoData.results[0];
      lat = first.geometry?.location?.lat ?? null;
      lng = first.geometry?.location?.lng ?? null;
      resolvedLabel = first.formatted_address || query;
    }

    if (lat === null || lng === null) {
      return NextResponse.json(
        { error: 'Indica tu ubicación o escribe una población, código postal o dirección.' },
        { status: 400 }
      );
    }

    // Places API (New): Nearby Search (POST https://places.googleapis.com/v1/places:searchNearby)
    const fieldMask = [
      'places.id',
      'places.displayName',
      'places.formattedAddress',
      'places.shortFormattedAddress',
      'places.location',
      'places.googleMapsUri',
      'places.googleMapsLinks',
      'places.currentOpeningHours',
      'places.regularOpeningHours',
      'places.rating',
      'places.userRatingCount',
      'places.businessStatus',
    ].join(',');

    const placesRes = await fetch('https://places.googleapis.com/v1/places:searchNearby', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': apiKey,
        'X-Goog-FieldMask': fieldMask,
        'X-Goog-Maps-Solution-ID': 'gmp_mcp_codeassist_v1_aistudio',
      },
      body: JSON.stringify({
        includedTypes: ['supermarket', 'grocery_store'],
        maxResultCount: 20,
        rankPreference: 'DISTANCE',
        languageCode: 'es',
        regionCode: 'ES',
        locationRestriction: {
          circle: {
            center: {
              latitude: lat,
              longitude: lng,
            },
            radius: radiusMeters,
          },
        },
      }),
    });

    if (placesRes.status === 429) {
      return NextResponse.json(
        { error: 'Se ha alcanzado el límite de uso de Google Maps Platform.', quotaExceeded: true },
        { status: 429 }
      );
    }

    const placesData = await placesRes.json().catch(() => ({}));

    if (!placesRes.ok) {
      const errStatus = placesData?.error?.status;
      if (errStatus === 'RESOURCE_EXHAUSTED') {
        return NextResponse.json(
          { error: 'Se ha alcanzado el límite de uso de Google Maps Platform.', quotaExceeded: true },
          { status: 429 }
        );
      }
      // Never forward upstream 401/403 directly: client authorizedFetch treats 401/403 as Firebase session revocation.
      const safeStatus =
        placesRes.status === 401 || placesRes.status === 403
          ? 502
          : placesRes.status >= 400 && placesRes.status < 600
            ? placesRes.status
            : 502;
      return NextResponse.json(
        {
          error:
            placesRes.status === 401 || placesRes.status === 403
              ? 'La clave de Google Maps Platform no tiene permisos activos para consultar supermercados (Places API New).'
              : placesData?.error?.message ||
                'No se pudieron consultar los supermercados cercanos en Google Places.',
        },
        { status: safeStatus }
      );
    }

    const rawPlaces = Array.isArray(placesData.places) ? placesData.places : [];
    const todayJsDay = new Date().getDay(); // 0=Sun..6=Sat; Google weekdayDescriptions starts Monday=0
    const googleDayIdx = todayJsDay === 0 ? 6 : todayJsDay - 1;

    const supermarkets: SupermarketResult[] = rawPlaces
      .filter((p: Record<string, unknown>) => p.businessStatus !== 'CLOSED_PERMANENTLY')
      .map((p: Record<string, unknown>) => {
        const loc = (p.location as { latitude?: number; longitude?: number }) || {};
        const pLat = typeof loc.latitude === 'number' ? loc.latitude : lat!;
        const pLng = typeof loc.longitude === 'number' ? loc.longitude : lng!;
        const dist = haversineDistanceMeters(lat!, lng!, pLat, pLng);

        const displayName = (p.displayName as { text?: string })?.text || 'Supermercado';
        const address =
          (typeof p.shortFormattedAddress === 'string' && p.shortFormattedAddress) ||
          (typeof p.formattedAddress === 'string' && p.formattedAddress) ||
          'Dirección no disponible';

        const currentHours = p.currentOpeningHours as
          | { openNow?: boolean; weekdayDescriptions?: string[] }
          | undefined;
        const regularHours = p.regularOpeningHours as
          | { openNow?: boolean; weekdayDescriptions?: string[] }
          | undefined;

        const openNow =
          typeof currentHours?.openNow === 'boolean'
            ? currentHours.openNow
            : typeof regularHours?.openNow === 'boolean'
              ? regularHours.openNow
              : null;

        const weekdayDescriptions =
          currentHours?.weekdayDescriptions || regularHours?.weekdayDescriptions || [];
        const openingHoursToday = weekdayDescriptions[googleDayIdx] || null;

        const links = p.googleMapsLinks as { directionsUri?: string; placeUri?: string } | undefined;
        const googleMapsUri =
          (typeof p.googleMapsUri === 'string' && p.googleMapsUri) ||
          links?.placeUri ||
          `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(displayName)}&query_place_id=${encodeURIComponent(String(p.id || ''))}`;

        const directionsUri =
          links?.directionsUri ||
          `https://www.google.com/maps/dir/?api=1&destination=${pLat},${pLng}&destination_place_id=${encodeURIComponent(String(p.id || ''))}`;

        return {
          id: String(p.id || `${pLat}_${pLng}`),
          name: displayName,
          address,
          location: { lat: pLat, lng: pLng },
          distanceMeters: dist,
          openNow,
          openingHoursToday,
          weekdayDescriptions,
          rating: typeof p.rating === 'number' ? p.rating : null,
          userRatingCount: typeof p.userRatingCount === 'number' ? p.userRatingCount : null,
          googleMapsUri,
          directionsUri,
        };
      })
      .sort((a: SupermarketResult, b: SupermarketResult) => a.distanceMeters - b.distanceMeters);

    return NextResponse.json({
      center: { lat, lng },
      resolvedLabel,
      supermarkets,
    });
  } catch (error) {
    console.error('Error en /api/maps/supermarkets:', error);
    return NextResponse.json(
      { error: 'Ha ocurrido un error al buscar supermercados cercanos.' },
      { status: 500 }
    );
  }
}
