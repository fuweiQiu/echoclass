export const MAP_NODE_LIMIT = 40;
export const CHAPTER_LIMIT = 20;
export const MAP_X_LIMIT = 4000;
export const MAP_Y_LIMIT = 6500;

const idPattern = /^[a-z\d_-]{1,64}$/i;
const isId = value => typeof value === 'string' && idPattern.test(value);
const fail = (status, message) => { throw Object.assign(Error(message), { status }); };

export function validateLearningMap(input, videos) {
  if (typeof input === 'string') {
    if (input.length > 64000) fail(413, '學習地圖 JSON 最多 64,000 字元。');
    try { input = JSON.parse(input.replace(/^\uFEFF/, '')); }
    catch { fail(400, '無法讀取 JSON，請檢查檔案格式。'); }
  }
  const version = input?.version;
  const classroom = version === 2;
  if (![1, 2].includes(version) || !Array.isArray(input.nodes) ||
      (!classroom && input.nodes.length === 0) || input.nodes.length > MAP_NODE_LIMIT) {
    fail(400, '學習地圖需要 version 1 或 2，並最多包含 40 個節點。');
  }
  let chapters;
  if (classroom) {
    if (!Array.isArray(input.chapters) || input.chapters.length === 0 || input.chapters.length > CHAPTER_LIMIT) {
      fail(400, '每間教室需要 1 至 20 個章節。');
    }
    chapters = input.chapters.map((chapter, i) => {
      const title = typeof chapter?.title === 'string' ? chapter.title.trim() : '';
      if (!isId(chapter?.id) || !title || title.length > 100) fail(400, '第 ' + (i + 1) + ' 章的 ID 或名稱有誤。');
      return { id: chapter.id, title };
    });
  }
  const chapterIds = new Set(chapters?.map(chapter => chapter.id));
  if (classroom && chapterIds.size !== chapters.length) fail(400, '章節 ID 不可重複。');
  const allowed = new Set(videos.map(video => video.id));
  const nodes = input.nodes.map((node, i) => {
    const label = '第 ' + (i + 1) + ' 個方塊';
    const title = typeof node?.title === 'string' ? node.title.trim() : '';
    const description = node?.description ?? '';
    if (!isId(node?.id) || !title || title.length > 100 || typeof description !== 'string' ||
        description.length > 300 || !Array.isArray(node.prerequisites) ||
        node.prerequisites.length >= MAP_NODE_LIMIT || !node.prerequisites.every(isId)) {
      fail(400, label + '的 ID、標題、說明或先修節點格式有誤。');
    }
    const videoId = classroom && (node.videoId == null || node.videoId === '') ? null : node.videoId;
    const start = node.start ?? (classroom ? 0 : undefined);
    if ((videoId !== null || !classroom) && !allowed.has(videoId)) {
      fail(400, label + '須指向本課程可播放的影片，或保留為尚未有影片。');
    }
    if (!Number.isFinite(start) || start < 0 || start > 86400) fail(400, label + '的起始秒數有誤。');
    const item = { id: node.id, title, description: description.trim(),
      prerequisites: [...new Set(node.prerequisites)], videoId, start: videoId === null ? 0 : start };
    if (classroom) {
      if (!chapterIds.has(node.chapterId)) fail(400, label + '找不到所屬章節。');
      item.chapterId = node.chapterId;
      if (node.position != null) {
        const { x, y } = node.position;
        if (!Number.isInteger(x) || Math.abs(x) > MAP_X_LIMIT || !Number.isInteger(y) || y < 0 || y > MAP_Y_LIMIT) {
          fail(400, label + '的地圖座標超出範圍。');
        }
        item.position = { x, y };
      }
    }
    return item;
  });
  const lookup = new Map(nodes.map(node => [node.id, node]));
  if (lookup.size !== nodes.length) fail(400, '學習地圖有重複的節點 ID。');
  const visiting = new Set(), complete = new Set();
  function inspect(id) {
    if (complete.has(id)) return;
    if (visiting.has(id)) fail(400, '先修節點形成循環，請調整學習順序。');
    const node = lookup.get(id);
    if (!node) fail(400, '找不到先修節點 ' + id + '。');
    visiting.add(id);
    node.prerequisites.forEach(inspect);
    visiting.delete(id);
    complete.add(id);
  }
  nodes.forEach(node => inspect(node.id));
  return { version, ...(classroom ? { chapters } : {}), nodes };
}

export function suggestedOutline(videos) {
  const chapters = [{ id: 'lessons', title: '課程教材' }];
  const nodes = videos.slice(0, MAP_NODE_LIMIT).map((video, i) => ({
    id: 'lesson-' + (i + 1), chapterId: chapters[0].id, title: video.title.slice(0, 100),
    videoId: video.id, start: 0, prerequisites: i ? ['lesson-' + i] : [],
  }));
  return { version: 2, chapters, nodes };
}

export function editableOutline(map, videos) {
  if (!map) return suggestedOutline(videos);
  const available = new Set(videos.map(video => video.id));
  const chapters = map.chapters ?? suggestedOutline([]).chapters;
  return {
    version: 2, chapters,
    nodes: map.nodes.map(node => ({
      ...node, chapterId: node.chapterId ?? chapters[0].id,
      videoId: available.has(node.videoId) ? node.videoId : null,
      start: available.has(node.videoId) ? node.start : 0,
    })),
  };
}

export function classroomChapters(map, videos) {
  if (map?.version !== 2) {
    return [{ id: 'lessons', title: '課程教材',
      lessons: videos.map(video => ({ id: video.id, title: video.title, videoId: video.id, start: 0 })) }];
  }
  const byVideo = new Set(videos.map(video => video.id));
  const assigned = new Set();
  const chapters = map.chapters.map(chapter => ({ ...chapter, lessons: [] }));
  const byChapter = new Map(chapters.map(chapter => [chapter.id, chapter]));
  for (const node of map.nodes) {
    const videoId = byVideo.has(node.videoId) ? node.videoId : null;
    if (videoId !== null) assigned.add(videoId);
    byChapter.get(node.chapterId)?.lessons.push({ id: node.id, title: node.title, videoId, start: node.start });
  }
  const loose = videos.filter(video => !assigned.has(video.id));
  if (loose.length) chapters.push({
    id: '', title: '其他課程影片',
    lessons: loose.map(video => ({ id: video.id, title: video.title, videoId: video.id, start: 0 })),
  });
  return chapters;
}
