function toMinutes(timeStr) {
  const [hours, minutes] = timeStr.split(':').map(Number);
  return hours * 60 + minutes;
}

/**
 * Merge departures across selected routes for a stop, direction, and day type,
 * sorted chronologically, and tag the next upcoming departure.
 */
export function buildMergedTimetable(
  timetablesData,
  routesById,
  { stopId, direction, dayType, enabledRouteIds, now = new Date() }
) {
  const stopEntry = timetablesData?.stops?.[stopId];
  const dirEntry = stopEntry?.directions?.[direction];
  const directionLabel = dirEntry?.label || (direction === 'southbound' ? '南下' : '北上');
  const scheduleByRoute = dirEntry?.[dayType] || {};

  const entries = [];
  Object.entries(scheduleByRoute).forEach(([routeId, times]) => {
    if (enabledRouteIds && !enabledRouteIds.has(routeId)) return;
    const routeProps = routesById.get(routeId)?.properties;
    (times || []).forEach((time) => {
      entries.push({
        time,
        minutes: toMinutes(time),
        routeId,
        operator: routeProps?.operator || '客運業者',
        color: routeProps?.color || '#2563eb',
        isNext: false,
        isPast: false,
        isTomorrowNext: false,
      });
    });
  });

  entries.sort((a, b) => a.minutes - b.minutes || a.routeId.localeCompare(b.routeId));

  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  let nextEntry = null;
  let minutesUntilNext = null;

  for (const entry of entries) {
    if (entry.minutes >= nowMinutes) {
      if (!nextEntry) {
        entry.isNext = true;
        nextEntry = entry;
        minutesUntilNext = entry.minutes - nowMinutes;
      }
    } else {
      entry.isPast = true;
    }
  }

  // If all buses today have already departed, highlight tomorrow's first bus.
  if (!nextEntry && entries.length > 0) {
    entries[0].isNext = true;
    entries[0].isTomorrowNext = true;
    nextEntry = entries[0];
    minutesUntilNext = 24 * 60 - nowMinutes + entries[0].minutes;
  }

  return {
    directionLabel,
    entries,
    nextEntry,
    minutesUntilNext,
    availableRouteIds: Object.keys(scheduleByRoute),
  };
}

function formatWaitLabel(minutes, isTomorrowNext) {
  if (minutes === null) return '';
  if (minutes === 0) return '即將發車';
  const hrs = Math.floor(minutes / 60);
  const mins = minutes % 60;
  const duration = hrs > 0 ? `${hrs} 小時 ${mins} 分後` : `${mins} 分鐘後`;
  return isTomorrowNext ? `明日首班（${duration}）` : `${duration}發車`;
}

/**
 * Render route filter chips, next-bus summary banner, and merged departure list.
 */
export function renderTimetableUI({
  timetablesData,
  routesById,
  state,
  elements,
  onToggleRouteChip,
}) {
  const {
    chipsContainer,
    nextBusBanner,
    directionLabelEl,
    countEl,
    listEl,
    footnoteEl,
  } = elements;

  const result = buildMergedTimetable(timetablesData, routesById, {
    stopId: state.selectedStopId,
    direction: state.direction,
    dayType: state.dayType,
    enabledRouteIds: state.enabledRouteIds,
  });

  // Render route filter chips for routes serving this direction/dayType
  chipsContainer.innerHTML = '';
  if (result.availableRouteIds.length === 0) {
    chipsContainer.innerHTML =
      '<span class="text-xs text-slate-400 dark:text-slate-500">此方向無可搭乘班次</span>';
  } else {
    result.availableRouteIds.forEach((routeId) => {
      const props = routesById.get(routeId)?.properties;
      const enabled = state.enabledRouteIds.has(routeId);
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = enabled
        ? 'inline-flex items-center gap-1.5 rounded-full border border-transparent px-2.5 py-1 text-xs font-semibold text-white shadow-sm transition'
        : 'inline-flex items-center gap-1.5 rounded-full border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-500 transition hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400';

      if (enabled) {
        chip.style.backgroundColor = props?.color || '#2563eb';
      }

      chip.innerHTML = `
        <span class="inline-block h-2 w-2 rounded-full ${enabled ? 'bg-white' : ''}" style="${
        enabled ? '' : `background-color:${props?.color || '#64748b'}`
      }"></span>
        <span>${routeId}</span>
      `;
      chip.addEventListener('click', () => onToggleRouteChip(routeId));
      chipsContainer.appendChild(chip);
    });
  }

  // Next-bus banner
  if (result.nextEntry) {
    const next = result.nextEntry;
    const waitText = formatWaitLabel(result.minutesUntilNext, next.isTomorrowNext);
    nextBusBanner.innerHTML = `
      <div class="flex items-center justify-between gap-2">
        <div>
          <div class="text-[11px] font-semibold uppercase tracking-wider text-blue-700 dark:text-blue-300">
            下一班最近發車
          </div>
          <div class="mt-0.5 flex items-center gap-2">
            <span class="text-lg font-bold tabular-nums text-slate-900 dark:text-white">${next.time}</span>
            <span class="rounded px-1.5 py-0.5 text-[11px] font-bold text-white" style="background-color:${next.color}">${next.routeId}</span>
            <span class="text-xs text-slate-600 dark:text-slate-300">${next.operator}</span>
          </div>
        </div>
        <span class="shrink-0 rounded-full bg-blue-600 px-2.5 py-1 text-[11px] font-semibold text-white">
          ${waitText}
        </span>
      </div>
    `;
  } else {
    nextBusBanner.innerHTML = `
      <div class="text-center text-xs text-slate-500 dark:text-slate-400">
        目前篩選條件下沒有發車班次（例如終點站只提供下客或未勾選路線）。
      </div>
    `;
  }

  directionLabelEl.textContent = result.directionLabel;
  countEl.textContent = `共 ${result.entries.length} 班次`;
  footnoteEl.textContent = timetablesData?.note || '';

  // Merged chronological list
  listEl.innerHTML = '';
  if (result.entries.length === 0) {
    listEl.innerHTML =
      '<div class="rounded-lg border border-dashed border-slate-200 py-6 text-center text-xs text-slate-400 dark:border-slate-700 dark:text-slate-500">暫無時刻表資料</div>';
    return;
  }

  let nextElement = null;
  result.entries.forEach((entry) => {
    const row = document.createElement('div');
    const baseClass =
      'flex items-center justify-between rounded-lg border px-3 py-2 text-xs transition';
    const stateClass = entry.isNext
      ? 'border-blue-500 bg-blue-50/90 ring-1 ring-blue-500/40 dark:border-blue-500 dark:bg-blue-950/60'
      : entry.isPast
      ? 'border-slate-200/70 bg-slate-50/60 opacity-55 dark:border-slate-800 dark:bg-slate-800/30'
      : 'border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-800/70';

    row.className = `${baseClass} ${stateClass}`;
    row.innerHTML = `
      <div class="flex items-center gap-2.5">
        <span class="w-12 text-sm font-bold tabular-nums text-slate-900 dark:text-slate-100">${entry.time}</span>
        <span class="rounded px-1.5 py-0.5 text-[11px] font-bold text-white" style="background-color:${entry.color}">
          ${entry.routeId}
        </span>
        <span class="text-slate-600 dark:text-slate-300">${entry.operator}</span>
      </div>
      ${
        entry.isNext
          ? `<span class="rounded-full bg-blue-600 px-2 py-0.5 text-[10px] font-semibold text-white">${
              entry.isTomorrowNext ? '明日首班' : '下一班'
            }</span>`
          : ''
      }
    `;

    if (entry.isNext && !nextElement) {
      nextElement = row;
    }
    listEl.appendChild(row);
  });

  if (nextElement) {
    requestAnimationFrame(() => {
      nextElement.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    });
  }
}
