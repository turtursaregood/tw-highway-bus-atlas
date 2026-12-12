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
        if (tileErrors >= 3 && tileLayer === layer && map.hasLayer(layer)) {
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
  let roads = null;

  async function setRoadsOnly(enabled) {
    if (enabled) {
      const { addRoadLayer } = await import('./roads.js');
      roads = await addRoadLayer(map);
      // Leaflet otherwise loses its zoom limit when the raster layer is removed.
      map.setMaxZoom(19);
      map.removeLayer(tileLayer);
    } else if (roads) {
      tileLayer.addTo(map);
      map.setMaxZoom(undefined);
      map.removeLayer(roads);
      roads = null;
    }
    containerEl.classList.toggle('atlas-roads', enabled);
  }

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
  let stopSelectHandler = null;
  let showStopLabels = true;

  /**
   * Project polyline coordinates and decimate sub-threshold segments at the current zoom.
   */
  function projectAndDecimate(latLngs, minSegPx = 6) {
    if (!latLngs.length) return [];
    const pts = [map.latLngToLayerPoint(latLngs[0])];
    if (latLngs.length === 1) return pts;
    for (let i = 1; i < latLngs.length - 1; i++) {
      const point = map.latLngToLayerPoint(latLngs[i]);
      if (point.distanceTo(pts[pts.length - 1]) >= minSegPx) {
        pts.push(point);
      }
    }
    const lastProjected = map.latLngToLayerPoint(latLngs[latLngs.length - 1]);
    if (pts.length === 1 || lastProjected.distanceTo(pts[pts.length - 1]) > 0.5) {
      pts.push(lastProjected);
    }
    return pts;
  }

  /**
   * Shift a projected polyline by per-vertex offsets (positive = left normal) with miter clamping.
   */
  function applyVertexOffsets(pts, offsets) {
    if (pts.length < 2) return pts.map((p) => map.layerPointToLatLng(p));

    const segNormals = [];
    for (let i = 0; i < pts.length - 1; i++) {
      const dx = pts[i + 1].x - pts[i].x;
      const dy = pts[i + 1].y - pts[i].y;
      const len = Math.hypot(dx, dy) || 1;
      segNormals.push({ x: -dy / len, y: dx / len });
    }

    const offsetLatLngs = [];
    for (let i = 0; i < pts.length; i++) {
      const off = offsets[i] || 0;
      if (Math.abs(off) < 0.05) {
        offsetLatLngs.push(map.layerPointToLatLng(pts[i]));
        continue;
      }

      let nx = 0;
      let ny = 0;
      let scale = off;
      const maxMiter = 1.8 * Math.abs(off);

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
          scale = off / dot;
          if (Math.abs(scale) > maxMiter) {
            scale = Math.sign(off) * maxMiter;
          }
        }
      }

      const shifted = L.point(pts[i].x + nx * scale, pts[i].y + ny * scale);
      offsetLatLngs.push(map.layerPointToLatLng(shifted));
    }

    return offsetLatLngs;
  }

  /**
   * Compute true local overlap parallel offsets using a screen-space grid so
   * routes are only offset where they actually share a corridor with other visible routes.
   */
  function updateAllRouteOffsets() {
    if (routeRecords.length === 0) return;

    const CELL = 18;
    const STEP_PX = 10;
    const globalOrder = new Map();

    routeRecords.forEach((rec) => {
      if (!globalOrder.has(rec.groupKey)) {
        globalOrder.set(rec.groupKey, globalOrder.size);
      }
    });

    if (globalOrder.size <= 1) {
      routeRecords.forEach((rec) => {
        rec.polyline.setLatLngs(rec.rawLatLngs);
      });
      return;
    }

    // Only vertices need offsets. Index their cells first, then send each sample
    // to nearby vertices instead of allocating cells along long empty segments.
    const projectedList = routeRecords.map((rec) => projectAndDecimate(rec.rawLatLngs));
    const grid = new Map();
    for (const pts of projectedList) {
      for (const p of pts) {
        const cx = Math.floor(p.x / CELL);
        const cy = Math.floor(p.y / CELL);
        let column = grid.get(cx);
        if (!column) {
          column = new Map();
          grid.set(cx, column);
        }
        if (!column.has(cy)) column.set(cy, new Set());
      }
    }

    routeRecords.forEach((rec, idx) => {
      const pts = projectedList[idx];
      const order = globalOrder.get(rec.groupKey);
      let lastX = null;
      let lastY = null;

      function addSample(x, y) {
        const cx = Math.floor(x / CELL);
        const cy = Math.floor(y / CELL);
        if (cx === lastX && cy === lastY) return;
        lastX = cx;
        lastY = cy;
        for (let col = cx - 1; col <= cx + 1; col++) {
          const column = grid.get(col);
          if (!column) continue;
          for (let row = cy - 1; row <= cy + 1; row++) {
            column.get(row)?.add(order);
          }
        }
      }

      for (let i = 0; i < pts.length; i++) {
        addSample(pts[i].x, pts[i].y);
        if (i < pts.length - 1) {
          const dist = pts[i].distanceTo(pts[i + 1]);
          const steps = Math.floor(dist / STEP_PX);
          for (let s = 1; s < steps; s++) {
            const t = s / steps;
            const x = pts[i].x + (pts[i + 1].x - pts[i].x) * t;
            const y = pts[i].y + (pts[i + 1].y - pts[i].y) * t;
            addSample(x, y);
          }
        }
      }
    });

    routeRecords.forEach((rec, idx) => {
      const pts = projectedList[idx];
      if (pts.length < 2) {
        rec.polyline.setLatLngs(rec.rawLatLngs);
        return;
      }

      const order = globalOrder.get(rec.groupKey);
      let offsets = pts.map((p) => {
        const cx = Math.floor(p.x / CELL);
        const cy = Math.floor(p.y / CELL);
        const localGroups = grid.get(cx).get(cy);
        if (localGroups.size <= 1) return 0;

        // Each vertex contributes its own group. Count earlier groups to get
        // the same slot as sorting by global order, without sorting per point.
        let localIdx = 0;
        for (const other of localGroups) {
          if (other < order) localIdx++;
        }
        const spacing = localGroups.size > 5 ? 4 : 4.5;
        return (localIdx - (localGroups.size - 1) / 2) * spacing;
      });

      // Smooth offset transitions where corridors merge or diverge
      for (let pass = 0; pass < 3; pass++) {
        const next = new Array(offsets.length);
        next[0] = offsets[0];
        next[offsets.length - 1] = offsets[offsets.length - 1];
        for (let i = 1; i < offsets.length - 1; i++) {
          next[i] = 0.25 * offsets[i - 1] + 0.5 * offsets[i] + 0.25 * offsets[i + 1];
        }
        offsets = next;
      }

      rec.polyline.setLatLngs(applyVertexOffsets(pts, offsets));
    });
  }

  function updateStopTooltips() {
    const showAll = map.getZoom() >= 13;
    stopRecords.forEach(({ marker, stop, isSelected }) => {
      const shouldPermanent = showStopLabels && Boolean(stop.major || isSelected || showAll);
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

  function setShowStopLabels(visible) {
    showStopLabels = Boolean(visible);
    updateStopTooltips();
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
  function renderRoutes(routeFeatures, onRouteSelect, routeDirection = 'southbound', stops = []) {
    routeLayerGroup.clearLayers();
    routeLayersById.clear();
    routeRecords = [];

    const groupByBase = routeFeatures.length > 5;
    const terminals = stops.filter((stop) => stop.historicalTerminal);

    routeFeatures.forEach((feature) => {
      const props = feature.properties;
      const isDiscontinued = props.status === 'discontinued';
      const groupKey = groupByBase ? getBaseRouteNumber(props.id) : props.id;

      const coords =
        routeDirection === 'northbound' && Array.isArray(props.return_coordinates)
          ? props.return_coordinates
          : feature.geometry.coordinates;

      // GeoJSON coordinates are [lng, lat]; Leaflet requires [lat, lng].
      const rawLatLngs = coords.map(([lng, lat]) => [lat, lng]);
      const terminal = terminals.find((stop) => stop.routes.includes(props.id));
      if (terminal && rawLatLngs.length) {
        const index = routeDirection === 'northbound' ? rawLatLngs.length - 1 : 0;
        rawLatLngs[index] = [terminal.lat, terminal.lng];
      }

      const polyline = L.polyline([], {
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
      // Both the route list and a map click can open the same popup.
      polyline.on('popupopen', () => onRouteSelect?.(props.id));
      polyline.on('popupclose', () => onRouteSelect?.(null));

      routeLayersById.set(props.id, polyline);
      routeRecords.push({ polyline, rawLatLngs, groupKey });
    });

    // Attach only the final geometry so Leaflet draws each route once.
    updateAllRouteOffsets();
    routeRecords.forEach(({ polyline }) => polyline.addTo(routeLayerGroup));
  }

  /**
   * Render stop markers on top of routes and highlight the currently selected stop.
   */
  function renderStops(stops, activeStopId, onStopSelect) {
    // Nearby years often have identical stops. Reuse their layers only when
    // the data, draw order, selection and click handler are all unchanged.
    if (
      stopSelectHandler === onStopSelect &&
      stops.length === stopRecords.length &&
      stopRecords.every(
        ({ stop, isSelected }, i) => stop === stops[i] && isSelected === (stop.id === activeStopId)
      )
    ) {
      // A redraw normally dismisses transient hover and focus labels.
      for (const { marker } of stopRecords) {
        if (marker.isTooltipOpen() && !marker.getTooltip().options.permanent) {
          marker.closeTooltip();
        }
      }
      return;
    }

    stopSelectHandler = onStopSelect;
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
    setRoadsOnly,
    setView,
    setShowStopLabels,
    renderRoutes,
    renderStops,
    focusRoute,
    closeRoutePopup: () => map.closePopup(),
    focusStop,
    invalidateSize,
  };
}
