import { MAP_X_LIMIT, MAP_Y_LIMIT, suggestedOutline } from './classroom-outline.js';

const cardWidth = 176;
const cardHeight = 76;
const gapX = 28;
const gapY = 46;
const svgNS = 'http://www.w3.org/2000/svg';
const clock = seconds => Math.floor(seconds / 60) + ':' + String(Math.floor(seconds % 60)).padStart(2, '0');
export function make(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}
export function button(text, action, className = 'smallbutton') {
  const control = make('button', text, className);
  control.type = 'button';
  control.onclick = action;
  return control;
}

function layout(nodes) {
  const byId = new Map(nodes.map(node => [node.id, node]));
  const levels = new Map(), layers = [];
  function depth(id) {
    if (!levels.has(id)) {
      const parents = byId.get(id).prerequisites.filter(parent => byId.has(parent));
      levels.set(id, parents.length ? Math.max(...parents.map(depth)) + 1 : 0);
    }
    return levels.get(id);
  }
  for (const node of nodes) (layers[depth(node.id)] ??= []).push(node);
  const positions = new Map(nodes.filter(node => node.position).map(node => [node.id, node.position]));
  const spacing = cardWidth + gapX;
  layers.forEach((layer, y) => layer.forEach((node, x) => {
    if (positions.has(node.id)) return;
    const center = (x - (layer.length - 1) / 2) * spacing;
    const top = y * (cardHeight + gapY);
    const row = [...positions.values()].filter(point => Math.abs(point.y - top) < cardHeight + 4);
    const candidates = [center];
    for (let offset = spacing; offset < MAP_X_LIMIT * 2; offset += spacing) {
      candidates.push(center + offset, center - offset);
    }
    const open = candidates.find(point => Math.abs(point) <= MAP_X_LIMIT &&
      row.every(other => Math.abs(other.x - point) >= cardWidth + 4));
    positions.set(node.id, { x: open ?? center, y: top });
  }));
  return positions;
}

function svgElement(tag, attrs) {
  const el = document.createElementNS(svgNS, tag);
  for (const [name, value] of Object.entries(attrs)) el.setAttribute(name, value);
  return el;
}

export function renderClassroomGraph(root, map, videos, { selected, onSelect, onMove } = {}) {
  const previous = root.querySelector('.classroom-graph');
  const scroll = previous ? { x: previous.scrollLeft, y: previous.scrollTop } : null;
  const focusedId = root.contains(document.activeElement) ? document.activeElement?.dataset.moveFor : null;
  root.replaceChildren();
  if (!map.nodes.length) {
    root.append(make('p', onMove ? '新增方塊後即可排列學習地圖。' : '尚未有影片。', 'hint'));
    return { select() {} };
  }
  const positions = layout(map.nodes);
  const coords = [...positions.values()];
  const margin = onMove ? 58 : 20;
  const left = Math.min(...coords.map(point => point.x)) - cardWidth / 2 - margin;
  const right = Math.max(...coords.map(point => point.x)) + cardWidth / 2 + margin;
  const top = Math.min(...coords.map(point => point.y)) - margin;
  const bottom = Math.max(...coords.map(point => point.y)) + cardHeight + margin;
  const area = make('div', undefined, 'classroom-graph');
  area.tabIndex = 0;
  area.setAttribute('aria-label', '學習地圖，可捲動查看完整流程');
  const board = make('div', undefined, 'classroom-graph-board');
  board.style.width = right - left + 'px';
  board.style.height = bottom - top + 'px';
  const links = svgElement('svg', { 'aria-hidden': 'true', focusable: 'false' });
  const markerId = 'map-arrow-' + crypto.randomUUID();
  const defs = svgElement('defs', {});
  const marker = svgElement('marker', {
    id: markerId, viewBox: '0 0 8 8', markerWidth: 6, markerHeight: 6, refX: 7, refY: 4, orient: 'auto',
  });
  marker.append(svgElement('path', { d: 'M 0 0 L 8 4 L 0 8 Z', class: 'classroom-graph-arrow' }));
  defs.append(marker);
  links.append(defs);
  board.append(links);
  const edges = [];
  for (const item of map.nodes) {
    for (const parent of item.prerequisites) {
      if (!positions.has(parent)) continue;
      const path = svgElement('path', { class: 'classroom-graph-edge', 'marker-end': 'url(#' + markerId + ')' });
      edges.push({ from: parent, to: item.id, path });
      links.append(path);
    }
  }
  function redrawEdges() {
    for (const { from, to, path } of edges) {
      const parent = positions.get(from), child = positions.get(to);
      const x1 = parent.x - left, x2 = child.x - left;
      const y1 = parent.y - top + cardHeight, y2 = child.y - top - 5;
      const bend = (y1 + y2) / 2;
      const outer = Math.max(5, Math.min(x1, x2) - cardWidth / 2 - 10);
      const line = y2 > y1 + 20
        ? 'M ' + x1 + ' ' + y1 + ' V ' + bend + ' H ' + x2 + ' V ' + y2
        : 'M ' + x1 + ' ' + y1 + ' V ' + (y1 + 12) + ' H ' + outer + ' V ' + (y2 - 12) + ' H ' + x2 + ' V ' + y2;
      path.setAttribute('d', line);
    }
  }
  const resources = new Set(videos.map(video => video.id));
  const controls = new Map(), handles = new Map();
  const titles = new Map(map.nodes.map(item => [item.id, item.title]));
  function select(id) {
    for (const [key, control] of controls) control.setAttribute('aria-pressed', String(key === id));
  }
  for (const item of map.nodes) {
    const block = make('div', undefined, 'classroom-graph-block');
    const ready = resources.has(item.videoId);
    const control = button(undefined, () => onSelect?.(item), 'classroom-graph-node');
    control.append(make('strong', item.title), make('small', ready ?
      (item.start ? '影片 · ' + clock(item.start) : '影片') : '尚未有影片'));
    control.classList.toggle('is-empty', !ready);
    if (item.prerequisites.length) {
      control.append(make('span', '先修：' + item.prerequisites.map(id => titles.get(id)).join('、'), 'map-sr-only'));
    }
    controls.set(item.id, control);
    block.append(control);
    const positionBlock = point => {
      block.style.left = point.x - left - cardWidth / 2 + 'px';
      block.style.top = point.y - top + 'px';
    };
    positionBlock(positions.get(item.id));
    if (onMove) {
      const handle = button('⋮⋮', null, 'classroom-graph-handle');
      handle.setAttribute('aria-label', '移動「' + item.title + '」，可使用方向鍵');
      handle.dataset.moveFor = item.id;
      handles.set(item.id, handle);
      block.append(handle);
      const bound = point => ({
        x: Math.min(MAP_X_LIMIT, right - cardWidth / 2 - 8, Math.max(-MAP_X_LIMIT, left + cardWidth / 2 + 8, Math.round(point.x))),
        y: Math.min(MAP_Y_LIMIT, bottom - cardHeight - 8, Math.max(0, top + 8, Math.round(point.y))),
      });
      const update = point => { positions.set(item.id, point); positionBlock(point); redrawEdges(); };
      function commit(point, origin) {
        if (point.x === origin.x && point.y === origin.y) return;
        const overlaps = [...positions].some(([id, other]) => id !== item.id &&
          Math.abs(other.x - point.x) < cardWidth + 4 && Math.abs(other.y - point.y) < cardHeight + 4);
        if (overlaps) { update(origin); return; }
        onMove(item, point);
      }
      let drag;
      handle.onpointerdown = event => {
        if (event.button !== 0 || drag) return;
        drag = { id: event.pointerId, x: event.clientX, y: event.clientY, origin: positions.get(item.id), moved: false };
        handle.setPointerCapture(event.pointerId);
      };
      handle.onpointermove = event => {
        if (drag?.id !== event.pointerId) return;
        const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
        if (!drag.moved && Math.hypot(dx, dy) < 5) return;
        drag.moved = true;
        block.classList.add('is-dragging');
        update(bound({ x: drag.origin.x + dx, y: drag.origin.y + dy }));
      };
      const end = (event, canceled) => {
        if (drag?.id !== event.pointerId) return;
        const { origin, moved } = drag;
        drag = null;
        block.classList.remove('is-dragging');
        if (!moved) return;
        if (canceled) update(origin); else commit(positions.get(item.id), origin);
      };
      handle.onpointerup = event => end(event, false);
      handle.onpointercancel = event => end(event, true);
      handle.onlostpointercapture = event => end(event, true);
      handle.onkeydown = event => {
        const movement = { ArrowUp: [0, -24], ArrowDown: [0, 24], ArrowLeft: [-24, 0], ArrowRight: [24, 0] }[event.key];
        if (!movement) return;
        event.preventDefault();
        const origin = positions.get(item.id);
        commit(bound({ x: origin.x + movement[0], y: origin.y + movement[1] }), origin);
      };
    }
    board.append(block);
  }
  area.append(board);
  root.append(area);
  redrawEdges();
  select(selected ?? map.nodes[0].id);
  area.scrollLeft = scroll?.x ?? Math.max(0, ((right - left) - area.clientWidth) / 2);
  area.scrollTop = scroll?.y ?? 0;
  if (focusedId) handles.get(focusedId)?.focus({ preventScroll: true });
  return { select };
}

export function renderLearningMap(root, map, videos, onVideo) {
  const outline = map ?? suggestedOutline(videos);
  const resources = new Map(videos.map(video => [video.id, video]));
  const nodes = new Map(outline.nodes.map(item => [item.id, item]));
  const graph = make('div'), details = make('div', undefined, 'learning-map-details');
  root.replaceChildren(graph);
  if (outline.nodes.length) {
    const expand = button('展開完整地圖', () => {
      const expanded = graph.classList.toggle('is-expanded');
      expand.setAttribute('aria-expanded', String(expanded));
      expand.textContent = expanded ? '收合地圖' : '展開完整地圖';
    });
    expand.setAttribute('aria-expanded', 'false');
    const actions = make('div', undefined, 'classroom-map-actions');
    actions.append(expand);
    root.prepend(actions);
    root.append(details);
    const list = make('details', undefined, 'learning-map-list');
    list.append(make('summary', '以清單查看學習地圖'));
    const entries = make('ol');
    for (const item of outline.nodes) {
      const entry = make('li');
      if (resources.has(item.videoId)) entry.append(button('播放「' + item.title + '」', () => select(item, true)));
      else entry.append(make('span',item.title+'（尚未有影片）'));
      if (item.prerequisites.length) entry.append(make('p','先修：'+item.prerequisites.map(id=>nodes.get(id)?.title).filter(Boolean).join('、'),'hint'));
      entries.append(entry);
    }
    list.append(entries);
    root.append(list);
  }
  let diagram;
  function select(item, play = false) {
    diagram.select(item.id);
    const source = resources.get(item.videoId);
    details.replaceChildren(make('h3', item.title));
    if (item.description) details.append(make('p', item.description));
    if (item.prerequisites.length) {
      details.append(make('p', '先修：' + item.prerequisites.map(id => nodes.get(id)?.title).filter(Boolean).join('、'), 'hint'));
    }
    if (!source) details.append(make('p', '尚未有影片', 'hint'));
    else {
      const label = item.start ? '從 ' + clock(item.start) + ' 播放' : '播放影片';
      details.append(button(label, () => onVideo(item), 'btn secondary'));
      if (play) onVideo(item);
    }
  }
  diagram = renderClassroomGraph(graph, outline, videos, { onSelect: item => select(item, true) });
  if (outline.nodes.length) select(outline.nodes[0]);
}
