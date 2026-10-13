import React from 'react';

export interface AddressMapProps {
  latitude: number;
  longitude: number;
  onLocationChange: (latitude: number, longitude: number) => void;
  interactive?: boolean;
  height?: number;
  showZoomControls?: boolean;
  markerVisible?: boolean;
}

export default function AddressMap(_props: AddressMapProps) {
  return null;
}
