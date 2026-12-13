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
      (this.listeners[name] ||= []).push(handler);
      return { remove: () => { this.listeners[name] = this.listeners[name].filter((other) => other !== handler); } };
    }
    setCenter(center) { this.center = center; }
    setZoom(zoom) { this.zoom = zoom; (this.zooms ||= []).push(zoom); }
    setOptions(options) { Object.assign(this.options, options); }
    getZoom() { return this.zoom; }
    // Zooms as close as the points allow (`fitZoom`), within maxZoom, then reports idle. Like Google, a map
    // that hasn't been idle yet frames later, with whatever maxZoom is set by then.
    fitBounds() {
      state.fits += 1;
      const apply = () => this.setZoom(Math.min(state.fitZoom ?? window.fakeFitZoom ?? 14, this.options.maxZoom ?? 22));
      if (this.ready) apply();
      setTimeout(() => {
        if (!this.ready) apply();
        this.ready = true;
        this.listeners.idle?.slice().forEach((handler) => handler());
      });
    }
  }

  class AdvancedMarkerElement extends HTMLElement {
    constructor(options = {}) {
      super();
      this.tabIndex = 0;
      this.setAttribute('role', 'button');
      this.setAttribute('aria-label', options.title || '');
      this.style.display = 'inline-block';
      if (options.content) this.append(options.content);
      this.addEventListener('click', () => this.dispatchEvent(new Event('gmp-click'))); // as the real marker does
      if (options.map) this.map = options.map;
    }
    set map(map) {
      if (map) map.layer.append(this);
      else this.remove();
    }
    set zIndex(value) { this.dataset.z = String(value); }
  }
  customElements.define('fake-marker', AdvancedMarkerElement);

  class Polyline {
    constructor(options) { this.options = options; state.lines.push(this); }
    setMap(map) { if (!map) state.lines.splice(state.lines.indexOf(this), 1); }
  }

  class LatLngBounds { extend() {} }

  class InfoWindow {
    setContent(node) { this.content = node; }
    setHeaderContent(node) { this.header = node; }
    open({ map }) {
      this.close();
      this.box = document.createElement('div');
      this.box.className = 'map-infowindow';
      if (this.header) {
        const header = document.createElement('div');
        header.className = 'map-infowindow-header';
        header.append(this.header);
        this.box.append(header);
      }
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
