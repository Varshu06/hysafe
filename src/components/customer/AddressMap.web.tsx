import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import React, { useEffect, useRef } from 'react';
import type { AddressMapProps } from './AddressMap';

const locationPin = L.divIcon({
  className: 'hysafe-leaflet-marker',
  html: '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="42" viewBox="0 0 32 42" aria-hidden="true"><path d="M16 1C7.7 1 1 7.7 1 16c0 11 15 25 15 25s15-14 15-25C31 7.7 24.3 1 16 1Z" fill="#0284C7" stroke="#fff" stroke-width="2"/><circle cx="16" cy="16" r="5" fill="#fff"/></svg>',
  iconSize: [32, 42],
  iconAnchor: [16, 41],
});

export default function AddressMap({ latitude, longitude, onLocationChange, interactive = true, height, showZoomControls = true, markerVisible = true }: AddressMapProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markerRef = useRef<L.Marker | null>(null);
  const markerVisibleRef = useRef(markerVisible);
  markerVisibleRef.current = markerVisible;
  const changeHandlerRef = useRef(onLocationChange);
  changeHandlerRef.current = onLocationChange;

  useEffect(() => {
    const container = containerRef.current;
    if (!container || mapRef.current) return;

    const map = L.map(container, { zoomControl: false, scrollWheelZoom: true }).setView([latitude, longitude], 15);
    mapRef.current = map;
    const handleResize = () => map.invalidateSize({ pan: false });
    const resizeObserver = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(handleResize) : null;
    resizeObserver?.observe(container);
    if (!resizeObserver && typeof window !== 'undefined') window.addEventListener('resize', handleResize);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    }).addTo(map);

    const marker = L.marker([latitude, longitude], {
      icon: locationPin,
      draggable: interactive,
      title: interactive ? 'Drag to set your delivery location' : 'Delivery location',
    }).addTo(map);
    markerRef.current = marker;
    marker.setOpacity(markerVisibleRef.current ? 1 : 0);
    if (marker.getElement()) marker.getElement()!.style.pointerEvents = markerVisibleRef.current ? 'auto' : 'none';
    const reportLocation = (point: L.LatLng) => changeHandlerRef.current(point.lat, point.lng);
    const handleClick = (event: L.LeafletMouseEvent) => {
      if (!interactive) return;
      marker.setLatLng(event.latlng);
      reportLocation(event.latlng);
    };
    const handleDragEnd = () => reportLocation(marker.getLatLng());
    if (interactive) {
      map.on('click', handleClick);
      marker.on('dragend', handleDragEnd);
    }

    return () => {
      map.off('click', handleClick);
      marker.off('dragend', handleDragEnd);
      resizeObserver?.disconnect();
      if (!resizeObserver && typeof window !== 'undefined') window.removeEventListener('resize', handleResize);
      map.remove();
      mapRef.current = null;
      markerRef.current = null;
    };
  }, [interactive]);

  useEffect(() => {
    const marker = markerRef.current;
    marker?.setOpacity(markerVisible ? 1 : 0);
    const element = marker?.getElement();
    if (element) element.style.pointerEvents = markerVisible ? 'auto' : 'none';
  }, [markerVisible]);

  useEffect(() => {
    const map = mapRef.current;
    const marker = markerRef.current;
    if (!map || !marker || !Number.isFinite(latitude) || !Number.isFinite(longitude)) return;
    const position: L.LatLngExpression = [latitude, longitude];
    marker.setLatLng(position);
    map.setView(position, Math.max(map.getZoom(), 15));
  }, [latitude, longitude]);

  return <div style={{ position: 'relative', width: '100%', height: height ?? '100%', minHeight: height ?? 260, ...(height ? {} : { flex: 1 }) }}>
    <div ref={containerRef} style={{ width: '100%', height: '100%', minHeight: height ?? 260 }} />
    {showZoomControls && <div style={{ position: 'absolute', zIndex: 500, right: 14, top: '42%', display: 'flex', flexDirection: 'column', gap: 1, borderRadius: 8, overflow: 'hidden', boxShadow: '0 1px 5px rgba(0,0,0,.45)' }}>
      {([['+', 'Zoom in'], ['−', 'Zoom out']] as const).map(([label, title], index) => <button key={title} type="button" aria-label={title} title={title} onClick={() => index === 0 ? mapRef.current?.zoomIn() : mapRef.current?.zoomOut()} style={{ width: 42, height: 42, border: 0, background: '#fff', color: '#222', fontSize: 24, lineHeight: 1, cursor: 'pointer' }}>{label}</button>)}
    </div>}
  </div>;
}
