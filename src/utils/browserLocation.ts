export interface BrowserCoordinates {
  latitude: number;
  longitude: number;
}

export function getBrowserCurrentPosition(): Promise<BrowserCoordinates> {
  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    return Promise.reject(new Error('Browser location is unavailable. Use a secure connection or choose a location manually.'));
  }

  return new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => resolve({ latitude: coords.latitude, longitude: coords.longitude }),
      (error) => reject(Object.assign(new Error(error.message), { code: error.code })),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 },
    );
  });
}

export function getBrowserLocationError(error: unknown): string {
  const locationError = error as { code?: number; message?: string };
  if (locationError?.code === 1) return 'Location permission was denied. Allow location access in your browser settings, or choose a location manually.';
  if (locationError?.code === 2) return 'Your current location is unavailable. Check your device location settings, or choose a location manually.';
  if (locationError?.code === 3 || locationError?.message?.toLowerCase().includes('timed out')) return 'Finding your location took too long. Try again or choose a location manually.';
  return locationError?.message || 'Unable to get your current location. Choose a location manually.';
}
