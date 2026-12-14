import { CHAPTER_LIMIT, MAP_NODE_LIMIT, editableOutline, validateLearningMap } from './classroom-outline.js';
import { button, make, renderClassroomGraph } from './classroom-graph.js';

const format = value => JSON.stringify(value, null, 2);
const option = (value, title) => Object.assign(make('option', title), { value });
function field(label, input) {
  const wrap = make('label', label, 'ce-field');
  wrap.append(input);
  return wrap;
}
function textInput(value, maxLength) {
  return Object.assign(make('input'), { type: 'text', value, maxLength, required: true });
}

export async function mountMapEditor(root, { api, course }) {
  if (!root.isConnected) return;
  const path = '/api/manage/learning-map';
  const status = make('p', undefined, 'hint'), publication = make('p', undefined, 'hint');
  status.setAttribute('role', 'status');
  status.hidden = true;

  const chaptersPane = make('section', undefined, 'outline-panel');
  const chapters = make('div', undefined, 'outline-chapter-list');
  const chapterFields = make('div');
  const addChapter = button('新增章節', () => {
    if (!canEdit()) return;
    const chapter = { id: crypto.randomUUID(), title: '新章節' };
    model.chapters.push(chapter);
    chapterId = chapter.id;
    selectedId = null;
    redraw();
    chapterFields.querySelector('input')?.focus();
  }, 'secondary');
  chaptersPane.append(make('h4', '教室章節'), chapters, chapterFields, addChapter);

  const mapPane = make('section', undefined, 'outline-panel');
  const graph = make('div'), nodeFields = make('div');
  const graphActions = make('div', undefined, 'ce-buttons');
  const addNode = button('新增方塊', () => {
    if (!canEdit()) return;
    selectedId = addLesson('新方塊').id;
    redraw();
    nodeFields.querySelector('input')?.focus();
  }, 'secondary');
  const addVideos = button('加入未編排影片', () => {
    if (!canEdit()) return;
    const unassigned = availableVideos();
    const added = unassigned.slice(0, MAP_NODE_LIMIT - model.nodes.length);
    for (const video of added) addLesson(video.title.slice(0, 100), video.id);
    redraw();
    message('已將 ' + added.length + ' 部影片加入此章。');
  }, 'secondary');
  const resetLayout = button('依先修關係自動排列', () => {
    if (!canEdit()) return;
    for (const node of model.nodes) delete node.position;
    sync();
    drawGraph();
    message('已依先修關係排列方塊。');
  }, 'secondary');
  graphActions.append(addNode, addVideos, resetLayout);
  mapPane.append(make('h4', '學習地圖'), make('p', '點選方塊可設定影片與先修關係。拖拉方塊右側的把手可調整位置。', 'hint'),
    graphActions, graph, nodeFields);

  const jsonPanel = make('details', undefined, 'outline-json');
  const editor = Object.assign(make('textarea'), { rows: 12, spellcheck: false });
  const file = Object.assign(make('input'), { type: 'file', accept: '.json,application/json' });
  const applyJson = button('套用 JSON 至地圖', () => { try { useJson(editor.value); } catch (error) { message(error.message, true); } }, 'secondary');
  const exportJson = button('下載 JSON', () => {
    try {
      const map = prepare();
      const address = URL.createObjectURL(new Blob([format(map)], { type: 'application/json' }));
      const link = make('a');
      link.href = address;
      link.download = 'learning-map.json';
      link.click();
      setTimeout(() => URL.revokeObjectURL(address), 1000);
    } catch (error) { message(error.message, true); }
  }, 'secondary');
  const reference = make('details'), videoList = make('ul');
  reference.append(make('summary', '可用的影片 ID'), videoList);
  const jsonActions = make('div', undefined, 'ce-buttons');
  jsonActions.append(applyJson, exportJson);
  jsonPanel.append(make('summary', 'JSON 編輯與匯入'), field('學習地圖 JSON', editor),
    jsonActions, field('匯入學習地圖 JSON', file), reference);

  const commands = make('div', undefined, 'ce-buttons');
  const save = button('儲存草稿', () => void update('save'));
  const publish = button('發布章節與地圖', () => void update('publish'));
  const generate = button('用 AI 產生草稿', () => void update('generate'), 'secondary');
  commands.append(save, publish, generate);
  const workspace = make('div', undefined, 'outline-workspace');
  workspace.append(chaptersPane, mapPane);
  root.append(make('h3', '章節與學習地圖'), publication, status, workspace, jsonPanel, commands);

  let state, model, base, mirror, chapterId, selectedId, readNode, busy = false, formDirty = false;
  function message(text, error = false) {
    status.textContent = text;
    status.hidden = !text;
    status.className = error ? 'error' : 'hint';
  }
  const hasJsonEdits = () => editor.value !== mirror;
  const availableVideos = () => state.videos.filter(video => !model.nodes.some(node => node.videoId === video.id));
  function controls() {
    const dirty = mirror !== base || hasJsonEdits() || formDirty;
    const locked = !state || busy;
    workspace.inert = locked;
    editor.readOnly = file.disabled = applyJson.disabled = exportJson.disabled = save.disabled = locked;
    publish.disabled = locked || dirty || state?.draft?.version !== 2;
    generate.disabled = locked || !state?.aiAvailable || dirty;
    addChapter.disabled = locked || model.chapters.length >= CHAPTER_LIMIT;
    addNode.disabled = locked || model.nodes.length >= MAP_NODE_LIMIT;
    addVideos.disabled = addNode.disabled || !availableVideos().length;
    resetLayout.disabled = locked || !model.nodes.some(node => node.position);
  }
  function sync() {
    editor.value = mirror = format(model);
    controls();
  }
  function canEdit() {
    if (hasJsonEdits()) {
      message('請先套用 JSON，再繼續修改地圖。', true);
      return false;
    }
    try {
      if (formDirty) model = prepare();
      return true;
    } catch (error) { message(error.message, true); return false; }
  }
  function addLesson(title, videoId = null) {
    const node = { id: crypto.randomUUID(), title, chapterId, prerequisites: [], videoId, start: 0 };
    model.nodes.push(node);
    return node;
  }
  function prepare() {
    if (hasJsonEdits()) return editableOutline(validateLearningMap(editor.value, state.videos), state.videos);
    const candidate = structuredClone(model);
    if (readNode && formDirty) readNode(candidate);
    return validateLearningMap(candidate, state.videos);
  }
  function useJson(value) {
    model = editableOutline(validateLearningMap(value, state.videos), state.videos);
    redraw();
    message('JSON 已套用到地圖，儲存草稿後可發布給學生。');
  }
  function drawGraph() {
    const diagram = renderClassroomGraph(graph, model, state.videos, {
      selected: selectedId,
      onSelect(item) {
        const changed = formDirty;
        if (!canEdit()) return;
        selectedId = item.id;
        chapterId = model.nodes.find(node => node.id === item.id).chapterId;
        sync();
        drawChapters();
        drawNodeFields();
        if (changed) drawGraph(); else diagram.select(item.id);
      },
      onMove(item, position) {
        if (!canEdit()) { drawGraph(); return; }
        model.nodes.find(node => node.id === item.id).position = position;
        sync();
        drawGraph();
      },
    });
  }
  function drawChapters() {
    const chip = (chapter, index) => {
      const control = button(chapter.title, () => {
        if (!canEdit()) return;
        chapterId = chapter.id;
        selectedId = model.nodes.find(node => node.chapterId === chapterId)?.id;
        redraw();
      }, 'secondary outline-chapter-choice');
      control.setAttribute('aria-pressed', String(chapter.id === chapterId));
      control.append(make('small', String(index + 1)));
      return control;
    };
    chapters.replaceChildren(...model.chapters.map(chip));
    const index = model.chapters.findIndex(chapter => chapter.id === chapterId);
    const chapter = model.chapters[index];
    const title = textInput(chapter.title, 100);
    const rename = make('form', undefined, 'ce-group');
    rename.append(field('章節名稱', title), Object.assign(make('button', '儲存章節名稱', 'secondary'), { type: 'submit' }));
    rename.onsubmit = event => {
      event.preventDefault();
      if (!canEdit()) return;
      const updated = title.value.trim();
      if (!updated) { message('請輸入章節名稱。', true); return; }
      model.chapters[index].title = updated;
      redraw();
    };
    const move = (label, offset) => {
      const control = button(label, () => {
        if (!canEdit()) return;
        [model.chapters[index], model.chapters[index + offset]] = [model.chapters[index + offset], model.chapters[index]];
        redraw();
      }, 'secondary');
      control.disabled = !model.chapters[index + offset];
      return control;
    };
    const edit = make('div', undefined, 'ce-buttons');
    const remove = button('移除空章節', () => {
      if (!canEdit() || model.nodes.some(item => item.chapterId === chapterId)) return;
      model.chapters.splice(index, 1);
      chapterId = model.chapters[Math.max(0, index - 1)].id;
      redraw();
    }, 'secondary');
    remove.disabled = model.chapters.length === 1 || model.nodes.some(item => item.chapterId === chapterId);
    edit.append(move('上移章節', -1), move('下移章節', 1), remove);
    chapterFields.replaceChildren(rename, edit);
  }
  function drawNodeFields() {
    const node = model.nodes.find(item => item.id === selectedId);
    readNode = null;
    formDirty = false;
    nodeFields.replaceChildren();
    if (!node) { controls(); return; }
    const title = textInput(node.title, 100);
    const chapter = make('select');
    chapter.append(...model.chapters.map(group => option(group.id, group.title)));
    chapter.value = node.chapterId;
    const resource = make('select');
    resource.append(option('', '尚未有影片'), ...state.videos.map(video => option(video.id, video.title)));
    resource.value = node.videoId ?? '';
    const start = Object.assign(make('input'), {
      type: 'number', min: '0', max: '86400', step: 'any', value: node.start, disabled: !resource.value,
    });
    resource.onchange = () => { start.disabled = !resource.value; };
    const description = Object.assign(make('textarea'), { maxLength: 300, rows: 2, value: node.description ?? '' });
    const links = make('fieldset', undefined, 'outline-prerequisites');
    links.append(make('legend', '先修方塊'));
    const choices = model.nodes.filter(item => item.id !== node.id).map(item => {
      const check = Object.assign(make('input'), { type: 'checkbox', value: item.id, checked: node.prerequisites.includes(item.id) });
      const label = make('label');
      label.append(check, make('span', item.title));
      links.append(label);
      return check;
    });
    if (!choices.length) links.append(make('span', '加入其他方塊後可設定先修關係。', 'hint'));
    const fields = make('div', undefined, 'outline-node-fields');
    fields.append(field('方塊名稱', title), field('所屬章節', chapter), field('對應影片', resource), field('影片起始秒數', start));
    const form = make('form', undefined, 'ce-group');
    readNode = value => Object.assign(value.nodes.find(item => item.id === node.id), {
      title: title.value, chapterId: chapter.value, videoId: resource.value || null, start: Number(start.value),
      description: description.value, prerequisites: choices.filter(check => check.checked).map(check => check.value),
    });
    form.oninput = () => { formDirty = true; controls(); };
    form.onchange = form.oninput;
    form.onsubmit = event => {
      event.preventDefault();
      if (!canEdit()) return;
      chapterId = model.nodes.find(item => item.id === node.id).chapterId;
      redraw();
      message('已更新方塊，儲存草稿後可發布。');
    };
    const actions = make('div', undefined, 'ce-buttons');
    const reorder = (label, offset) => {
      const ordered = model.nodes.filter(item => item.chapterId === node.chapterId);
      const other = ordered[ordered.findIndex(item => item.id === node.id) + offset];
      const control = button(label, () => {
        if (!canEdit()) return;
        const first = model.nodes.findIndex(item => item.id === node.id);
        const second = model.nodes.findIndex(item => item.id === other.id);
        if (model.nodes[first].chapterId !== model.nodes[second].chapterId) { redraw(); return; }
        [model.nodes[first], model.nodes[second]] = [model.nodes[second], model.nodes[first]];
        redraw();
      }, 'secondary');
      control.disabled = !other;
      return control;
    };
    actions.append(Object.assign(make('button', '套用方塊設定', 'secondary'), { type: 'submit' }),
      reorder('本章內上移', -1), reorder('本章內下移', 1),
      button('移除方塊', () => {
        if (hasJsonEdits()) { message('請先套用 JSON，再繼續修改地圖。', true); return; }
        model.nodes = model.nodes.filter(item => item.id !== node.id);
        for (const item of model.nodes) item.prerequisites = item.prerequisites.filter(id => id !== node.id);
        selectedId = null;
        redraw();
      }, 'secondary'));
    form.append(make('h4', '方塊設定'), fields, field('方塊說明', description), links, actions);
    nodeFields.append(form);
    controls();
  }
  function redraw() {
    if (!model.chapters.some(chapter => chapter.id === chapterId)) chapterId = model.chapters[0].id;
    if (!model.nodes.some(node => node.id === selectedId)) selectedId = model.nodes.find(node => node.chapterId === chapterId)?.id;
    drawChapters();
    drawNodeFields();
    drawGraph();
    sync();
  }
  function render(data) {
    state = data;
    model = editableOutline(data.draft ?? data.published ?? data.suggested, data.videos);
    base = format(data.draft?.version === 2 ? data.draft : model);
    publication.textContent = data.published
      ? '學生目前可查看已發布的章節與地圖，編輯後請儲存草稿並重新發布。'
      : '章節與地圖會一起發布到教室。未指定影片的方塊也會顯示給學生。';
    videoList.replaceChildren(...data.videos.map(video => make('li', video.title + ' · ' + video.id)));
    reference.hidden = !data.videos.length;
    redraw();
  }
  async function update(action) {
    if (!state || busy) return;
    try {
      const map = action === 'save' ? prepare() : null;
      busy = true;
      controls();
      message(action === 'generate' ? '正在依逐字稿整理草稿…' : '正在儲存…');
      const data = await api(path, { course_id: course, action, revision: state.revision, ...(map ? { map } : {}) });
      if (!root.isConnected) return;
      render(data);
      message(action === 'publish' ? '章節與學習地圖已發布。' :
        action === 'generate' ? 'AI 草稿已儲存。確認方塊與影片後可發布。' : '草稿已儲存。');
    } catch (error) { message(error.message, true); }
    finally { busy = false; controls(); }
  }
  editor.oninput = controls;
  file.onchange = async () => {
    const source = file.files[0];
    if (!source) return;
    try {
      if (source.size > 200000) throw Error('學習地圖 JSON 檔案上限為 200 KB。');
      const value = await source.text();
      if (root.isConnected) useJson(value);
    } catch (error) { message(error.message, true); }
    finally { file.value = ''; }
  };
  controls();
  try {
    const data = await api(path + '?' + new URLSearchParams({ course }));
    if (root.isConnected) { render(data); message(''); }
  } catch (error) { message(error.message, true); }
}
