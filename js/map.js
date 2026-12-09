const TILE_URLS = {
  light: 'https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png',
  dark: 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png',
};

const FALLBACK_TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';

const TILE_ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> &copy; <a href="https://carto.com/attributions">CARTO</a>';

const FALLBACK_ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';

/**
 * Create and manage the Leaflet map, base tile layers, parallel-offset route polylines,
 * and interactive stop markers.
 */
export function createBusMap(containerId, { center, zoom, isDark }) {
  const map = L.map(containerId, {
    center,
    zoom,
    zoomControl: true,
  });

  const containerEl = map.getContainer();
  let tileLayer = null;
  let currentDark = isDark;

  function createTileLayer(dark, useFallback = false) {
    const url = useFallback ? FALLBACK_TILE_URL : dark ? TILE_URLS.dark : TILE_URLS.light;
    const options = {
      attribution: useFallback ? FALLBACK_ATTRIBUTION : TILE_ATTRIBUTION,
      maxZoom: 19,
    };
    if (!useFallback) {
      options.subdomains = 'abcd';
    }

    containerEl.classList.toggle('osm-dark-fallback', useFallback && dark);

    const layer = L.tileLayer(url, options);
    if (!useFallback) {
      let tileLoaded = false;
      let tileErrors = 0;

      layer.on('tileload', () => {
        tileLoaded = true;
      });

      layer.on('tileerror', () => {
        if (tileLoaded) return;
        tileErrors += 1;
        if (tileErrors >= 3 && tileLayer === layer) {
          console.warn('CartoDB tiles failed to load; falling back to OpenStreetMap tiles.');
          map.removeLayer(layer);
          tileLayer = createTileLayer(currentDark, true).addTo(map);
          tileLayer.bringToBack();
        }
      });
    }

    return layer;
  }

  tileLayer = createTileLayer(isDark).addTo(map);

  // Re-measure map container after Tailwind CDN async styles settle or container resizes
  requestAnimationFrame(() => map.invalidateSize());
  setTimeout(() => map.invalidateSize(), 250);
  if (typeof ResizeObserver !== 'undefined') {
    const resizeObserver = new ResizeObserver(() => {
      map.invalidateSize();
    });
    resizeObserver.observe(containerEl);
  }

  const routeLayerGroup = L.layerGroup().addTo(map);
  const stopLayerGroup = L.layerGroup().addTo(map);

  const routeLayersById = new Map();
  const stopLayersById = new Map();

  function setTheme(dark) {
    currentDark = dark;
    if (tileLayer) {
      map.removeLayer(tileLayer);
    }
    tileLayer = createTileLayer(dark).addTo(map);
    tileLayer.bringToBack();
  }

  function setView(nextCenter, nextZoom) {
    map.setView(nextCenter, nextZoom);
  }

  function formatYearSpan(props) {
    return props.end_year
      ? `${props.start_year} – ${props.end_year}`
      : `${props.start_year} – 營運中`;
  }

  function buildRoutePopupHtml(props) {
    const isDiscontinued = props.status === 'discontinued';
    const badgeClass = isDiscontinued
      ? 'background:#f3e8ff;color:#7e22ce;'
      : 'background:#dcfce7;color:#15803d;';
    const badgeLabel = isDiscontinued ? '歷史停駛' : '現行營運';

    return `
      <div style="min-width:210px;font-family:system-ui,sans-serif;">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:4px;">
          <strong style="font-size:14px;">${props.name}</strong>
          <span style="${badgeClass}font-size:11px;font-weight:600;padding:2px 8px;border-radius:9999px;">${badgeLabel}</span>
        </div>
        <div style="font-size:12px;opacity:0.85;margin-bottom:4px;">
          業者：${props.operator} ・ 年份：${formatYearSpan(props)}
        </div>
        <div style="font-size:12px;line-height:1.45;">
          ${props.description || ''}
        </div>
      </div>
    `;
  }

  /**
   * Render visible routes with dynamic centered parallel offsets so overlapping
   * freeway segments remain visually distinct.
   */
  function renderRoutes(routeFeatures, onRouteSelect) {
    routeLayerGroup.clearLayers();
    routeLayersById.clear();

    const count = routeFeatures.length;
    const spacingPx = 6;

    routeFeatures.forEach((feature, index) => {
      const props = feature.properties;
      const isDiscontinued = props.status === 'discontinued';
      const offset = count > 1 ? (index - (count - 1) / 2) * spacingPx : 0;

      // GeoJSON coordinates are [lng, lat]; Leaflet requires [lat, lng].
      const latLngs = feature.geometry.coordinates.map(([lng, lat]) => [lat, lng]);

      const polyline = L.polyline(latLngs, {
        color: props.color || '#2563eb',
        weight: 4,
        opacity: isDiscontinued ? 0.78 : 0.92,
        dashArray: isDiscontinued ? '8, 8' : null,
        offset,
        lineJoin: 'round',
        lineCap: 'round',
      });

      polyline.bindPopup(buildRoutePopupHtml(props));

      polyline.on('mouseover', () => {
        polyline.setStyle({ weight: 6, opacity: 1 });
      });
      polyline.on('mouseout', () => {
        polyline.setStyle({ weight: 4, opacity: isDiscontinued ? 0.78 : 0.92 });
      });
      polyline.on('click', () => {
        if (onRouteSelect) onRouteSelect(props.id);
      });

      polyline.addTo(routeLayerGroup);
      routeLayersById.set(props.id, polyline);
    });
  }

  /**
   * Render stop markers on top of routes and highlight the currently selected stop.
   */
  function renderStops(stops, activeStopId, onStopSelect) {
    stopLayerGroup.clearLayers();
    stopLayersById.clear();

    stops.forEach((stop) => {
      const isSelected = stop.id === activeStopId;
      const marker = L.circleMarker([stop.lat, stop.lng], {
        radius: isSelected ? 8 : 6,
        color: isSelected ? '#1d4ed8' : '#0f172a',
        weight: isSelected ? 3 : 2,
        fillColor: isSelected ? '#60a5fa' : '#ffffff',
        fillOpacity: 1,
      });

      marker.bindTooltip(stop.name, {
        direction: 'top',
        offset: [0, -6],
      });

      marker.on('click', () => {
        if (onStopSelect) onStopSelect(stop.id);
      });

      marker.addTo(stopLayerGroup);
      stopLayersById.set(stop.id, marker);
    });
  }

  function focusRoute(routeId) {
    const layer = routeLayersById.get(routeId);
    if (!layer) return;
    map.fitBounds(layer.getBounds(), { padding: [36, 36] });
    layer.openPopup();
  }

  function focusStop(stopId) {
    const layer = stopLayersById.get(stopId);
    if (!layer) return;
    map.panTo(layer.getLatLng(), { animate: true });
    layer.openTooltip();
  }

  function invalidateSize() {
    map.invalidateSize();
  }

  return {
    setTheme,
    setView,
    renderRoutes,
    renderStops,
    focusRoute,
    focusStop,
    invalidateSize,
  };
}
