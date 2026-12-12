const gl = 'https://unpkg.com/maplibre-gl@5.6.2/dist/maplibre-gl';
const bridge = 'https://unpkg.com/@maplibre/maplibre-gl-leaflet@0.1.3/leaflet-maplibre-gl.js';

function loadAsset(url, css = false) {
  return new Promise((resolve, reject) => {
    const node = document.createElement(css ? 'link' : 'script');
    if (css) {
      node.rel = 'stylesheet';
      node.href = url;
    } else {
      node.src = url;
    }
    node.onload = resolve;
    node.onerror = () => reject(new Error('Unable to load ' + url));
    document.head.appendChild(node);
  });
}

function lines(id, sourceLayer, classes, color, width, minzoom = 0) {
  const filter = ['all', ['==', '$type', 'LineString'], ['in', 'class', ...classes]];
  if (sourceLayer === 'waterway') filter.push(['!=', 'brunnel', 'tunnel']);
  return {
    id, type: 'line', source: 'osm', 'source-layer': sourceLayer, filter, minzoom,
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: {
      'line-color': color,
      'line-width': ['interpolate', ['linear'], ['zoom'], 8, width * 0.35, 12, width, 16, width * 2.6],
    },
  };
}

function roadStyle() {
  return {
    version: 8,
    sources: { osm: { type: 'vector', url: 'https://tiles.openfreemap.org/planet' } },
    layers: [
      { id: 'paper', type: 'background', paint: { 'background-color': '#fff' } },
      lines('streams', 'waterway', ['stream', 'canal'], '#dedede', 1, 12),
      lines('rivers', 'waterway', ['river'], '#dedede', 2.5),
      {
        id: 'riverbanks', type: 'fill', source: 'osm', 'source-layer': 'water',
        filter: ['==', 'class', 'river'], paint: { 'fill-color': '#dedede', 'fill-antialias': false },
      },
      lines('local', 'transportation', ['minor', 'service', 'living_street'], '#e8e8e8', 0.85),
      lines('main', 'transportation', ['primary', 'secondary', 'tertiary'], '#dadada', 1.5),
      lines('highway', 'transportation', ['motorway', 'trunk'], '#c8c8c8', 2.1),
    ],
  };
}

// Leave the raster layer in place until the vector map has rendered.
export async function addRoadLayer(map) {
  let layer;
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('Road map timed out')), 15000);
  });
  try {
    if (!L.maplibreGL) {
      await Promise.race([timeout, Promise.all([loadAsset(gl + '.css', true), loadAsset(gl + '.js')])]);
      await Promise.race([timeout, loadAsset(bridge)]);
    }
    const context = document.createElement('canvas').getContext('webgl2');
    if (!context) throw new Error('WebGL 2 unavailable');
    context.getExtension('WEBGL_lose_context')?.loseContext();
    // Keep attribution available to Leaflet even after the GL map is released.
    layer = L.maplibreGL({
      style: roadStyle(),
      attributionControl: {
        customAttribution: '<a href="https://openfreemap.org/">OpenFreeMap</a> ' +
          '<a href="https://openmaptiles.org/">© OpenMapTiles</a> ' +
          '<a href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a>',
      },
    });
    layer.addTo(map);
    layer.getContainer().style.visibility = 'hidden';
    const vectorMap = layer.getMaplibreMap();
    await Promise.race([timeout, new Promise((resolve, reject) => {
      vectorMap.once('load', resolve);
      vectorMap.once('error', (event) => reject(event.error));
    })]);
    layer.getContainer().style.visibility = '';
    return layer;
  } catch (error) {
    if (layer && map.hasLayer(layer)) map.removeLayer(layer);
    throw error;
  } finally {
    clearTimeout(timer);
  }
}
