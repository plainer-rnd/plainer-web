// Stands in for the Google Maps JavaScript API: just enough DOM for the tests to see pins, lines and popups.
// Tests can inspect window.fakeMaps and call window.gm_authFailure() the way Google does for a refused key.
(() => {
  const state = (window.fakeMaps = { maps: [], lines: [], fits: 0 });

  class Map {
    constructor(div, options) {
      this.div = div;
      this.options = options;
      this.listeners = {};
      this.zoom = options.zoom || 1;
      this.layer = document.createElement('div');
      this.layer.className = 'fake-map';
      this.layer.style.minHeight = '10px';
      div.append(this.layer);
      state.maps.push(this);
    }
    addListener(name, handler) {
      this.listeners[name] = handler;
      return { remove: () => { delete this.listeners[name]; } };
    }
    setCenter(center) { this.center = center; }
    setZoom(zoom) { this.zoom = zoom; }
    getZoom() { return this.zoom; }
    fitBounds() { state.fits += 1; }
  }

  class AdvancedMarkerElement extends HTMLElement {
    constructor(options = {}) {
      super();
      this.clicks = [];
      this.tabIndex = 0;
      this.setAttribute('role', 'button');
      this.setAttribute('aria-label', options.title || '');
      this.style.display = 'inline-block';
      if (options.content) this.append(options.content);
      this.addEventListener('click', () => this.clicks.forEach((handler) => handler()));
      if (options.map) this.map = options.map;
    }
    set map(map) {
      if (map) map.layer.append(this);
      else this.remove();
    }
    set zIndex(value) { this.dataset.z = String(value); }
    addListener(name, handler) { if (name === 'click') this.clicks.push(handler); }
  }
  customElements.define('fake-marker', AdvancedMarkerElement);

  class Polyline {
    constructor(options) { this.options = options; state.lines.push(this); }
    setMap(map) { if (!map) state.lines.splice(state.lines.indexOf(this), 1); }
  }

  class LatLngBounds { extend() {} }

  class InfoWindow {
    setContent(node) { this.content = node; }
    open({ map }) {
      this.close();
      this.box = document.createElement('div');
      this.box.className = 'map-infowindow';
      this.box.append(this.content);
      map.layer.append(this.box);
    }
    close() { this.box?.remove(); }
  }

  window.google = {
    maps: { Map, Polyline, LatLngBounds, InfoWindow, marker: { AdvancedMarkerElement }, importLibrary: async () => ({}) },
  };
  const callback = new URL(document.currentScript.src).searchParams.get('callback');
  window[callback]();
})();
