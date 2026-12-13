// Loads the Google Maps JavaScript API once, only when something needs a map.
import { googleMaps } from './config.js';

const CALLBACK = 'plainerMapsReady';
const failureHandlers = new Set();
let loading = null;
let refused = false;

// Google calls this, possibly after maps are already on screen, when it rejects the key or the referrer.
window.gm_authFailure = () => {
  refused = true;
  failureHandlers.forEach((handler) => handler());
};

export function onMapsFailure(handler) {
  failureHandlers.add(handler);
  return () => failureHandlers.delete(handler);
}

export function loadGoogleMaps() {
  // Without a map ID Google draws the map but none of the pins.
  if (refused || !googleMaps.apiKey || !googleMaps.mapId) return Promise.reject(new Error('Google Maps is not available'));
  loading ??= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    const query = new URLSearchParams({ key: googleMaps.apiKey, v: 'weekly', loading: 'async', libraries: 'marker', callback: CALLBACK });
    window[CALLBACK] = async () => {
      await Promise.all([window.google.maps.importLibrary('maps'), window.google.maps.importLibrary('marker')]);
      resolve(window.google.maps);
    };
    script.src = `https://maps.googleapis.com/maps/api/js?${query}`;
    script.async = true;
    script.onerror = () => { loading = null; script.remove(); reject(new Error('Google Maps failed to load')); };
    document.head.append(script);
  });
  return loading;
}
