import { createBusMap } from './map.js';
import { renderTimetableUI } from './timetable.js';

const THEME_STORAGE_KEY = 'tw-bus-atlas-theme';
const BASEMAP_STORAGE_KEY = 'tw-bus-atlas-basemap';

const state = {
  isDark: document.documentElement.classList.contains('dark'),
  corridors: [],
  activeCorridor: null,
  routes: [],
  routesById: new Map(),
  stops: [],
  timetables: null,
  activeTab: 'routes', // 'routes' | 'timetable'
  statusFilter: 'all', // 'all' | 'active' | 'discontinued'
  useYearFilter: false,
  selectedYear: 2026,
  selectedStopId: null,
  routeDirection: 'southbound',
  direction: 'southbound',
  dayType: 'weekday',
  enabledRouteIds: new Set(),
  hiddenRouteIds: new Set(),
  stopLabelMode: 'auto',
  visibleRouteIds: new Set(),
  mobileDrawerOpen: true,
};

let busMap = null;

const el = {
  sidebar: document.getElementById('sidebar'),
  mobileDrawerToggle: document.getElementById('mobile-drawer-toggle'),
  mobileDrawerChevron: document.getElementById('mobile-drawer-chevron'),
  corridorSelect: document.getElementById('corridor-select'),
  corridorSubtitle: document.getElementById('corridor-subtitle'),
  tabRoutes: document.getElementById('tab-routes'),
  tabTimetable: document.getElementById('tab-timetable'),
  panelRoutes: document.getElementById('panel-routes'),
  panelTimetable: document.getElementById('panel-timetable'),
  statusBtns: Array.from(document.querySelectorAll('.status-btn')),
  routeDirBtns: Array.from(document.querySelectorAll('.route-dir-btn')),
  visibleRouteCount: document.getElementById('visible-route-count'),
  yearFilterToggle: document.getElementById('year-filter-toggle'),
  yearSlider: document.getElementById('year-slider'),
  selectedYearBadge: document.getElementById('selected-year-badge'),
  yearMinLabel: document.getElementById('year-min-label'),
  yearMaxLabel: document.getElementById('year-max-label'),
  toggleAllRoutesBtn: document.getElementById('toggle-all-routes-btn'),
  routeList: document.getElementById('route-list'),
  stopSelect: document.getElementById('stop-select'),
  stopNote: document.getElementById('stop-note'),
  dirBtns: Array.from(document.querySelectorAll('.dir-btn')),
  dayBtns: Array.from(document.querySelectorAll('.day-btn')),
  timetableRouteChips: document.getElementById('timetable-route-chips'),
  nextBusBanner: document.getElementById('next-bus-banner'),
  timetableDirectionLabel: document.getElementById('timetable-direction-label'),
  timetableCount: document.getElementById('timetable-count'),
  timetableList: document.getElementById('timetable-list'),
  timetableFootnote: document.getElementById('timetable-footnote'),
  stopLabelsToggle: document.getElementById('stop-labels-toggle'),
  stopLabelsText: document.getElementById('stop-labels-text'),
  themeToggle: document.getElementById('theme-toggle'),
  basemap: document.getElementById('basemap-select'),
  basemapStatus: document.getElementById('basemap-status'),
  themeIcon: document.getElementById('theme-icon'),
  themeLabel: document.getElementById('theme-label'),
};

function applyTheme(dark, persist = false) {
  state.isDark = dark;
  document.documentElement.classList.toggle('dark', dark);
  if (persist) {
    localStorage.setItem(THEME_STORAGE_KEY, dark ? 'dark' : 'light');
  }
  el.themeIcon.textContent = dark ? '☀️' : '🌙';
  el.themeLabel.textContent = dark ? '淺色底圖' : '深色底圖';
  if (busMap) {
    busMap.setTheme(dark);
  }
}

function renderStopLabelsToggle() {
  const label = { auto: '自動', all: '全部', off: '關閉' }[state.stopLabelMode];
  el.stopLabelsText.textContent = '站名：' + label;
  el.stopLabelsToggle.classList.toggle('opacity-60', state.stopLabelMode === 'off');
}

function getFilteredRoutes() {
  return state.routes.filter((feature) => {
    const props = feature.properties;
    if (state.statusFilter !== 'all' && props.status !== state.statusFilter) {
      return false;
    }
    if (state.useYearFilter) {
      const started = props.start_year <= state.selectedYear;
      const notEnded = props.end_year === null || state.selectedYear <= props.end_year;
      return started && notEnded;
    }
    return true;
  });
}

function renderStatusButtons() {
  el.statusBtns.forEach((btn) => {
    const isActive = btn.dataset.status === state.statusFilter;
    btn.className = isActive
      ? 'status-btn rounded-lg border border-blue-600 bg-blue-600 px-2 py-1.5 text-xs font-semibold text-white transition'
      : 'status-btn rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs font-medium text-slate-600 transition hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700';
  });
}

function renderRouteDirButtons() {
  el.routeDirBtns.forEach((btn) => {
    const isActive = btn.dataset.routeDir === state.routeDirection;
    btn.setAttribute('aria-pressed', String(isActive));
  });
}

function getStopsForRouteDirection() {
  const stops = state.stops.filter((s) => {
    const dirOk = !Array.isArray(s.directions) || s.directions.includes(state.routeDirection);
    if (!dirOk) return false;
    return !Array.isArray(s.routes) || s.routes.some((rId) => state.visibleRouteIds.has(rId));
  });
  return stops.map((stop) => {
    if (state.useYearFilter && stop.terminalHistory) {
      return stop.terminalHistory.find(
        ({ from, to }) => from <= state.selectedYear && state.selectedYear <= to
      ) || stop;
    }
    return state.routeDirection === 'northbound' && stop.northboundPosition
      ? stop.northboundPosition
      : stop;
  });
}

function renderTabs() {
  const routesActive = state.activeTab === 'routes';
  el.panelRoutes.classList.toggle('hidden', !routesActive);
  el.panelTimetable.classList.toggle('hidden', routesActive);

  el.tabRoutes.setAttribute('aria-selected', String(routesActive));
  el.tabTimetable.setAttribute('aria-selected', String(!routesActive));

  const activeTabClass =
    'rounded-md bg-white px-3 py-1.5 text-xs font-semibold text-slate-900 shadow-sm transition dark:bg-slate-700 dark:text-white';
  const inactiveTabClass =
    'rounded-md px-3 py-1.5 text-xs font-medium text-slate-500 transition hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200';

  el.tabRoutes.className = routesActive ? activeTabClass : inactiveTabClass;
  el.tabTimetable.className = !routesActive ? activeTabClass : inactiveTabClass;
}

function renderTimelineControls() {
  el.yearFilterToggle.checked = state.useYearFilter;
  el.yearSlider.disabled = !state.useYearFilter;
  el.yearSlider.value = String(state.selectedYear);
  el.selectedYearBadge.textContent = state.useYearFilter
    ? `${state.selectedYear} 年`
    : '不限年份';
  el.selectedYearBadge.className = state.useYearFilter
    ? 'rounded-md bg-blue-600 px-2 py-0.5 text-xs font-bold tabular-nums text-white'
    : 'rounded-md bg-slate-200 px-2 py-0.5 text-xs font-semibold text-slate-600 dark:bg-slate-700 dark:text-slate-300';
}

function showRouteDescription(routeId) {
  el.routeList.querySelectorAll('[data-route-id]').forEach((button) => {
    const expanded = button.dataset.routeId === routeId;
    button.setAttribute('aria-expanded', String(expanded));
    document.getElementById(button.getAttribute('aria-controls')).hidden = !expanded;
  });
}

function renderRouteList(filteredRoutes, mapVisibleCount) {
  el.visibleRouteCount.textContent = `地圖顯示 ${mapVisibleCount} / ${filteredRoutes.length} 條`;
  const hasRoutes = filteredRoutes.length > 0;
  const allSelected = hasRoutes && mapVisibleCount === filteredRoutes.length;
  el.toggleAllRoutesBtn.disabled = !hasRoutes;
  el.toggleAllRoutesBtn.textContent = allSelected ? '全不選' : '全選';
  el.toggleAllRoutesBtn.setAttribute('aria-pressed', String(allSelected));
  el.toggleAllRoutesBtn.setAttribute(
    'aria-label',
    allSelected ? '一鍵全不選目前篩選路線' : '一鍵全選目前篩選路線'
  );
  el.routeList.innerHTML = '';

  if (filteredRoutes.length === 0) {
    el.routeList.innerHTML =
      '<div class="rounded-xl border border-dashed border-slate-200 py-6 text-center text-xs text-slate-400 dark:border-slate-700 dark:text-slate-500">目前條件下無符合的路線</div>';
    return;
  }

  filteredRoutes.forEach((feature) => {
    const props = feature.properties;
    const isDiscontinued = props.status === 'discontinued';
    const isVisible = !state.hiddenRouteIds.has(props.id);
    const years = props.end_year
      ? `${props.start_year} – ${props.end_year}`
      : `${props.start_year} – 營運中`;

    const card = document.createElement('div');
    card.className = `relative rounded-xl border border-slate-200 bg-white transition hover:border-blue-400 hover:shadow-sm dark:border-slate-800 dark:bg-slate-800/70 dark:hover:border-blue-500 ${
      isVisible ? '' : 'opacity-55'
    }`;

    const lineStyle = isDiscontinued
      ? `border-top: 3px dashed ${props.color};`
      : `background-color: ${props.color}; height: 3px;`;

    card.innerHTML = `
      <input
        type="checkbox"
        class="route-visibility-checkbox absolute left-3 top-3.5 h-4 w-4 cursor-pointer rounded border-slate-300 text-blue-600 focus:ring-blue-500 dark:border-slate-600 dark:bg-slate-700"
        ${isVisible ? 'checked' : ''}
        aria-label="顯示或隱藏 ${props.name}"
      />
      <button type="button" class="group block w-full rounded-xl p-3 pl-9 text-left"
        data-route-id="${props.id}" aria-expanded="false" aria-controls="description-${props.id}">
        <span class="flex items-center justify-between gap-2">
          <span class="flex min-w-0 items-center gap-2">
            <span class="inline-block w-5 shrink-0" style="${lineStyle}"></span>
            <span class="truncate text-sm font-bold text-slate-900 dark:text-white">${props.name}</span>
          </span>
          <span class="shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
            isDiscontinued
              ? 'bg-purple-100 text-purple-700 dark:bg-purple-950/70 dark:text-purple-300'
              : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300'
          }">
            ${isDiscontinued ? '歷史停駛' : '現行營運'}
          </span>
        </span>
        <span class="mt-1.5 flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
          <span>業者：${props.operator}</span>
          <span class="ml-auto tabular-nums">${years}</span>
          <svg aria-hidden="true" class="h-4 w-4 shrink-0 transition-transform group-aria-expanded:rotate-180" viewBox="0 0 16 16" fill="none">
            <path d="m4 6 4 4 4-4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
          </svg>
        </span>
      </button>
      <p id="description-${props.id}" hidden class="pb-3 pl-9 pr-3 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
        ${props.description || ''}
      </p>
    `;

    const checkbox = card.querySelector('.route-visibility-checkbox');
    checkbox.addEventListener('change', (e) => {
      if (e.target.checked) {
        state.hiddenRouteIds.delete(props.id);
      } else {
        state.hiddenRouteIds.add(props.id);
      }
      refreshRoutesAndMap();
    });

    const button = card.querySelector('button');
    button.addEventListener('click', () => {
      const expand = button.getAttribute('aria-expanded') !== 'true';
      if (expand && isVisible) {
        busMap.focusRoute(props.id);
      } else {
        busMap.closeRoutePopup();
        showRouteDescription(expand ? props.id : null);
      }
    });

    el.routeList.appendChild(card);
  });
}

function renderDirectionAndDayButtons() {
  el.dirBtns.forEach((btn) => {
    const active = btn.dataset.direction === state.direction;
    btn.className = active
      ? 'dir-btn rounded-md bg-white py-1 text-xs font-semibold text-slate-900 shadow-sm transition dark:bg-slate-700 dark:text-white'
      : 'dir-btn rounded-md py-1 text-xs font-medium text-slate-500 transition dark:text-slate-400';
  });

  el.dayBtns.forEach((btn) => {
    const active = btn.dataset.daytype === state.dayType;
    btn.className = active
      ? 'day-btn rounded-md bg-white py-1 text-xs font-semibold text-slate-900 shadow-sm transition dark:bg-slate-700 dark:text-white'
      : 'day-btn rounded-md py-1 text-xs font-medium text-slate-500 transition dark:text-slate-400';
  });
}

function updateStopNote() {
  const stop = state.stops.find((s) => s.id === state.selectedStopId);
  el.stopNote.textContent = stop?.note || '';
  if (!stop?.passThrough || !stop.directions.includes(state.routeDirection)) return;
  const serving = stop.routes.filter((id) => state.visibleRouteIds.has(id));
  const passing = stop.passThrough.filter((id) => state.visibleRouteIds.has(id));
  if (serving.length && passing.length) {
    el.stopNote.textContent += `。地圖上停靠的路線為 ${serving.join('、')}，${passing.join('、')} 經過但不停靠。`;
  }
}

function updateStopMetadata() {
  el.stopSelect.value = state.selectedStopId || '';
  updateStopNote();

  // Auto-pick a direction that actually has schedules for terminal stops
  const stopDirs = state.timetables?.stops?.[state.selectedStopId]?.directions;
  if (stopDirs) {
    const currentHasData =
      Object.keys(stopDirs[state.direction]?.[state.dayType] || {}).length > 0;
    if (!currentHasData) {
      const fallbackDir = state.direction === 'southbound' ? 'northbound' : 'southbound';
      if (Object.keys(stopDirs[fallbackDir]?.[state.dayType] || {}).length > 0) {
        state.direction = fallbackDir;
      }
    }
  }
}

function refreshTimetable() {
  renderDirectionAndDayButtons();
  renderTimetableUI({
    timetablesData: state.timetables,
    routesById: state.routesById,
    state,
    elements: {
      chipsContainer: el.timetableRouteChips,
      nextBusBanner: el.nextBusBanner,
      directionLabelEl: el.timetableDirectionLabel,
      countEl: el.timetableCount,
      listEl: el.timetableList,
      footnoteEl: el.timetableFootnote,
    },
    onToggleRouteChip: (routeId) => {
      if (state.enabledRouteIds.has(routeId)) {
        state.enabledRouteIds.delete(routeId);
      } else {
        state.enabledRouteIds.add(routeId);
      }
      refreshTimetable();
    },
  });
}

function refreshRoutesAndMap() {
  const filteredRoutes = getFilteredRoutes();
  const mapVisibleRoutes = filteredRoutes.filter(
    (feature) => !state.hiddenRouteIds.has(feature.properties.id)
  );
  renderStatusButtons();
  renderRouteDirButtons();
  renderTimelineControls();
  renderRouteList(filteredRoutes, mapVisibleRoutes.length);

  state.visibleRouteIds = new Set(mapVisibleRoutes.map((route) => route.properties.id));
  const stops = getStopsForRouteDirection();
  updateStopNote();
  busMap.renderRoutes(mapVisibleRoutes, showRouteDescription, state.routeDirection, stops);
  busMap.renderStops(stops, state.selectedStopId, handleStopSelected, state.visibleRouteIds);
}

function handleStopSelected(stopId) {
  state.selectedStopId = stopId;
  state.activeTab = 'timetable';
  updateStopMetadata();
  renderTabs();
  refreshTimetable();
  busMap.renderStops(getStopsForRouteDirection(), stopId, handleStopSelected, state.visibleRouteIds);
  busMap.focusStop(stopId);

  if (!state.mobileDrawerOpen) {
    setMobileDrawerOpen(true);
  }
}

function setMobileDrawerOpen(open) {
  state.mobileDrawerOpen = open;
  el.sidebar.classList.toggle('is-collapsed', !open);
  el.mobileDrawerToggle.setAttribute('aria-expanded', String(open));
  el.mobileDrawerChevron.textContent = open ? '收合 ▼' : '展開 ▲';
}

async function fetchJson(path) {
  const response = await fetch(path);
  if (!response.ok) {
    throw new Error(`無法載入 ${path} (HTTP ${response.status})`);
  }
  return response.json();
}

async function loadCorridor(corridor) {
  state.activeCorridor = corridor;
  el.corridorSubtitle.textContent = corridor.subtitle || corridor.name;

  const [minYear, maxYear] = corridor.yearRange || [1990, 2026];
  el.yearSlider.min = String(minYear);
  el.yearSlider.max = String(maxYear);
  el.yearMinLabel.textContent = String(minYear);
  el.yearMaxLabel.textContent = String(maxYear);
  state.selectedYear = maxYear;

  const basePath = `data/${corridor.id}`;
  const routePromises = corridor.routeFiles.map((file) =>
    fetchJson(`${basePath}/routes/${file}`)
  );

  const [routes, stops, timetables] = await Promise.all([
    Promise.all(routePromises),
    fetchJson(`${basePath}/stops.json`),
    fetchJson(`${basePath}/timetables.json`),
  ]);

  state.routes = routes;
  state.routesById = new Map(routes.map((r) => [r.properties.id, r]));
  // Resolve alternate positions once so repeated filters can reuse marker objects.
  state.stops = stops.map((stop) => {
    const { terminalHistory, northboundPosition, ...base } = stop;
    return {
      ...base,
      northboundPosition: northboundPosition && { ...base, ...northboundPosition },
      terminalHistory: terminalHistory?.map((site) => ({ ...base, ...site, historicalTerminal: true })),
    };
  });
  state.timetables = timetables;
  state.hiddenRouteIds.clear();
  state.enabledRouteIds = new Set(
    routes.filter((r) => r.properties.status === 'active').map((r) => r.properties.id)
  );

  // Populate stop selector (prefer 清大站 if present for immediate multi-operator demo)
  el.stopSelect.innerHTML = '';
  stops.forEach((stop) => {
    const opt = document.createElement('option');
    opt.value = stop.id;
    opt.textContent = stop.name;
    el.stopSelect.appendChild(opt);
  });
  const defaultStop = stops.find((s) => s.id === 'hsz-nthu') || stops[0];
  state.selectedStopId = defaultStop ? defaultStop.id : null;

  busMap.setView(corridor.center, corridor.zoom);
  updateStopMetadata();
  refreshRoutesAndMap();
  refreshTimetable();
}

async function changeBasemap(mode) {
  el.basemap.value = mode;
  el.basemap.disabled = true;
  el.basemapStatus.textContent = mode === 'roads' ? '載入道路底圖中…' : '';
  try {
    await busMap.setRoadsOnly(mode === 'roads');
    el.basemapStatus.textContent = '';
  } catch (err) {
    console.warn('Road basemap unavailable', err);
    el.basemap.value = 'osm';
    el.basemapStatus.textContent = '道路底圖無法載入，已保留完整底圖';
  } finally {
    el.basemap.disabled = false;
  }
  localStorage.setItem(BASEMAP_STORAGE_KEY, el.basemap.value);
}

function bindEvents() {
  el.basemap.addEventListener('change', () => changeBasemap(el.basemap.value));
  if (localStorage.getItem(BASEMAP_STORAGE_KEY) === 'roads') {
    changeBasemap('roads');
  } else {
    el.basemap.disabled = false;
  }

  el.themeToggle.addEventListener('click', () => {
    applyTheme(!state.isDark, true);
  });

  el.stopLabelsToggle.addEventListener('click', () => {
    state.stopLabelMode = { auto: 'all', all: 'off', off: 'auto' }[state.stopLabelMode];
    renderStopLabelsToggle();
    busMap.setStopLabelMode(state.stopLabelMode);
  });

  if (window.matchMedia) {
    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', (e) => {
      if (!localStorage.getItem(THEME_STORAGE_KEY)) {
        applyTheme(e.matches, false);
      }
    });
  }

  el.mobileDrawerToggle.addEventListener('click', () => {
    setMobileDrawerOpen(!state.mobileDrawerOpen);
  });

  el.corridorSelect.addEventListener('change', async (e) => {
    const next = state.corridors.find((c) => c.id === e.target.value);
    if (next) await loadCorridor(next);
  });

  el.tabRoutes.addEventListener('click', () => {
    state.activeTab = 'routes';
    renderTabs();
  });

  el.tabTimetable.addEventListener('click', () => {
    state.activeTab = 'timetable';
    renderTabs();
    refreshTimetable();
  });

  el.statusBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      state.statusFilter = btn.dataset.status;
      refreshRoutesAndMap();
    });
  });

  el.routeDirBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      state.routeDirection = btn.dataset.routeDir;
      state.direction = state.routeDirection;
      refreshRoutesAndMap();
      refreshTimetable();
    });
  });

  el.yearFilterToggle.addEventListener('change', (e) => {
    state.useYearFilter = e.target.checked;
    refreshRoutesAndMap();
  });

  el.yearSlider.addEventListener('input', (e) => {
    state.selectedYear = Number(e.target.value);
    if (!state.useYearFilter) {
      state.useYearFilter = true;
    }
    refreshRoutesAndMap();
  });

  el.toggleAllRoutesBtn.addEventListener('click', () => {
    const filteredRoutes = getFilteredRoutes();
    if (filteredRoutes.length === 0) return;
    const allSelected = filteredRoutes.every(
      (feature) => !state.hiddenRouteIds.has(feature.properties.id)
    );
    filteredRoutes.forEach((feature) => {
      if (allSelected) {
        state.hiddenRouteIds.add(feature.properties.id);
      } else {
        state.hiddenRouteIds.delete(feature.properties.id);
      }
    });
    refreshRoutesAndMap();
  });

  el.stopSelect.addEventListener('change', (e) => {
    handleStopSelected(e.target.value);
  });

  el.dirBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      state.direction = btn.dataset.direction;
      refreshTimetable();
    });
  });

  el.dayBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      state.dayType = btn.dataset.daytype;
      refreshTimetable();
    });
  });

  window.addEventListener('resize', () => {
    if (busMap) busMap.invalidateSize();
  });
}

async function init() {
  applyTheme(state.isDark, false);
  renderStopLabelsToggle();
  renderTabs();

  const corridors = await fetchJson('data/corridors.json');
  state.corridors = corridors;

  el.corridorSelect.innerHTML = '';
  corridors.forEach((c) => {
    const opt = document.createElement('option');
    opt.value = c.id;
    opt.textContent = `${c.name}（${c.subtitle}）`;
    el.corridorSelect.appendChild(opt);
  });

  const firstCorridor = corridors[0];
  busMap = createBusMap('map', {
    center: firstCorridor.center,
    zoom: firstCorridor.zoom,
    isDark: state.isDark,
  });

  bindEvents();
  await loadCorridor(firstCorridor);
}

init().catch((err) => {
  console.error(err);
  el.routeList.innerHTML = `
    <div class="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-700 dark:border-red-900 dark:bg-red-950/60 dark:text-red-300">
      資料載入失敗：${err.message}
    </div>
  `;
});
