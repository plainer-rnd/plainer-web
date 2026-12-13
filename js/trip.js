import { requireUser, signOut } from './firebase.js';
import { initAppHeader } from './app-header.js';
import { createApi } from './api.js';
import { tripFromDto, resolveStatus, isShared } from './trips-model.js';
import {
  stopFromDto, dayFromDto, buildItinerary, tripDatesLabel, dayDateLabel, overviewOf, validationValue,
  stopMeta, sharedPeople, parseTripId, plural, hasPlan,
  plainLines, dateInputValue, parseDateInput, dateToApi, TRANSPORT_TYPES,
  pdfFileName, insertIndexForStop, duplicateDayBody, stopDropIds, dayDropOrder,
  daysBeforeStop, generatedDaysBody, mapPins,
} from './trip-model.js';
import { el, svg } from './dom.js';
import { editable } from './inline-edit.js';
import { createPlanEditor, loadRichText, renderRichText, richTextReady } from './rich-editor.js';
import { createSaveQueue } from './save-queue.js';
import { confirmDialog, openDialog } from './dialogs.js';
import { openShareDialog } from './share-dialog.js';
import { openGenerateDaysDialog } from './ai-days-dialog.js';
import { createMapPanel } from './map-panel.js';
import { createStopNav, createStopRoute } from './stop-route.js';
import { openPlaceDialog } from './place-dialog.js';
import { dayColour, readPins } from './places-model.js';
import { createTripChat } from './trip-chat.js';
import { openReviewDialog } from './validation-review.js';
import { readDismissed, reviewCounts, writeDismissed } from './validation-model.js';

const STATUS_LABEL = { draft: 'Draft', upcoming: 'Upcoming', active: 'Active' };

// One plain object holds everything the page shows, so later editing only has to change it and re-render.
const state = {
  trip: null,
  stops: [],
  days: [],
  groups: [],
  validation: null,
  dismissed: new Set(),
  people: [],
  sharedBy: null,
  coords: new Map(), // pinned place ID → { latitude, longitude }
  askedPlaces: new Set(),
  resolvedPlaces: new Set(), // asked for and answered: one without coordinates no longer exists
  expanded: new Set(),
  openedStops: new Set(), // stops whose days have been looked at: the first visit opens the first day
  shownStop: null, // the stop whose days are on screen; null is the route
  editingStop: null,
  api: null,
  id: null,
};

const canEdit = () => !isShared(state.trip);

const nodes = {
  skeleton: document.getElementById('skeleton'),
  message: document.getElementById('message'),
  app: document.getElementById('trip-app'),
  name: document.getElementById('trip-name'),
  status: document.getElementById('trip-status'),
  mapPane: document.getElementById('pane-map'),
  draftToggle: document.getElementById('draft-toggle'),
  draftSwitch: document.getElementById('draft-switch'),
  draftLabel: document.getElementById('draft-label'),
  dates: document.getElementById('trip-dates'),
  owner: document.getElementById('trip-owner'),
  people: document.getElementById('trip-people'),
  overview: document.getElementById('pane-overview'),
  daysSub: document.getElementById('days-sub'),
  daysList: document.getElementById('days-list'),
  routeSub: document.getElementById('route-sub'),
  routeList: document.getElementById('route-list'),
  stopNav: document.getElementById('stop-nav'),
  daysSection: document.getElementById('pane-days'),
  routeSection: document.getElementById('pane-stops'),
  saveStatus: document.getElementById('save-status'),
  saveText: document.getElementById('save-text'),
  saveRetry: document.getElementById('save-retry'),
  live: document.getElementById('trip-status-live'),
  readonlyNote: document.getElementById('readonly-note'),
  addStop: document.getElementById('add-stop'),
  assistantBtn: document.getElementById('assistant-btn'),
  shareBtn: document.getElementById('share-btn'),
  exportBtn: document.getElementById('export-btn'),
  menuWrap: document.getElementById('trip-menu-wrap'),
  menuButton: document.getElementById('trip-menu-button'),
  menu: document.getElementById('trip-menu'),
};

const mapPanel = createMapPanel({
  pane: nodes.mapPane, canvas: document.getElementById('trip-map'), canPin: () => canEdit(),
  onOpenStop: (id) => stopRoute.open(id),
});
const stopRoute = createStopRoute({ onChange: () => showView() });
const stopNav = createStopNav({ onBack: () => stopRoute.close(), onSelect: (id) => stopRoute.open(id) });
nodes.stopNav.append(stopNav.element);

const renderMap = () => mapPanel.render({ groups: state.groups, coords: state.coords, stopId: state.shownStop });

// A stop can be pointed at from two places, and both light up together: its row in the Route list and its pin
// on the map. Mouse hover and keyboard focus both count.
let pointedStop = null;

function pointAtStop(id) {
  pointedStop = id;
  mapPanel.highlightStop(id);
  document.querySelectorAll('[data-stop-id]').forEach((node) => {
    node.classList.toggle('is-pointed', id !== null && node.dataset.stopId === String(id));
  });
}

(() => {
  const canHover = window.matchMedia && window.matchMedia('(hover: hover)').matches;
  const watch = (list) => {
    const stopIdOf = (event) => {
      const holder = event.target.closest && event.target.closest('[data-stop-id]');
      return holder && list.contains(holder) ? Number(holder.dataset.stopId) : null;
    };
    if (canHover) {
      list.addEventListener('mouseover', (event) => pointAtStop(stopIdOf(event)));
      list.addEventListener('mouseleave', () => pointAtStop(null));
    }
    list.addEventListener('focusin', (event) => pointAtStop(stopIdOf(event)));
    list.addEventListener('focusout', () => pointAtStop(null));
  };
  watch(nodes.routeList);
  mapPanel.onPoint(pointAtStop);

  // Pointing at or opening a day makes its pins stand out.
  const dayIdOf = (event) => {
    const holder = event.target.closest && event.target.closest('[data-day-id]');
    return holder ? Number(holder.dataset.dayId) : null;
  };
  if (canHover) {
    // mousemove, not mouseover: rows sliding under a resting pointer must not change the map.
    nodes.daysList.addEventListener('mousemove', (event) => mapPanel.showDay(dayIdOf(event)));
    nodes.daysList.addEventListener('mouseleave', () => mapPanel.showDay(null));
  }
  nodes.daysList.addEventListener('focusin', (event) => mapPanel.showDay(dayIdOf(event)));
})();

// ---- autosave ----

const SAVE_TEXT = { saving: 'Saving…', saved: '✓ All changes saved', error: 'Couldn’t save' };

const queue = createSaveQueue({
  onChange(status) {
    nodes.saveStatus.hidden = status === 'idle';
    nodes.saveStatus.dataset.status = status;
    nodes.saveText.textContent = SAVE_TEXT[status] || '';
    nodes.saveRetry.hidden = status !== 'error';
    nodes.live.textContent = status === 'error' ? 'Couldn’t save your last change. Retry is available.' : SAVE_TEXT[status] || '';
    if (status === 'error') render();
  },
});

nodes.saveRetry.addEventListener('click', () => queue.retry().then(render));
window.addEventListener('beforeunload', (event) => {
  if (queue.isBusy() || planLeftBehind()) event.preventDefault();
});

// Applies a change on screen straight away and sends it in the background.
function save({ key, apply, send, revert }) {
  queue.submit({ key, apply: () => { apply(); render(); }, send, revert: (error) => { revert(error); render(); } });
}

function tripBody() {
  const { trip } = state;
  return { name: trip.name, startDate: trip.startDate ? dateToApi(trip.startDate) : '0001-01-01T00:00:00Z', description: trip.description, isDraft: trip.isDraft };
}

function editTrip(field, value) {
  const previous = state.trip[field];
  save({
    key: 'trip',
    apply: () => { state.trip[field] = value; },
    send: () => state.api.put(`trips/${state.id}`, tripBody()),
    revert: () => { state.trip[field] = previous; },
  });
}

function editDay(day, patch, body) {
  const previous = {};
  Object.keys(patch).forEach((name) => { previous[name] = day[name]; });
  save({
    key: `day-${day.id}`,
    apply: () => Object.assign(day, patch),
    send: async () => {
      await state.api.put(`trips/${state.id}/days/${day.id}`, body);
      refreshPlaces();
    },
    revert: () => Object.assign(day, previous),
  });
}

function editStop(stop, patch, body) {
  const previous = {};
  Object.keys(patch).forEach((name) => { previous[name] = stop[name]; });
  save({
    key: `stop-${stop.id}`,
    apply: () => Object.assign(stop, patch),
    send: () => state.api.put(`trips/${state.id}/route-stops/${stop.id}`, body),
    revert: () => Object.assign(stop, previous),
  });
}


function chevron(open) {
  const icon = svg('<path d="M6 9l6 6 6-6"></path>');
  ['width', 'height'].forEach((name) => icon.setAttribute(name, '18'));
  icon.setAttribute('viewBox', '0 0 24 24');
  icon.setAttribute('fill', 'none');
  icon.setAttribute('stroke', 'currentColor');
  icon.setAttribute('stroke-width', '2');
  icon.setAttribute('stroke-linecap', 'round');
  icon.setAttribute('stroke-linejoin', 'round');
  icon.setAttribute('aria-hidden', 'true');
  if (open) icon.style.transform = 'rotate(180deg)';
  return icon;
}

function statBlock(value, label, className) {
  return el('div', { class: 'stat' }, [el('b', { class: className, text: value }), el('span', { class: 'muted', text: label })]);
}

function renderOverview() {
  const overview = overviewOf(state.stops, state.days, state.validation && { ...state.validation, ...reviewCounts(state.validation, state.dismissed) });
  const stats = el('div', { class: 'panel stats' }, [
    statBlock(String(overview.stopCount), 'Stops'),
    statBlock(String(overview.dayCount), 'Days'),
    statBlock(validationValue(overview), 'Validation', overview.issues ? 'warn' : ''),
  ]);

  const progress = el('div', { class: 'panel card-pad' }, [
    el('b', { class: 'card-title', text: 'Planning progress' }),
    el('span', { class: 't2', text: overview.progressLabel }),
    el('div', {
      class: 'bar', role: 'progressbar', 'aria-label': 'Planning progress',
      'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(overview.progressPercent),
    }, el('i', { style: `width:${overview.progressPercent}%` })),
  ]);

  const cards = [stats, progress];
  if (overview.issues > 0) {
    const review = canEdit() ? el('button', { type: 'button', class: 'btn btn-outline btn-sm', id: 'review-btn', text: 'Review' }) : null;
    if (review) review.addEventListener('click', reviewTrip);
    cards.push(el('div', { class: 'panel card-pad attention' }, [
      el('b', { class: 'card-title', text: `Fix ${plural(overview.issues, 'validation issue')}` }),
      el('span', { class: 't2', text: canEdit() ? 'Review the problems we found and apply suggested fixes.' : 'The owner can review the suggestions.' }),
      review,
    ]));
  }
  nodes.overview.replaceChildren(...cards);
}

function dayRow(day) {
  const open = state.expanded.has(day.id);
  const date = dayDateLabel(state.trip.startDate, day);
  const preview = day.plan[0];

  const toggle = el('button', {
    type: 'button', class: 'icon-btn plain sm',
    'aria-expanded': String(open), 'aria-controls': `day-${day.id}-plan`,
    'aria-label': `${open ? 'Collapse' : 'Expand'} day ${day.number}`,
  }, chevron(open));
  toggle.addEventListener('click', () => {
    if (state.expanded.has(day.id)) state.expanded.delete(day.id);
    else state.expanded.add(day.id);
    renderDays();
    mapPanel.showDay(day.id);
    document.querySelector(`[aria-controls="day-${day.id}-plan"]`).focus();
  });

  const row = el('div', { class: 'hrow day-row' }, [
    el('span', { class: 'num', text: String(day.number) }),
    el('div', { class: 'day-text' }, [
      canEdit()
        ? editable({ value: day.title, display: day.title || `Day ${day.number}`, label: `title of day ${day.number}`, className: 'day-title', onCommit: (title) => editDay(day, { title }, { title }) })
        : el('span', { class: 'day-title', text: day.title || `Day ${day.number}` }),
      date ? el('span', { class: 'muted small', text: date }) : null,
      !open && preview ? el('span', { class: 'muted small clamp1', text: preview }) : null,
    ]),
    canEdit() ? dayActions(day, open) : null,
    toggle,
  ]);

  if (canEdit()) dragAndDrop(row, { kind: 'day', scope: `stop-${day.stopId}`, item: day, onDrop: dropDay });
  const parts = [row];
  if (open) parts.push(el('div', { class: 'day-plan', id: `day-${day.id}-plan` }, [el('span', { class: 'label', text: 'Plan' }), ...planContent(day)]));
  return el('div', { 'data-day-id': String(day.id) }, parts);
}

// ---- day plan (rich text) ----

// The open plan editor, kept across re-renders so saving another change doesn't wipe what is being typed.
let planEditor = null;

function planContent(day) {
  if (planEditor && planEditor.dayId === day.id) return [planEditor.element];

  const view = hasPlan(day) ? planView(day) : null;
  if (!canEdit()) return view ? [view] : [el('p', { class: 'muted', text: 'Nothing planned for this day yet.' })];

  const edit = el('button', {
    type: 'button',
    class: `plan-edit-btn ${view ? '' : 'is-empty'}`.trim(),
    'aria-label': `Edit plan for day ${day.number}`,
    text: view ? 'Edit plan' : 'Add a plan for this day',
  });
  edit.addEventListener('click', () => startPlanEdit(day));
  if (view) {
    view.classList.add('is-editable');
    view.addEventListener('click', (event) => {
      if (!event.target.closest('a')) startPlanEdit(day);
    });
  }
  return [view, edit];
}

// Until the editor bundle has loaded, the plan shows as plain lines.
function planView(day) {
  if (richTextReady()) {
    return renderRichText(day.description, {
      colour: dayColour(day.number),
      day: day.number,
      onPlace: (placeId) => mapPanel.showPlace(day.id, placeId),
      missing: (placeId) => state.resolvedPlaces.has(placeId) && !state.coords.has(placeId),
    });
  }
  return el('div', { class: 'rich-text' }, day.plan.map((line) => el('p', { text: line })));
}

// Only a plan too long to save stays open once its stop's page has been left.
const planLeftBehind = () => planEditor !== null && !planEditor.element.isConnected;

function reportUnsavedPlan() {
  const day = state.days.find((other) => other.id === planEditor.dayId);
  if (day) flashError(`Day ${day.number}’s plan is too long and isn’t saved. Go back to it to shorten it.`);
}

async function startPlanEdit(day) {
  if (planLeftBehind()) reportUnsavedPlan();
  if (planEditor) return;
  try {
    await loadRichText();
  } catch (error) {
    flashError('Couldn’t open the editor. Please reload the page.');
    return;
  }
  if (planEditor) return;
  const editor = createPlanEditor({
    html: day.description,
    label: `plan for day ${day.number}`,
    placeholder: 'Plan your day…',
    onFinish: (html) => finishPlanEdit(day, html),
    onPinPlace: ({ text, current }) => pinPlace(day, text, current),
  });
  planEditor = { dayId: day.id, ...editor };
  renderDays();
  editor.focus();
}

// Place search for a day favours results near that day's stop.
function pinPlace(day, text, current) {
  const stop = state.groups.find((group) => group.days.some((other) => other.id === day.id))?.stop;
  const near = stop && (stop.latitude || stop.longitude) ? { latitude: stop.latitude, longitude: stop.longitude } : null;
  return openPlaceDialog({ api: state.api, tripId: state.id, stopId: stop?.id, near, query: text, current }).then((result) => {
    // The dialog's map already looked the place up: its pin can show without asking again.
    if (result?.latitude) state.coords.set(result.placeId, { latitude: result.latitude, longitude: result.longitude });
    return result;
  });
}

// Coordinates of pinned places, asked for again only when the plans name a place not seen before.
async function refreshPlaces() {
  const unknown = state.days.flatMap((day) => readPins(day.description))
    .filter(({ placeId }) => !state.coords.has(placeId) && !state.askedPlaces.has(placeId))
    .map(({ placeId }) => placeId);
  if (!unknown.length) return;
  unknown.forEach((placeId) => state.askedPlaces.add(placeId));
  try {
    const places = await state.api.get(`trips/${state.id}/places`);
    (places || []).forEach(({ placeId, latitude, longitude }) => state.coords.set(placeId, { latitude, longitude }));
    unknown.forEach((placeId) => state.resolvedPlaces.add(placeId));
    // A title being typed must survive: redrawing the list would throw it away.
    // Nor may an open plan be redrawn (its caret would jump); its chips catch up when it closes.
    if (!planEditor && !document.activeElement?.classList.contains('inline-input')) renderDays();
    renderMap();
  } catch (error) {
    unknown.forEach((placeId) => state.askedPlaces.delete(placeId)); // the next save asks again
  }
}

function finishPlanEdit(day, html) {
  planEditor = null;
  if (html === null) renderDays();
  else editDay(day, { description: html, plan: plainLines(html) }, { description: html });
  // Done, Esc or Ctrl+Enter removed the focused editor: give the focus back to the plan's button.
  if (!document.activeElement || document.activeElement === document.body) {
    const button = document.querySelector(`#day-${day.id}-plan .plan-edit-btn`);
    if (button) button.focus();
  }
}

function iconButton(text, label, handler) {
  const button = el('button', { type: 'button', class: 'add', 'aria-label': label, text });
  button.addEventListener('click', handler);
  return button;
}

const ICONS = {
  up: '<path d="M12 19V5M5 12l7-7 7 7"></path>',
  down: '<path d="M12 5v14M5 12l7 7 7-7"></path>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"></path>',
  sparkle: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"></path><path d="M18.5 15.5l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7z"></path>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2.5"></rect><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"></path>',
};

// Icon-only round button; the label is the tooltip and the accessible name.
function actionButton(icon, label, handler, { disabled = false, danger = false } = {}) {
  const image = svg(ICONS[icon]);
  [['viewBox', '0 0 24 24'], ['width', '18'], ['height', '18'], ['fill', 'none'], ['stroke', 'currentColor'], ['stroke-width', '2'], ['stroke-linecap', 'round'], ['stroke-linejoin', 'round'], ['aria-hidden', 'true']]
    .forEach(([name, value]) => image.setAttribute(name, value));
  const button = el('button', { type: 'button', class: `action-btn${danger ? ' danger' : ''}`, 'aria-label': label, title: label }, image);
  button.disabled = disabled;
  button.addEventListener('click', handler);
  return button;
}

// Duplicate and Delete sit in the day's header row, next to Expand/Collapse: always visible on an open day,
// otherwise only on mouse over or keyboard focus (days are reordered by dragging).
function dayActions(day, open) {
  return el('div', { class: `day-actions${open ? ' is-open' : ''}`, role: 'group', 'aria-label': `Actions for day ${day.number}` }, [
    actionButton('copy', `Duplicate day ${day.number}`, () => duplicateDay(day)),
    actionButton('trash', `Delete day ${day.number}`, () => deleteDay(day), { danger: true }),
  ]);
}

// Only the stop being looked at; on the route view the list is empty.
function renderDays() {
  const groups = state.groups.filter((group) => group.stop.id !== null && group.stop.id === state.shownStop).map((group) => {
    const body = group.days.length
      ? group.days.map(dayRow)
      : [el('p', { class: 'muted empty-note', text: 'No days planned yet.' })];
    return el('div', { class: 'group' }, [
      el('div', { class: 'ghead' }, [
        el('b', { text: `${group.stop.name} · ${plural(group.days.length, 'day')}` }),
        canEdit()
          ? el('div', { class: 'ghead-actions' }, [
            actionButton('sparkle', `Generate days with AI for ${group.stop.name}`, () => generateDays(group.stop, group)),
            iconButton('+', `Add a day to ${group.stop.name}`, () => addDay(group.stop)),
          ])
          : null,
      ]),
      ...body,
    ]);
  });
  const editorHadFocus = planEditor !== null && planEditor.element.contains(document.activeElement);
  nodes.daysList.replaceChildren(...groups);
  if (editorHadFocus && planEditor.element.isConnected) planEditor.focus();
}

// ---- drag and drop (mouse; touch uses the Move up / Move down buttons) ----

let drag = null;

function clearDropMarks() {
  document.querySelectorAll('.drop-before, .drop-after, .dragging').forEach((node) => node.classList.remove('drop-before', 'drop-after', 'dragging'));
}

// Makes `node` draggable and a drop target among others of the same `kind` ("stop", or "day" inside one stop).
// onDrop(draggedItem, targetItem, after) decides what the drop means.
function dragAndDrop(node, { kind, scope, item, onDrop, canDrop }) {
  node.draggable = true;
  // Selecting text inside a field must not start a drag.
  node.addEventListener('mousedown', (event) => { node.draggable = !event.target.closest('input, textarea, select'); });
  node.addEventListener('dragstart', (event) => {
    drag = { kind, scope, item };
    node.classList.add('dragging');
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', String(item.id));
  });
  node.addEventListener('dragend', () => { drag = null; clearDropMarks(); });
  node.addEventListener('dragover', (event) => {
    if (!drag || drag.kind !== kind || drag.scope !== scope || drag.item === item) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    const box = node.getBoundingClientRect();
    const after = event.clientY > box.top + box.height / 2;
    node.classList.toggle('drop-after', after);
    node.classList.toggle('drop-before', !after);
  });
  node.addEventListener('dragleave', () => node.classList.remove('drop-before', 'drop-after'));
  node.addEventListener('drop', (event) => {
    if (!drag || drag.kind !== kind || drag.scope !== scope) return;
    event.preventDefault();
    const dragged = drag.item;
    const after = node.classList.contains('drop-after');
    drag = null;
    clearDropMarks();
    onDrop(dragged, item, after);
  });
}

function dropStop(dragged, target, after) {
  const ids = stopDropIds(state.stops, dragged.id, target.id, after);
  if (!ids) return;
  structure({ send: () => state.api.post(`trips/${state.id}/route-stops/reorder`, { orderedStopIds: ids }) });
}

function dropDay(dragged, target, after) {
  const order = dayDropOrder(state.groups, dragged, target, after);
  if (order === null) return;
  structure({ send: () => state.api.put(`trips/${state.id}/days/${dragged.id}`, { order }) });
}

function stepperFor(stop) {
  const planned = (delta) => {
    const next = stop.plannedDays + delta;
    if (next < 1) return;
    editStop(stop, { plannedDays: next }, { plannedDays: next });
  };
  const minus = el('button', { type: 'button', 'aria-label': `Fewer planned days for ${stop.name}`, text: '−' });
  const plus = el('button', { type: 'button', 'aria-label': `More planned days for ${stop.name}`, text: '+' });
  minus.disabled = stop.plannedDays <= 1;
  minus.addEventListener('click', () => planned(-1));
  plus.addEventListener('click', () => planned(1));
  return el('div', { class: 'stepper', role: 'group', 'aria-label': `Planned days for ${stop.name}` }, [minus, el('span', { text: String(stop.plannedDays) }), plus]);
}

function transportSelect(stop) {
  const select = el('select', { class: 'transport-select', id: `transport-${stop.id}`, 'aria-label': `Getting to ${stop.name}` }, [
    el('option', { value: '', text: 'Not set' }),
    ...TRANSPORT_TYPES.map((type) => el('option', { value: type, text: type })),
  ]);
  select.value = stop.transport || '';
  select.addEventListener('change', () => {
    if (!select.value) { select.value = stop.transport || ''; return; }
    editStop(stop, { transport: select.value }, { transport: select.value });
  });
  return select;
}

const PENCIL = '<path d="M4 20h4L19 9l-4-4L4 16z"></path>';

function closeStopEditor({ restoreFocus = true } = {}) {
  const id = state.editingStop;
  if (id === null) return;
  state.editingStop = null;
  render();
  const opener = restoreFocus ? document.querySelector(`[data-stop-open="${id}"]`) : null;
  if (opener) opener.focus();
}

// Changes are already saved, so besides Done, a click or tap anywhere outside the open stop closes it too.
// (Clicks on another stop's row are left to that row, which opens it.)
document.addEventListener('click', (event) => {
  if (state.editingStop === null) return;
  if (event.target.closest('.stop-edit, [data-stop-open], dialog, .chat-panel')) return;
  closeStopEditor({ restoreFocus: false });
});

// One compact row per stop. Opening a stop turns just that row into an editor; only one is open at a time.
function stopRow(group, index) {
  const { stop } = group;
  const number = el('span', { class: 'num', text: String(index + 1) });

  if (canEdit() && state.editingStop === stop.id) {
    // Changes are saved as they are made; Done just closes the editor.
    const done = el('button', { type: 'button', class: 'btn btn-primary btn-sm stop-done', text: 'Done' });
    done.addEventListener('click', () => closeStopEditor());
    const editor = el('div', { class: 'stop-row stop-edit', 'data-stop-id': String(stop.id), role: 'group', 'aria-label': `Editing ${stop.name}` }, [
      number,
      el('div', { class: 'stop-edit-body' }, [
        el('div', { class: 'stop-edit-head' }, [el('span', { class: 'day-title', text: stop.name }), done]),
        el('div', { class: 'stop-edit-fields' }, [
          el('div', { class: 'edit-field' }, [el('span', { class: 'field-label', 'aria-hidden': 'true', text: 'Planned days' }), stepperFor(stop)]),
          el('div', { class: 'edit-field' }, [el('label', { class: 'field-label', for: `transport-${stop.id}`, text: 'Transport' }), transportSelect(stop)]),
          el('span', { class: 'stop-edit-remove' }, actionButton('trash', `Remove ${stop.name}`, () => removeStop(stop, group.days.length), { danger: true })),
        ]),
      ]),
    ]);
    editor.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') { event.stopPropagation(); closeStopEditor(); }
    });
    return editor;
  }

  const text = el('span', { class: 'day-text' }, [
    el('span', { class: 'day-title', text: stop.name }),
    el('span', { class: 'muted small', text: stopMeta(stop, group.days.length) }),
  ]);
  text.lastChild.id = `stop-meta-${stop.id}`;
  const open = el('button', { type: 'button', class: 'stop-open', 'data-stop-nav': String(stop.id), 'aria-label': `Open days for ${stop.name}`, 'aria-describedby': `stop-meta-${stop.id}` }, [text]);
  open.addEventListener('click', () => stopRoute.open(stop.id));
  if (!canEdit()) return el('div', { class: 'stop-row', 'data-stop-id': String(stop.id) }, [number, open]);

  const icon = svg(PENCIL);
  [['viewBox', '0 0 24 24'], ['width', '16'], ['height', '16'], ['fill', 'none'], ['stroke', 'currentColor'], ['stroke-width', '2'], ['stroke-linecap', 'round'], ['stroke-linejoin', 'round'], ['aria-hidden', 'true']]
    .forEach(([name, value]) => icon.setAttribute(name, value));
  const edit = el('button', { type: 'button', class: 'stop-pencil', 'data-stop-open': String(stop.id), 'aria-label': `Edit stop ${stop.name}`, title: 'Edit stop', 'aria-expanded': 'false' }, icon);
  edit.addEventListener('click', () => {
    state.editingStop = stop.id;
    render();
    const done = document.querySelector('.stop-edit .stepper button:not(:disabled)');
    if (done) done.focus();
  });
  const row = el('div', { class: 'stop-row', 'data-stop-id': String(stop.id) }, [number, open, edit]);
  dragAndDrop(row, { kind: 'stop', scope: 'route', item: stop, onDrop: dropStop });
  return row;
}

function renderRoute() {
  const rows = state.groups.filter((group) => group.stop.id !== null).map(stopRow);
  nodes.routeList.replaceChildren(...(rows.length ? rows : [el('p', { class: 'muted empty-note', text: 'This trip has no stops yet.' })]));
}

function renderHeader() {
  const { trip } = state;
  const status = resolveStatus(trip);
  document.title = `${trip.name} | Plainer`;
  if (canEdit()) {
    nodes.name.replaceChildren(editable({ value: trip.name, label: 'trip name', onCommit: (name) => { if (name) editTrip('name', name); } }));
  } else {
    nodes.name.textContent = trip.name;
  }
  nodes.status.className = `badge b-${status}`;
  nodes.status.textContent = STATUS_LABEL[status];
  // Owners get the switch with a coloured status label in place of the badge; readers keep the badge.
  nodes.draftToggle.hidden = !canEdit();
  nodes.status.hidden = canEdit();
  nodes.draftToggle.dataset.status = status;
  nodes.draftLabel.textContent = STATUS_LABEL[status];
  nodes.draftSwitch.checked = trip.isDraft;
  const datesText = tripDatesLabel(trip.startDate, state.days.length);
  if (canEdit()) {
    nodes.dates.replaceChildren(editable({
      value: dateInputValue(trip.startDate), display: datesText, label: 'start date', type: 'date', placeholder: 'Set start date',
      onCommit: (value) => { const date = parseDateInput(value); if (date) editTrip('startDate', date); },
    }));
  } else {
    nodes.dates.textContent = datesText;
  }
  nodes.readonlyNote.hidden = canEdit();
  nodes.readonlyNote.textContent = `Shared by ${trip.sharedBy || 'a traveler'} · view only`;
  renderMenu();
  nodes.owner.textContent = isShared(trip) ? `Shared by ${trip.sharedBy || 'a traveler'}` : 'Owned by you';

  nodes.people.replaceChildren();
  if (state.people.length) {
    nodes.people.append(el('span', { text: 'Shared with ' }));
    state.people.forEach((person, index) => {
      nodes.people.append(el('span', {
        class: 'avatar xs', style: `background:${person.colour};${index ? 'margin-left:-6px' : ''}`,
        title: person.label, 'aria-label': person.label, text: person.initial,
      }));
    });
  }
}

// The stop in the address, if the trip still has it.
function currentStop() {
  const id = stopRoute.current();
  if (id === null || state.stops.some((stop) => stop.id === id)) return id;
  stopRoute.drop();
  return null;
}

function renderView() {
  const onStop = state.shownStop !== null;
  nodes.overview.hidden = onStop;
  nodes.routeSection.hidden = onStop;
  nodes.stopNav.hidden = !onStop;
  nodes.daysSection.hidden = !onStop;
  if (onStop) stopNav.update(state.stops.slice().sort((a, b) => a.order - b.order), state.shownStop);
}

function render() {
  state.shownStop = currentStop();
  const days = state.groups.find((group) => group.stop.id !== null && group.stop.id === state.shownStop)?.days || [];
  if (state.shownStop !== null && !state.openedStops.has(state.shownStop)) {
    state.openedStops.add(state.shownStop);
    if (days[0]) state.expanded.add(days[0].id);
  }
  renderHeader();
  renderOverview();
  renderDays();
  renderRoute();
  renderView();
  renderMap();
  pointAtStop(pointedStop); // the lists were rebuilt: keep whatever was being pointed at lit
  nodes.daysSub.textContent = `· ${plural(days.filter(hasPlan).length, 'day')} with a plan`;
  nodes.routeSub.textContent = `· ${plural(state.stops.length, 'stop')}`;
  nodes.addStop.hidden = !canEdit();
  nodes.shareBtn.hidden = !canEdit();
  nodes.assistantBtn.hidden = !canEdit();
  nodes.exportBtn.hidden = false;
}

// Moving between the route and a stop's days. What is being typed is saved first, as leaving the field would.
function showView() {
  if (!state.trip) return;
  const previous = state.shownStop; // read first: saving what was typed redraws the page
  const field = document.activeElement;
  if (field?.classList.contains('inline-input') && !planEditor?.element.contains(field)) field.blur();
  planEditor?.finish();
  document.querySelectorAll('dialog[open]').forEach((dialog) => dialog.close());
  pointedStop = null;
  render();
  if (planLeftBehind()) reportUnsavedPlan();
  if (previous === null && state.shownStop !== null) {
    window.scrollTo(0, 0);
    stopNav.focus();
  } else if (previous !== null && state.shownStop === null) {
    document.querySelector(`[data-stop-nav="${previous}"]`)?.focus();
  }
}

function showMessage(title, text, action, role) {
  nodes.skeleton.hidden = true;
  nodes.app.hidden = true;
  nodes.message.hidden = false;
  nodes.message.replaceChildren(el('div', { class: 'state', role }, [el('h2', { text: title }), el('p', { class: 'muted', text }), action]));
}

function notFound() {
  showMessage('Trip not found', 'It may have been deleted, or you may not have access to it.', el('a', { class: 'btn btn-primary', href: '/trips/', text: 'Back to all trips' }), 'alert');
}

function failed(error, retry) {
  const button = el('button', { type: 'button', class: 'btn btn-primary', text: 'Try again' });
  button.addEventListener('click', retry);
  const text = error.status === 0
    ? 'Check your internet connection and try again.'
    : 'Something went wrong on our side. Please try again in a moment.';
  showMessage('We couldn’t load this trip', text, button, 'alert');
}

function localStorageOrNull() {
  try { return window.localStorage; } catch (error) { return { getItem: () => null, setItem() {}, removeItem() {} }; }
}

function reviewTrip() {
  openReviewDialog({
    api: state.api,
    tripId: state.id,
    getValidation: () => state.validation,
    getDismissed: () => state.dismissed,
    setDismissed: (next) => { state.dismissed = next; writeDismissed(localStorageOrNull(), state.id, next); renderOverview(); },
    insertIndexFor: (stopId) => insertIndexForStop(state.groups, stopId),
    // A fix changed stops or days on the server: read everything back so the whole page matches.
    onFixed: async () => {
      await reloadLists();
      state.validation = await optional(state.api.get(`trips/${state.id}/validate`), state.validation);
      render();
      return state.validation;
    },
  });
}

// Optional extras never block the page: a failure just leaves that part out.
const optional = (promise, fallback) => promise.catch(() => fallback);

async function load(api, id) {
  const [dto, stops, days, validation, shares, sharedWithMe] = await Promise.all([
    api.get(`trips/${id}`),
    api.get(`trips/${id}/route-stops`),
    api.get(`trips/${id}/days`),
    optional(api.get(`trips/${id}/validate`), null),
    optional(api.get(`trip-shares/${id}`), []),
    optional(api.get('trip-shares'), []),
  ]);
  state.trip = tripFromDto(dto);
  const asShared = (sharedWithMe || []).find((trip) => String(trip.id) === String(id));
  if (asShared && !isShared(state.trip)) Object.assign(state.trip, { shareId: asShared.shareId ?? 0, sharedBy: asShared.sharedBy ?? null });
  state.stops = (stops || []).map(stopFromDto);
  state.days = (days || []).map(dayFromDto);
  state.groups = buildItinerary(state.stops, state.days);
  state.validation = validation;
  state.dismissed = readDismissed(localStorageOrNull(), id);
  state.people = isShared(state.trip) ? [] : sharedPeople(shares);
}

// ---- structure: add, move, remove, duplicate ----

function rebuild() {
  state.groups = buildItinerary(state.stops, state.days);
}

async function reloadLists() {
  const [stops, days] = await Promise.all([
    state.api.get(`trips/${state.id}/route-stops`),
    state.api.get(`trips/${state.id}/days`),
  ]);
  state.stops = (stops || []).map(stopFromDto);
  state.days = (days || []).map(dayFromDto);
  rebuild();
  refreshPlaces();
}

// Structure changes are sent one after another (they depend on each other's positions), then the lists are
// read back so the screen shows exactly what the server has. A failure also reads them back.
function structure({ apply = () => {}, send }) {
  save({
    key: 'structure',
    apply,
    send: async () => { await send(); await reloadLists(); render(); },
    revert: () => { reloadLists().then(render).catch(() => {}); },
  });
}

function flash(text) {
  nodes.live.textContent = text;
}

function addDay(stop) {
  structure({
    send: async () => {
      const created = await state.api.post(`trips/${state.id}/days?style=Insert`, {
        routeStopId: stop.id, order: insertIndexForStop(state.groups, stop.id), title: null, description: '',
      });
      state.expanded.add(created.id);
    },
  });
}

// The copy goes right after the original, inside the same stop.
function duplicateDay(day) {
  structure({
    send: async () => {
      const copy = await state.api.post(`trips/${state.id}/days?style=Insert`, duplicateDayBody(day, day.number));
      state.expanded.add(copy.id);
    },
  });
}

function deleteDay(day) {
  confirmAction({
    title: `Delete day ${day.number}?`,
    text: `“${day.title || `Day ${day.number}`}” and its plan will be deleted.`,
    okLabel: 'Delete day',
    run: () => new Promise((resolve) => {
      structure({
        apply: () => { state.days = state.days.filter((d) => d.id !== day.id); rebuild(); },
        send: () => state.api.delete(`trips/${state.id}/days/${day.id}`),
      });
      resolve();
    }),
  });
}

function removeStop(stop, dayCount) {
  confirmAction({
    title: `Remove ${stop.name}?`,
    text: dayCount ? `${stop.name} and its ${plural(dayCount, 'day')} will be removed.` : `${stop.name} will be removed from the route.`,
    okLabel: 'Remove stop',
    run: () => new Promise((resolve) => {
      if (state.editingStop === stop.id) state.editingStop = null;
      structure({
        apply: () => { state.stops = state.stops.filter((s) => s.id !== stop.id); state.days = state.days.filter((d) => d.stopId !== stop.id); rebuild(); },
        send: () => state.api.delete(`trips/${state.id}/route-stops/${stop.id}`),
      });
      resolve();
    }),
  });
}

// Place search for adding a stop or changing which place a stop is at. Resolves with the chosen place id, or null.
function pickPlace(title) {
  return new Promise((resolve) => {
    let sessionToken = null;
    let sequence = 0;
    let timer = null;
    let chosen = null;
    const input = el('input', { type: 'search', class: 'picker-input', placeholder: 'Search for a city or place', 'aria-label': 'Place', autocomplete: 'off' });
    const status = el('p', { class: 'muted small', role: 'status', 'aria-live': 'polite' });
    const list = el('ul', { class: 'picker-list' });
    const cancel = el('button', { type: 'button', class: 'btn btn-outline', text: 'Cancel' });
    const { dialog, close } = openDialog({ title, content: [input, status, list, el('div', { class: 'dialog-actions' }, cancel)] });
    cancel.addEventListener('click', close);
    dialog.addEventListener('close', () => resolve(chosen));

    async function search() {
      const description = input.value.trim();
      const mine = ++sequence;
      if (description.length < 2) { list.replaceChildren(); status.textContent = ''; return; }
      status.textContent = 'Searching…';
      try {
        const found = await state.api.get(`trips/${state.id}/locations`, sessionToken ? { description, sessionToken } : { description });
        if (mine !== sequence) return;
        sessionToken = found.sessionToken || sessionToken;
        const places = found.locations || [];
        status.textContent = places.length ? '' : 'No places found. Try another spelling.';
        list.replaceChildren(...places.map((place) => {
          const choose = el('button', { type: 'button', class: 'picker-item' }, [
            el('span', { class: 'day-title', text: place.mainText }),
            el('span', { class: 'muted small', text: place.secondaryText || '' }),
          ]);
          choose.addEventListener('click', () => { chosen = place.id; close(); });
          return el('li', {}, choose);
        }));
      } catch (error) {
        if (mine === sequence) status.textContent = 'Couldn’t search right now. Try again.';
      }
    }
    input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(search, 300); });
    input.focus();
  });
}

function generateDays(stop, group) {
  openGenerateDaysDialog({
    api: state.api,
    tripId: state.id,
    stop,
    existingCount: group.days.length,
    pinnedCount: group.days.reduce((count, day) => count + readPins(day.description).length, 0),
    onGenerated: (generated, mode) => structure({
      send: async () => {
        const current = state.groups.find((g) => g.stop.id === stop.id);
        let order = insertIndexForStop(state.groups, stop.id);
        if (mode === 'replace' && current) {
          order = daysBeforeStop(state.groups, stop.id);
          for (const day of current.days) await state.api.delete(`trips/${state.id}/days/${day.id}`);
        }
        const created = await state.api.post(`trips/${state.id}/days/batch`, generatedDaysBody(stop.id, order, generated));
        (created || []).forEach((day) => state.expanded.add(day.id));
        state.editingStop = null;
      },
    }),
  });
}

async function addStop() {
  const locationId = await pickPlace('Add a stop');
  if (!locationId) return;
  structure({
    send: async () => {
      const created = await state.api.post(`trips/${state.id}/route-stops`, { order: state.stops.length, locationId });
      state.editingStop = created.id;
    },
  });
}

// ---- trip actions (⋯ menu) ----

function setMenuOpen(open) {
  nodes.menu.hidden = !open;
  nodes.menuButton.setAttribute('aria-expanded', String(open));
}

function flashError(text) {
  nodes.saveStatus.hidden = false;
  nodes.saveStatus.dataset.status = 'error';
  nodes.saveText.textContent = text;
  nodes.saveRetry.hidden = true;
  nodes.live.textContent = text;
}

const confirmAction = confirmDialog;

async function duplicateTrip() {
  try {
    const copy = await state.api.post(`trips/${state.id}/clone`);
    location.assign('/trip/?id=' + encodeURIComponent(copy.id));
  } catch (error) {
    flashError('Couldn’t duplicate this trip');
  }
}

function deleteTrip() {
  confirmAction({
    title: 'Delete this trip?',
    text: `“${state.trip.name}” and everything in it will be deleted. This can’t be undone.`,
    okLabel: 'Delete trip',
    run: async () => {
      await state.api.delete(`trips/${state.id}`);
      location.replace('/trips/');
    },
  });
}

function leaveTrip() {
  confirmAction({
    title: 'Leave this trip?',
    text: `“${state.trip.name}” will disappear from your list. Ask ${state.trip.sharedBy || 'the owner'} to share it again if you change your mind.`,
    okLabel: 'Leave trip',
    run: async () => {
      await state.api.delete(`trip-shares/unsubscribe/${state.id}`);
      location.replace('/trips/');
    },
  });
}

function renderMenu() {
  const item = (text, handler, className = '') => {
    const button = el('button', { type: 'button', role: 'menuitem', class: className, text });
    button.addEventListener('click', () => { setMenuOpen(false); handler(); });
    return button;
  };
  nodes.menu.replaceChildren(...(canEdit()
    ? [item('Duplicate trip', duplicateTrip), item('Delete trip…', deleteTrip, 'danger')]
    : [item('Leave trip…', leaveTrip, 'danger')]));
}

nodes.addStop.addEventListener('click', addStop);
nodes.draftSwitch.addEventListener('change', () => editTrip('isDraft', nodes.draftSwitch.checked));

let chat = null;

// The assistant is a side panel the page stays usable beside. When it changes the trip, the page is read back, but not
// while the user is typing in a field or an edit is still saving (that would wipe what they are doing).
async function reloadAfterAssistant() {
  for (let waited = 0; waited < 15000; waited += 300) {
    const typing = (document.activeElement && document.activeElement.classList.contains('inline-input')) || planEditor !== null;
    if (!typing && !queue.isBusy()) break;
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  await load(state.api, state.id);
  render();
}

function ensureChat() {
  if (!chat) chat = createTripChat({ api: state.api, tripId: state.id, onChanged: reloadAfterAssistant, opener: nodes.assistantBtn });
  return chat;
}

nodes.assistantBtn.addEventListener('click', () => ensureChat().toggle());

nodes.shareBtn.addEventListener('click', () => {
  openShareDialog({
    api: state.api, tripId: state.id, tripName: state.trip.name,
    onChange: (shares) => { state.people = sharedPeople(shares); renderHeader(); },
  });
});

nodes.exportBtn.addEventListener('click', async () => {
  const label = nodes.exportBtn.querySelector('.btn-label');
  nodes.exportBtn.disabled = true;
  label.textContent = 'Preparing…';
  try {
    const { blob, fileName } = await state.api.download(`trips/${state.id}/export/pdf`);
    // The server names the file (trip name and dates); if the header isn't readable, build a name here.
    const link = el('a', { href: URL.createObjectURL(blob), download: fileName || pdfFileName(state.trip.name) });
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 10000);
  } catch (error) {
    flashError('Couldn’t export this trip. Please try again.');
  }
  label.textContent = 'Export PDF';
  nodes.exportBtn.disabled = false;
});

nodes.menuButton.addEventListener('click', () => {
  const open = nodes.menu.hidden;
  setMenuOpen(open);
  if (open) nodes.menu.querySelector('button').focus();
});
document.addEventListener('click', (event) => {
  if (!nodes.menu.hidden && !nodes.menuWrap.contains(event.target)) setMenuOpen(false);
});
document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape' || nodes.menu.hidden) return;
  setMenuOpen(false);
  nodes.menuButton.focus();
});

// ---- keep in step with edits made elsewhere (another tab, the phone app) ----

async function refreshWhenIdle() {
  const editing = (document.activeElement && document.activeElement.classList.contains('inline-input')) || planEditor !== null;
  if (document.hidden || queue.isBusy() || queue.status() === 'error' || editing || !state.trip  || document.querySelector('dialog[open]')) return;
  try {
    await load(state.api, state.id);
    if (queue.isBusy()) return;
    render();
    refreshPlaces();
  } catch (error) { /* keep what is on screen; the next return to the tab tries again */ }
}
document.addEventListener('visibilitychange', refreshWhenIdle);
window.addEventListener('focus', refreshWhenIdle);

async function start() {
  const id = parseTripId(location.search);
  const user = await requireUser();
  initAppHeader(user);
  if (!id) return notFound();

  nodes.skeleton.hidden = false;
  nodes.message.hidden = true;
  state.api = createApi(user);
  state.id = id;
  try {
    await load(state.api, id);
  } catch (error) {
    if (error.status === 401) {
      await signOut();
      location.replace('/login/');
      return;
    }
    if (error.status === 403 || error.status === 404) return notFound();
    return failed(error, start);
  }
  render();
  refreshPlaces();
  nodes.skeleton.hidden = true;
  nodes.app.hidden = false;
  if (canEdit()) {
    const assistant = ensureChat();
    if (assistant.wasOpen) assistant.open({ focus: false }); // picked up where it was left, even after a reload
  }
}

start();
// Plans show as plain lines until the editor bundle is here, then formatted.
loadRichText().then(() => { if (state.trip) renderDays(); }, () => {});
