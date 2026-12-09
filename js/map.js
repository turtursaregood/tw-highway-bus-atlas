const PRIMARY_TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const PRIMARY_ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';

const FALLBACK_TILE_URL =
  'https://wmts.nlsc.gov.tw/wmts/EMAP/default/GoogleMapsCompatible/{z}/{y}/{x}';
const FALLBACK_ATTRIBUTION = '&copy; 內政部國土測繪中心';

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

  function applyBasemapThemeClass(dark) {
    containerEl.classList.toggle('atlas-basemap-dark', dark);
    containerEl.classList.toggle('atlas-basemap-light', !dark);
  }

  function createTileLayer(useFallback = false) {
    const url = useFallback ? FALLBACK_TILE_URL : PRIMARY_TILE_URL;
    const options = {
      attribution: useFallback ? FALLBACK_ATTRIBUTION : PRIMARY_ATTRIBUTION,
      maxZoom: useFallback ? 18 : 19,
    };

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
          console.warn('OpenStreetMap tiles failed to load; falling back to NLSC EMAP tiles.');
          map.removeLayer(layer);
          tileLayer = createTileLayer(true).addTo(map);
          tileLayer.bringToBack();
        }
      });
    }

    return layer;
  }

  applyBasemapThemeClass(isDark);
  tileLayer = createTileLayer(false).addTo(map);

  // Re-measure map container after Tailwind CDN async styles settle or container resizes
  requestAnimationFrame(() => map.invalidateSize());
  setTimeout(() => map.invalidateSize(), 250);
  if (typeof ResizeObserver !== 'undefined') {
    const resizeObserver = new ResizeObserver(() => {
      map.invalidateSize();
    });
    resizeObserver.observe(containerEl);
  }

  const stopsPane = map.createPane('stopsPane');
  stopsPane.style.zIndex = '650';

  const routeLayerGroup = L.layerGroup().addTo(map);
  const stopLayerGroup = L.layerGroup().addTo(map);

  const routeLayersById = new Map();
  const stopLayersById = new Map();
  let routeRecords = [];
  let stopRecords = [];

  /**
   * Compute loop-free parallel offset latLngs in screen pixel coordinates,
   * decimating sub-offset segments at the current zoom and clamping miter spikes.
   */
  function computeOffsetLatLngs(latLngs, offsetPx) {
    if (!offsetPx || latLngs.length < 2) {
      return latLngs;
    }

    const minSegPx = Math.max(4, Math.abs(offsetPx) * 1.15);
    const projected = latLngs.map((ll) => map.latLngToLayerPoint(ll));

    const pts = [projected[0]];
    for (let i = 1; i < projected.length - 1; i++) {
      const last = pts[pts.length - 1];
      if (projected[i].distanceTo(last) >= minSegPx) {
        pts.push(projected[i]);
      }
    }
    const lastProjected = projected[projected.length - 1];
    if (pts.length === 1 || lastProjected.distanceTo(pts[pts.length - 1]) > 0.5) {
      pts.push(lastProjected);
    }

    if (pts.length < 2) {
      return latLngs;
    }

    const segNormals = [];
    for (let i = 0; i < pts.length - 1; i++) {
      const dx = pts[i + 1].x - pts[i].x;
      const dy = pts[i + 1].y - pts[i].y;
      const len = Math.hypot(dx, dy) || 1;
      segNormals.push({ x: -dy / len, y: dx / len });
    }

    const maxMiter = 1.8 * Math.abs(offsetPx);
    const offsetLatLngs = [];

    for (let i = 0; i < pts.length; i++) {
      let nx = 0;
      let ny = 0;
      let scale = offsetPx;

      if (i === 0) {
        nx = segNormals[0].x;
        ny = segNormals[0].y;
      } else if (i === pts.length - 1) {
        const lastN = segNormals[segNormals.length - 1];
        nx = lastN.x;
        ny = lastN.y;
      } else {
        const nPrev = segNormals[i - 1];
        const nNext = segNormals[i];
        const bx = nPrev.x + nNext.x;
        const by = nPrev.y + nNext.y;
        const bLen = Math.hypot(bx, by);

        if (bLen < 1e-4) {
          nx = nNext.x;
          ny = nNext.y;
        } else {
          nx = bx / bLen;
          ny = by / bLen;
          const dot = Math.max(nx * nPrev.x + ny * nPrev.y, 0.55);
          scale = offsetPx / dot;
          if (Math.abs(scale) > maxMiter) {
            scale = Math.sign(offsetPx) * maxMiter;
          }
        }
      }

      const shifted = L.point(pts[i].x + nx * scale, pts[i].y + ny * scale);
      offsetLatLngs.push(map.layerPointToLatLng(shifted));
    }

    return offsetLatLngs;
  }

  function updateAllRouteOffsets() {
    routeRecords.forEach(({ polyline, rawLatLngs, offsetPx }) => {
      polyline.setLatLngs(computeOffsetLatLngs(rawLatLngs, offsetPx));
    });
  }

  function updateStopTooltips() {
    const showAll = map.getZoom() >= 13;
    stopRecords.forEach(({ marker, stop, isSelected }) => {
      const shouldPermanent = Boolean(stop.major || isSelected || showAll);
      const existing = marker.getTooltip();
      if (existing && existing.options.permanent === shouldPermanent) {
        return;
      }
      marker.unbindTooltip();
      marker.bindTooltip(stop.name, {
        permanent: shouldPermanent,
        direction: 'top',
        offset: [0, -8],
        className: 'stop-label',
      });
    });
  }

  map.on('zoomend', () => {
    updateAllRouteOffsets();
    updateStopTooltips();
  });

  function setTheme(dark) {
    applyBasemapThemeClass(dark);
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

  function getBaseRouteNumber(id) {
    return String(id || '').replace(/[A-Za-z]+$/, '');
  }

  /**
   * Render visible routes with dynamic centered parallel offsets so overlapping
   * freeway segments remain visually distinct without self-intersecting loops.
   * When >5 routes are visible, routes sharing the same base route number (e.g. 1822/1822A,
   * 2011/2011B/2011C) share a single offset slot on overlapping segments.
   */
  function renderRoutes(routeFeatures, onRouteSelect, routeDirection = 'southbound') {
    routeLayerGroup.clearLayers();
    routeLayersById.clear();
    routeRecords = [];

    const count = routeFeatures.length;
    const groupByBase = count > 5;
    const baseOrder = [];
    if (groupByBase) {
      routeFeatures.forEach((f) => {
        const base = getBaseRouteNumber(f.properties.id);
        if (!baseOrder.includes(base)) {
          baseOrder.push(base);
        }
      });
    }

    const slotCount = groupByBase ? baseOrder.length : count;
    const spacingPx = slotCount > 5 ? 4 : 5;

    routeFeatures.forEach((feature, index) => {
      const props = feature.properties;
      const isDiscontinued = props.status === 'discontinued';
      const slotIndex = groupByBase
        ? baseOrder.indexOf(getBaseRouteNumber(props.id))
        : index;
      const offsetPx = slotCount > 1 ? (slotIndex - (slotCount - 1) / 2) * spacingPx : 0;

      const coords =
        routeDirection === 'northbound' && Array.isArray(props.return_coordinates)
          ? props.return_coordinates
          : feature.geometry.coordinates;

      // GeoJSON coordinates are [lng, lat]; Leaflet requires [lat, lng].
      const rawLatLngs = coords.map(([lng, lat]) => [lat, lng]);
      const displayLatLngs = computeOffsetLatLngs(rawLatLngs, offsetPx);

      const polyline = L.polyline(displayLatLngs, {
        color: props.color || '#2563eb',
        weight: 4,
        opacity: isDiscontinued ? 0.78 : 0.92,
        dashArray: isDiscontinued ? '8, 8' : null,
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
      routeRecords.push({ polyline, rawLatLngs, offsetPx });
    });
  }

  /**
   * Render stop markers on top of routes and highlight the currently selected stop.
   */
  function renderStops(stops, activeStopId, onStopSelect) {
    stopLayerGroup.clearLayers();
    stopLayersById.clear();
    stopRecords = [];

    stops.forEach((stop) => {
      const isSelected = stop.id === activeStopId;
      const marker = L.circleMarker([stop.lat, stop.lng], {
        pane: 'stopsPane',
        radius: isSelected ? 8 : stop.major ? 7 : 5.5,
        color: isSelected ? '#1d4ed8' : '#0f172a',
        weight: isSelected ? 3 : 2,
        fillColor: isSelected ? '#60a5fa' : '#ffffff',
        fillOpacity: 1,
      });

      marker.on('click', () => {
        if (onStopSelect) onStopSelect(stop.id);
      });

      marker.addTo(stopLayerGroup);
      stopLayersById.set(stop.id, marker);
      stopRecords.push({ marker, stop, isSelected });
    });

    updateStopTooltips();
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
