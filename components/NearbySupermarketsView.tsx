'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  APIProvider,
  Map as GoogleMap,
  AdvancedMarker,
  Pin,
  InfoWindow,
  useMap,
} from '@vis.gl/react-google-maps';
import {
  MapPin,
  Navigation,
  Search,
  ExternalLink,
  Clock,
  Star,
  Loader2,
  AlertCircle,
  Compass,
  Store,
} from 'lucide-react';
import { Household, SupermarketResult } from '@/lib/types';
import { authorizedFetch } from '@/lib/authorized-fetch';
import {
  Button,
  EmptyState,
  FieldInput,
  PageHeader,
  SegmentedControl,
  SkeletonCard,
  StatusBanner,
  SurfaceCard,
} from './ui/primitives';

interface NearbySupermarketsViewProps {
  household: Household;
  mapsApiKey: string;
  onQuotaExceeded: () => void;
}

const RADIUS_OPTIONS = [
  { meters: 1000, label: '1 km' },
  { meters: 3000, label: '3 km' },
  { meters: 5000, label: '5 km' },
  { meters: 10000, label: '10 km' },
] as const;

function formatDistance(meters: number): string {
  if (meters < 1000) return `${meters} m`;
  return `${(meters / 1000).toFixed(1).replace('.', ',')} km`;
}

function getZoomForRadius(meters: number): number {
  if (meters <= 1000) return 15;
  if (meters <= 3000) return 14;
  if (meters <= 5000) return 13;
  return 12;
}

function MapCameraController({
  center,
  zoom,
  focusedLocation,
}: {
  center: { lat: number; lng: number } | null;
  zoom: number;
  focusedLocation: { lat: number; lng: number } | null;
}) {
  const map = useMap();

  useEffect(() => {
    if (!map) return;
    if (focusedLocation) {
      map.panTo(focusedLocation);
      const currentZoom = map.getZoom();
      if (!currentZoom || currentZoom < 15) {
        map.setZoom(15);
      }
      return;
    }
    if (center) {
      map.panTo(center);
      map.setZoom(zoom);
    }
  }, [map, center, zoom, focusedLocation]);

  return null;
}

export function NearbySupermarketsView({
  household,
  mapsApiKey,
  onQuotaExceeded,
}: NearbySupermarketsViewProps) {
  const savedHomeLocation = household.address || household.defaultLocation || '';
  const [editedQuery, setEditedQuery] = useState<string | null>(null);
  const manualQuery = editedQuery ?? savedHomeLocation;
  const setManualQuery = (next: string) => setEditedQuery(next);
  const [radiusMeters, setRadiusMeters] = useState<number>(3000);
  const [sortBy, setSortBy] = useState<'distance' | 'rating'>('distance');

  // Strictly in-memory coordinates for the active search — never stored in Firestore
  const [activeCoords, setActiveCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [searchCenter, setSearchCenter] = useState<{ lat: number; lng: number } | null>(null);
  const [resolvedLabel, setResolvedLabel] = useState('');
  const [usedGps, setUsedGps] = useState(false);

  const [results, setResults] = useState<SupermarketResult[]>([]);
  const [hasSearched, setHasSearched] = useState(false);
  const [loading, setLoading] = useState(false);
  const [locating, setLocating] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [mobileView, setMobileView] = useState<'list' | 'map'>('list');

  const hasValidKey = Boolean(mapsApiKey && mapsApiKey !== 'MY_GOOGLE_MAPS_API_KEY');

  const runSearch = async (params: {
    lat?: number;
    lng?: number;
    query?: string;
    radius?: number;
  }) => {
    const r = params.radius ?? radiusMeters;
    setErrorMsg('');
    setLoading(true);
    setSelectedId(null);

    try {
      const res = await authorizedFetch('/api/maps/supermarkets', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          lat: params.lat,
          lng: params.lng,
          query: params.query,
          radiusMeters: r,
        }),
      });
      const data = await res.json();

      if (res.status === 429 || data.quotaExceeded) {
        onQuotaExceeded();
        setErrorMsg(
          'Se ha alcanzado el límite temporal de consultas de Google Maps. Revisa el aviso superior para continuar.'
        );
        return;
      }

      if (!res.ok) {
        setErrorMsg(data.error || 'No se pudieron consultar los supermercados en este momento.');
        return;
      }

      if (data.center && typeof data.center.lat === 'number' && typeof data.center.lng === 'number') {
        setSearchCenter(data.center);
      }
      setResolvedLabel(data.resolvedLabel || (params.lat !== undefined ? 'Tu ubicación actual' : params.query || ''));
      setResults(Array.isArray(data.supermarkets) ? data.supermarkets : []);
      setHasSearched(true);
    } catch {
      setErrorMsg('No hemos podido conectar con el servicio de mapas. Comprueba tu conexión a internet.');
    } finally {
      setLoading(false);
    }
  };

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const q = manualQuery.trim();
    if (!q) {
      setErrorMsg('Escribe una población, código postal o dirección para buscar.');
      return;
    }
    setUsedGps(false);
    setActiveCoords(null);
    runSearch({ query: q, radius: radiusMeters });
  };

  const handleUseMyLocation = () => {
    setErrorMsg('');
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setErrorMsg(
        'Este dispositivo o navegador no permite consultar la ubicación actual. Puedes escribir tu población o código postal justo debajo.'
      );
      return;
    }

    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating(false);
        const coords = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        setActiveCoords(coords);
        setUsedGps(true);
        runSearch({ lat: coords.lat, lng: coords.lng, radius: radiusMeters });
      },
      (err) => {
        setLocating(false);
        if (err.code === err.PERMISSION_DENIED) {
          setErrorMsg(
            'No has dado permiso para usar la ubicación actual. No pasa nada: escribe tu población, código postal o dirección y pulsa «Buscar supermercados».'
          );
        } else {
          setErrorMsg(
            'No se ha podido obtener tu ubicación ahora mismo. Puedes buscar escribiendo tu población o código postal.'
          );
        }
      },
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 60000 }
    );
  };

  const handleRadiusChange = (newRadius: number) => {
    setRadiusMeters(newRadius);
    if (!hasSearched) return;
    if (usedGps && activeCoords) {
      runSearch({ lat: activeCoords.lat, lng: activeCoords.lng, radius: newRadius });
    } else if (manualQuery.trim()) {
      runSearch({ query: manualQuery.trim(), radius: newRadius });
    }
  };

  const sortedResults = useMemo(() => {
    const copy = results.slice();
    if (sortBy === 'rating') {
      return copy.sort((a, b) => {
        const ra = a.rating ?? -1;
        const rb = b.rating ?? -1;
        if (rb !== ra) return rb - ra;
        return a.distanceMeters - b.distanceMeters;
      });
    }
    return copy.sort((a, b) => a.distanceMeters - b.distanceMeters);
  }, [results, sortBy]);

  const selectedSupermarket = useMemo(
    () => sortedResults.find((s) => s.id === selectedId) || null,
    [sortedResults, selectedId]
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Cerca de mí"
        description="Encuentra supermercados y tiendas de alimentación reales cerca de tu casa, consulta horarios y abre cómo llegar."
      />

      {!hasValidKey ? (
        <SurfaceCard padding="lg" className="space-y-3">
          <div className="flex items-center gap-3 text-warning-ink">
            <AlertCircle className="h-6 w-6 shrink-0" />
            <h2 className="font-display text-xl font-bold">
              Google Maps no está activado todavía
            </h2>
          </div>
          <p className="text-sm sm:text-base text-ink-secondary leading-relaxed">
            Para ver supermercados reales en el mapa es necesario disponer de una clave activa de Google Maps Platform en la configuración del proyecto. Nunca mostraremos establecimientos inventados.
          </p>
        </SurfaceCard>
      ) : (
        <>
          {/* Search & Explicit Location Consent Card */}
          <SurfaceCard className="space-y-5">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-5 border-b border-line-subtle">
              <div className="min-w-0">
                <h2 className="font-display text-lg font-bold text-ink">
                  ¿Dónde quieres buscar supermercados?
                </h2>
                <p className="mt-1 text-sm text-ink-muted">
                  Solo consultamos tu ubicación actual si pulsas este botón. Nunca guardamos tus coordenadas GPS.
                </p>
              </div>
              <Button
                variant="primary"
                size="lg"
                disabled={locating || loading}
                onClick={handleUseMyLocation}
                className="w-full sm:w-auto"
              >
                {locating ? (
                  <>
                    <Loader2 className="h-5 w-5 animate-spin" />
                    <span>Obteniendo ubicación...</span>
                  </>
                ) : (
                  <>
                    <Compass className="h-5 w-5" />
                    <span>Usar mi ubicación actual</span>
                  </>
                )}
              </Button>
            </div>

            <form onSubmit={handleManualSubmit} className="space-y-4">
              <div className="flex flex-col sm:flex-row gap-3">
                <div className="relative flex-1">
                  <Search className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-5 w-5 text-ink-muted" />
                  <FieldInput
                    type="text"
                    maxLength={160}
                    value={manualQuery}
                    onChange={(e) => setManualQuery(e.target.value)}
                    placeholder="O escribe población, código postal o calle (ej: 28015 Madrid)"
                    aria-label="Población, código postal o dirección"
                    className="min-h-[50px] pl-11 text-base"
                  />
                </div>
                <Button
                  type="submit"
                  variant="tonal"
                  size="lg"
                  disabled={loading}
                  className="w-full sm:w-auto"
                >
                  {loading ? (
                    <>
                      <Loader2 className="h-5 w-5 animate-spin" />
                      <span>Buscando...</span>
                    </>
                  ) : (
                    <>
                      <MapPin className="h-5 w-5" />
                      <span>Buscar supermercados</span>
                    </>
                  )}
                </Button>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-4 pt-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-semibold text-ink-secondary">Distancia:</span>
                  {RADIUS_OPTIONS.map((opt) => (
                    <button
                      key={opt.meters}
                      type="button"
                      onClick={() => handleRadiusChange(opt.meters)}
                      aria-pressed={radiusMeters === opt.meters}
                      className={`min-h-[40px] rounded-xl px-3.5 text-sm font-semibold transition-colors cursor-pointer ${
                        radiusMeters === opt.meters
                          ? 'bg-brand text-white'
                          : 'bg-surface-muted text-ink-secondary hover:bg-brand-soft hover:text-brand-ink'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                {sortedResults.length > 1 && (
                  <SegmentedControl
                    ariaLabel="Ordenar supermercados"
                    value={sortBy}
                    onChange={setSortBy}
                    options={[
                      { id: 'distance', label: 'Más cercanos' },
                      { id: 'rating', label: 'Mejor valorados' },
                    ]}
                  />
                )}
              </div>
            </form>
          </SurfaceCard>

          {errorMsg && <StatusBanner tone="warning">{errorMsg}</StatusBanner>}

          {loading && !searchCenter && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <SkeletonCard rows={3} />
              <SkeletonCard rows={3} />
            </div>
          )}

          {/* Map & Results (Mobile defaults to List with 1-tap Map switch; Desktop shows both) */}
          {searchCenter && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-navy">
                    Zona buscada:{' '}
                    <span className="text-brand">{resolvedLabel || 'Ubicación seleccionada'}</span>
                  </p>
                  <p className="text-xs sm:text-sm text-ink-secondary tabular-nums">
                    {sortedResults.length}{' '}
                    {sortedResults.length === 1
                      ? 'establecimiento encontrado'
                      : 'establecimientos encontrados'}{' '}
                    en {radiusMeters / 1000} km
                  </p>
                </div>

                <div className="lg:hidden">
                  <SegmentedControl
                    ariaLabel="Cambiar entre lista y mapa"
                    value={mobileView}
                    onChange={setMobileView}
                    options={[
                      { id: 'list', label: 'Lista', count: sortedResults.length },
                      { id: 'map', label: 'Mapa' },
                    ]}
                  />
                </div>
              </div>

              <div className={mobileView === 'map' ? 'block' : 'hidden lg:block'}>
                <SurfaceCard padding="none" className="overflow-hidden">
                  {/* Explicit height container required for GoogleMap */}
                  <div className="h-[360px] sm:h-[430px] w-full relative">
                    <APIProvider apiKey={mapsApiKey} language="es" region="ES">
                      <GoogleMap
                        defaultCenter={searchCenter}
                        defaultZoom={getZoomForRadius(radiusMeters)}
                        mapId="DEMO_MAP_ID"
                        internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
                        gestureHandling="greedy"
                        streetViewControl={false}
                        mapTypeControl={false}
                        className="h-full w-full"
                      >
                        <MapCameraController
                          center={searchCenter}
                          zoom={getZoomForRadius(radiusMeters)}
                          focusedLocation={selectedSupermarket?.location ?? null}
                        />

                        {/* Search Center Marker */}
                        <AdvancedMarker position={searchCenter} title="Punto de búsqueda">
                          <Pin
                            background="#0B2F50"
                            borderColor="#FFFFFF"
                            glyphColor="#FFFFFF"
                          />
                        </AdvancedMarker>

                      {/* Supermarket Markers */}
                      {sortedResults.map((place, index) => {
                        const isSelected = place.id === selectedId;
                        return (
                          <AdvancedMarker
                            key={place.id}
                            position={place.location}
                            title={place.name}
                            onClick={() => setSelectedId(place.id)}
                          >
                            <Pin
                              background={isSelected ? '#B45309' : '#0F6B4A'}
                              borderColor="#FFFFFF"
                              glyphColor="#FFFFFF"
                              glyph={String(index + 1)}
                            />
                          </AdvancedMarker>
                        );
                      })}

                      {selectedSupermarket && (
                        <InfoWindow
                          position={selectedSupermarket.location}
                          onCloseClick={() => setSelectedId(null)}
                        >
                          <div className="max-w-[240px] p-1 space-y-2 text-ink">
                            <p className="font-display font-bold text-base leading-snug">
                              {selectedSupermarket.name}
                            </p>
                            <p className="text-xs text-ink-secondary">{selectedSupermarket.address}</p>
                            <p className="text-xs font-semibold text-brand tabular-nums">
                              A {formatDistance(selectedSupermarket.distanceMeters)}
                              {selectedSupermarket.openNow === true
                                ? ' · Abierto ahora'
                                : selectedSupermarket.openNow === false
                                  ? ' · Cerrado ahora'
                                  : ''}
                            </p>
                            <div className="flex flex-wrap gap-2 pt-1">
                              <a
                                href={selectedSupermarket.directionsUri}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 rounded-lg bg-brand px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-brand-hover"
                              >
                                Cómo llegar
                              </a>
                              <a
                                href={selectedSupermarket.googleMapsUri}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 rounded-lg border border-line-strong bg-surface px-2.5 py-1.5 text-xs font-semibold text-ink hover:bg-surface-subtle"
                              >
                                Ver ficha
                              </a>
                            </div>
                          </div>
                        </InfoWindow>
                      )}
                    </GoogleMap>
                  </APIProvider>
                </div>
              </SurfaceCard>
              </div>

              <div className={mobileView === 'list' ? 'block' : 'hidden lg:block'}>
              {sortedResults.length === 0 ? (
                <EmptyState
                  icon={<Store className="h-6 w-6" />}
                  title={`No se han encontrado supermercados en un radio de ${radiusMeters / 1000} km`}
                  description="Prueba a ampliar la distancia a 5 km o 10 km, o revisa el nombre de la población escrita."
                />
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {sortedResults.map((place, index) => {
                    const isSelected = place.id === selectedId;
                    return (
                      <article
                        key={place.id}
                        className={`rounded-2xl bg-surface border p-5 flex flex-col justify-between gap-4 transition-[border-color,box-shadow] duration-150 ${
                          isSelected
                            ? 'border-brand ring-2 ring-brand/20'
                            : 'border-line hover:border-brand/45 shadow-[0_1px_2px_rgba(11,47,80,0.035)]'
                        }`}
                      >
                        <div className="space-y-2">
                          <div className="flex items-start justify-between gap-3">
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedId(place.id);
                                setMobileView('map');
                              }}
                              className="text-left group cursor-pointer"
                            >
                              <span className="text-xs font-semibold text-brand tabular-nums">
                                #{index + 1} · A {formatDistance(place.distanceMeters)}
                              </span>
                              <h3 className="font-display text-lg font-extrabold text-navy group-hover:text-brand mt-0.5 transition-colors">
                                {place.name}
                              </h3>
                            </button>

                            {place.rating !== null && (
                              <div className="flex items-center gap-1 text-sm font-semibold text-ink shrink-0 tabular-nums">
                                <Star className="h-4 w-4 text-warning fill-warning" />
                                {place.rating.toFixed(1).replace('.', ',')}
                                {place.userRatingCount ? (
                                  <span className="text-xs font-normal text-ink-muted">
                                    ({place.userRatingCount})
                                  </span>
                                ) : null}
                              </div>
                            )}
                          </div>

                          <p className="text-sm text-ink-secondary">{place.address}</p>

                          {(place.openNow !== null || place.openingHoursToday) && (
                            <p className="flex items-start gap-1.5 text-sm">
                              <Clock className="h-4 w-4 shrink-0 mt-0.5 text-ink-muted" />
                              <span>
                                {place.openNow === true && (
                                  <strong className="text-success">Abierto ahora</strong>
                                )}
                                {place.openNow === false && (
                                  <strong className="text-danger">Cerrado ahora</strong>
                                )}
                                {place.openNow !== null && place.openingHoursToday ? ' · ' : ''}
                                {place.openingHoursToday && (
                                  <span className="text-ink-muted">{place.openingHoursToday}</span>
                                )}
                              </span>
                            </p>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-2.5 pt-3 border-t border-line-subtle">
                          <a
                            href={place.directionsUri}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl bg-brand px-4 py-2.5 text-sm font-semibold text-white hover:bg-brand-hover active:bg-brand-active transition-colors whitespace-nowrap"
                          >
                            <Navigation className="h-4 w-4" />
                            <span>Cómo llegar</span>
                          </a>
                          <a
                            href={place.googleMapsUri}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl border border-line-strong bg-surface px-4 py-2.5 text-sm font-semibold text-ink hover:bg-surface-subtle transition-colors whitespace-nowrap"
                          >
                            <ExternalLink className="h-4 w-4" />
                            <span>Ver en Google Maps</span>
                          </a>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
              </div>
            </div>
          )}

          {!hasSearched && !loading && (
            <EmptyState
              icon={<MapPin className="h-6 w-6" />}
              title="Elige cómo quieres buscar supermercados cercanos"
              description="Pulsa en «Usar mi ubicación actual» si estás fuera o escribe arriba tu población o código postal para ver el mapa con tiendas reales."
            />
          )}

          <p className="text-xs text-ink-muted text-center">
            Información de mapas y establecimientos proporcionada por Google Maps Platform.
          </p>
        </>
      )}
    </div>
  );
}
