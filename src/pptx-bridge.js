(function () {
  'use strict';

  const objectSelector = '[data-hr-pptx-object]';
  const maxText = 20000;
  const contextLength = 72;
  const clean = value => String(value ?? '').replace(/\s+/gu, ' ').trim();
  const bounded = (value, limit) => String(value ?? '').slice(0, limit);
  const normalize = value => String(value ?? '').replace(/\r\n?/g, '\n');
  const labels = {
    text: '文本框', shape: '形状', image: '图片', picture: '图片', group: '组合', connector: '连接线',
    table: '表格', cell: '单元格', chart: '图表', series: '数据系列', point: '数据点',
    smartArt: 'SmartArt', node: '节点', media: '媒体', ole: '嵌入对象', equation: '公式'
  };
  let active;

  function element(tag, className, value) {
    const node = document.createElement(tag);
    node.className = className;
    if (value !== undefined) node.textContent = value;
    return node;
  }

  function button(text, action) {
    const node = element('button', 'quiet', text);
    node.type = 'button';
    node.addEventListener('click', action);
    return node;
  }

  function fingerprint(value) {
    let hash = 0x811c9dc5;
    for (let index = 0; index < value.length; index++) hash = Math.imul(hash ^ value.charCodeAt(index), 0x01000193);
    return (hash >>> 0).toString(16).padStart(8, '0');
  }

  function unique(list, equals) {
    const matches = list.filter(equals);
    return matches.length === 1 ? matches[0] : null;
  }

  function displayName(object) {
    return clean(object.sub?.label || object.name || labels[object.type] || '对象');
  }

  function displayText(object) {
    if (object.sub?.value !== undefined) return [displayName(object), object.sub.value].join(' · ');
    return normalize(object.text) || displayName(object);
  }

  function slideMeta(slide, index) {
    return {
      id: String(slide.id), part: slide.part, index: index + 1, title: bounded(slide.title, 100),
      fingerprint: slide.fingerprint || fingerprint(slide.objects.map(object => [object.type, object.creationId, object.name, object.text]).toString())
    };
  }

  function objectMeta(object) {
    const qualifiedId = String(object.objectId ?? object.id);
    return {
      ...(qualifiedId.length <= 256 ? {qualifiedId} : {}),
      id: String(object.objectId ?? object.shapeId ?? object.id), type: bounded(object.sourceType || object.type, 80),
      name: bounded(object.sourceName || object.name, 240),
      fingerprint: object.fingerprint || fingerprint(displayText(object)),
      ...(object.creationId ? {creationId: bounded(object.creationId, 200)} : {}),
      ...(object.path?.length && object.path.length <= 32 ? {path: object.path.map(id => bounded(id, 256))} : {}),
      ...(object.thumbnail ? {preview: object.thumbnail} : {})
    };
  }

  function targetAt(session, index, kind, object, extra = {}) {
    const slide = session.slides[index], slideData = slideMeta(slide, index);
    const pptx = {adapterVersion: '1', sourceSha256: session.sourceHash, slide: slideData};
    const target = {kind, selector: '', pptx};
    if (object) {
      pptx.object = objectMeta(object);
      if (object.sub) pptx.sub = object.sub;
      target.text = displayText(object).slice(0, maxText);
    }
    if (kind === 'page') Object.assign(target, {scope: 'single-page', pageIndex: slideData.index, pageCount: session.slides.length, pageTitle: slideData.title, text: slideData.title});
    if (extra.rect) {
      pptx.rect = extra.rect;
      target.text = '第 ' + slideData.index + ' 页 · 框选区域';
    }
    if (extra.range) {
      const {start, end} = extra.range;
      const text = extra.text ?? normalize(object.text);
      pptx.range = {start, end};
      target.quote = {exact: text.slice(start, end), prefix: text.slice(Math.max(0, start - contextLength), start), suffix: text.slice(end, end + contextLength)};
      target.text = target.quote.exact;
    }
    return target;
  }

  function addressesEqual(a, b) {
    if (!a || !b) return a === b;
    if (a.type !== b.type) return false;
    if (a.type === 'smartart-node' && a.id && b.id) return a.id === b.id;
    if (a.id && b.id) return a.id === b.id && (!a.label || !b.label || a.label === b.label);
    if (a.label && b.label && a.type !== 'cell') return a.label === b.label;
    return ['row', 'column', 'series', 'point'].every(field => a[field] === b[field]);
  }

  function findSlide(session, old) {
    const slides = session.slides, sameSource = old.sourceSha256 === session.sourceHash;
    const saved = old.slide;
    if (!saved) return {status: 'missing', reason: '批注缺少幻灯片位置。'};
    const byId = unique(slides, slide => String(slide.id) === saved.id);
    const fingerprintAt = slide => slideMeta(slide, slides.indexOf(slide)).fingerprint;
    const consistentId = byId && byId.part === saved.part;
    const titleMatches = byId && saved.title && clean(saved.title) === clean(byId.title);
    const objectMatches = byId && old.object && findObjects(byId, old, false).length === 1;
    if (byId && (sameSource || (consistentId && (titleMatches || objectMatches || !saved.title)) ||
      (saved.fingerprint && fingerprintAt(byId) === saved.fingerprint))) {
      return {slide: byId, index: slides.indexOf(byId)};
    }
    const matched = saved.fingerprint && unique(slides, slide => fingerprintAt(slide) === saved.fingerprint);
    if (matched) return {slide: matched, index: slides.indexOf(matched)};
    const possible = slides.filter(slide => saved.title && clean(slide.title) === clean(saved.title));
    return {
      status: possible.length > 1 ? 'ambiguous' : 'missing',
      reason: possible.length > 1 ? '多张幻灯片具有相同标题。' : '无法核实改稿中的幻灯片身份。'
    };
  }

  function findObjects(slide, old, sameSource) {
    const objects = slide.objects.filter(object => {
      const meta = objectMeta(object);
      return meta.type === old.object.type && Boolean(object.sub) === Boolean(old.sub) &&
        (!object.sub || addressesEqual(object.sub, old.sub));
    });
    const created = old.object.creationId && objects.filter(object => object.creationId === old.object.creationId);
    if (created?.length) return created;
    const qualified = old.object.qualifiedId && objects.filter(object => objectMeta(object).qualifiedId === old.object.qualifiedId);
    if (qualified?.length && (sameSource || old.sub?.type === 'smartart-node' || qualified.some(object => {
      const meta = objectMeta(object);
      return meta.name === old.object.name || meta.fingerprint === old.object.fingerprint;
    }))) return qualified;
    const byId = objects.filter(object => {
      const meta = objectMeta(object);
      return meta.id === old.object.id && (sameSource || meta.name === old.object.name || meta.fingerprint === old.object.fingerprint);
    });
    if (byId.length) return byId;
    // Chart series can be reordered. Keep the raw shape identity and the
    // fully qualified series/data label while allowing the value to change.
    const bySeriesLabel = old.sub?.type?.startsWith('chart-') ? objects.filter(object => {
      const meta = objectMeta(object);
      return meta.id === old.object.id && meta.name === old.object.name;
    }) : [];
    if (bySeriesLabel.length) return bySeriesLabel;
    return objects.filter(object => objectMeta(object).fingerprint === old.object.fingerprint &&
      (!old.object.name || objectMeta(object).name === old.object.name));
  }

  function positions(text, needle) {
    if (!needle) return [];
    const hits = [];
    for (let offset = text.indexOf(needle); offset >= 0 && hits.length <= 64; offset = text.indexOf(needle, offset + 1)) hits.push(offset);
    return hits;
  }

  function addedRange(text, quote, reported) {
    const anchors = positions(text, quote.prefix + quote.exact);
    if (anchors.length !== 1 || (!quote.suffix.trim() && quote.suffix.length >= contextLength)) return null;
    const start = anchors[0] + quote.prefix.length + quote.exact.length;
    const right = quote.suffix.trimStart();
    const end = right ? text.indexOf(right, start) : text.length;
    if (end < start || end - start > maxText) return null;
    const gap = text.slice(start, end), addition = gap.trim();
    if (!addition || (reported && clean(addition) !== clean(reported))) return null;
    if (!reported && right && text.indexOf(right, end + 1) >= 0) return null;
    const from = start + gap.length - gap.trimStart().length;
    return {start: from, end: from + addition.length};
  }

  function enclosingRange(text, quote, reported) {
    const atStart = !quote.prefix.trim() && quote.prefix.length < contextLength;
    const atEnd = !quote.suffix.trim() && quote.suffix.length < contextLength;
    const left = atStart ? [0] : positions(text, quote.prefix);
    const right = atEnd ? [text.length - quote.suffix.length] : positions(text, quote.suffix);
    if ((atStart && !text.startsWith(quote.prefix)) || (atEnd && !text.endsWith(quote.suffix))) return null;
    const matches = [];
    for (const anchorStart of left) {
      const start = anchorStart + quote.prefix.length;
      for (const end of right) {
        if (end < start || end - start > maxText) continue;
        if (reported && clean(text.slice(start, end)) !== clean(reported)) continue;
        matches.push({start, end});
      }
    }
    return matches.length === 1 ? matches[0] : null;
  }

  function deletionComparison(session, index, object, text, range) {
    const left = text.slice(0, range.start), right = text.slice(range.end);
    const before = left.trimEnd().slice(-64), after = right.trimStart().slice(0, 64);
    // A neighboring range is only a preview and never replaces the deleted anchor.
    const neighbor = after ? {start: range.end + right.length - right.trimStart().length, count: after.length} :
      before ? {start: left.trimEnd().length - before.length, count: before.length} : null;
    return {
      kind: 'deleted', before, after,
      ...(neighbor ? {candidate: candidateFor(targetAt(session, index, 'text', object, {range: {start: neighbor.start, end: neighbor.start + neighbor.count}}))} : {})
    };
  }

  function candidateFor(target) {
    return {
      target,
      text: bounded(target.quote?.exact || target.text, 1600),
      label: [target.pptx.slide && '第 ' + target.pptx.slide.index + ' 页', target.pptx.object?.name, target.pptx.sub?.label].filter(Boolean).join(' · ')
    };
  }

  function matchText(session, index, object, target, message) {
    const quote = {prefix: '', suffix: '', ...target.quote};
    const text = normalize(object.text);
    const exact = positions(text, quote.exact);
    const reportedReplacement = message.replacementText?.trim();
    const reportedAddition = message.addedText?.trim();
    const old = target.pptx;
    const sameSource = old.sourceSha256 === session.sourceHash;
    const sameObject = objectMeta(object).fingerprint === old.object.fingerprint;
    const create = (kind, range) => ({kind, candidate: candidateFor(targetAt(session, index, 'text', object, {range}))});
    if (message.compare && !sameSource && !sameObject && !reportedReplacement) {
      const range = addedRange(text, quote, reportedAddition);
      if (range) return create('added', range);
    }
    const slot = enclosingRange(text, quote, reportedReplacement);
    if (slot && text.slice(slot.start, slot.end) === quote.exact) return create('unchanged', slot);
    const originalRange = old.range;
    if (sameObject && originalRange && text.slice(originalRange.start, originalRange.end) === quote.exact) return create('unchanged', originalRange);
    if (message.compare && !sameSource && slot) {
      if (!text.slice(slot.start, slot.end).trim()) {
        if (exact.length === 0 && !reportedAddition) return deletionComparison(session, index, object, text, slot);
      } else if (!reportedAddition && (exact.length === 0 || reportedReplacement)) return create('replacement', slot);
    }
    // Removing an entire PowerPoint paragraph also removes one line break.
    // Require both surviving sides to meet at a unique position in this object.
    if (message.compare && !sameSource && !exact.length && !reportedAddition && !reportedReplacement) {
      const contexts = [];
      if (quote.prefix.endsWith('\n')) contexts.push({...quote, prefix: quote.prefix.slice(0, -1)});
      if (quote.suffix.startsWith('\n')) contexts.push({...quote, suffix: quote.suffix.slice(1)});
      for (const context of contexts) {
        const removed = enclosingRange(text, context);
        if (removed && removed.start === removed.end) return deletionComparison(session, index, object, text, removed);
      }
    }
    if (exact.length === 1 && (text.startsWith(quote.prefix, Math.max(0, exact[0] - quote.prefix.length)) ||
      text.startsWith(quote.suffix, exact[0] + quote.exact.length))) return create('unchanged', {start: exact[0], end: exact[0] + quote.exact.length});
    return null;
  }

  function resolve(session, target, message = {}) {
    const missing = {status: 'missing', reason: '当前演示中找不到对应位置。', candidates: []};
    const old = target.pptx;
    if (!old) return missing;
    if (target.scope === 'whole-document') return {status: 'exact', reason: '整份演示文稿。', candidates: []};
    const {slide, index, status, reason} = findSlide(session, old);
    if (!slide) return {...missing, status, reason};
    const sameSource = old.sourceSha256 === session.sourceHash;
    const success = (candidate, comparison) => ({
      status: sameSource || comparison?.kind === 'unchanged' ? 'exact' : 'fallback',
      reason: '已在第 ' + (index + 1) + ' 页找到对应位置。',
      candidates: [candidate], candidate, ...(comparison ? {comparison} : {})
    });
    if (target.kind === 'page') return success(candidateFor(targetAt(session, index, 'page')));
    if (target.kind === 'region') {
      const visual = slideMeta(slide, index).fingerprint;
      if (sameSource || (visual.startsWith('visual1:') && visual === old.slide.fingerprint)) {
        return success(candidateFor(targetAt(session, index, 'region', null, {rect: old.rect})));
      }
      return {...missing, reason: '幻灯片画面可能已变化，请重新核对选区。'};
    }
    if (!old.object) return missing;
    const objects = findObjects(slide, old, sameSource);
    if (target.kind === 'text') {
      const matches = objects.map(object => matchText(session, index, object, target, message)).filter(Boolean);
      if (matches.length === 1) {
        const compared = matches[0];
        if (compared.kind === 'deleted') return {...missing, comparison: compared};
        return success(compared.candidate, compared);
      }
      if (objects.length <= 1 && matches.length === 0) return missing;
      return {...missing, status: 'ambiguous', reason: '有多处文字可能对应此批注。', candidates: matches.map(item => item.candidate).slice(0, 6)};
    }
    const candidates = objects.slice(0, 6).map(object => candidateFor(targetAt(session, index, 'element', object)));
    if (objects.length === 1) return success(candidates[0], message.compare ? {kind: 'object', candidate: candidates[0]} : undefined);
    if (objects.length > 1) return {...missing, status: 'ambiguous', reason: '有多个可能对应此批注的对象。', candidates};
    return missing;
  }

  function closestObject(node) {
    return (node?.nodeType === 1 ? node : node?.parentElement)?.closest(objectSelector);
  }

  function objectElements(root, id) {
    return Array.from(root.querySelectorAll(objectSelector)).filter(node => node.getAttribute('data-hr-pptx-object') === String(id));
  }

  // Use the renderer's selectable text nodes. Insert paragraph separators only
  // where the renderer lays out distinct paragraph elements.
  function textMap(root) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        if (!node.length || node.parentElement.closest('style,script,title,desc,[aria-hidden="true"]') || closestObject(node) !== root) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    let text = '', previousBlock, node;
    const records = [];
    while ((node = walker.nextNode())) {
      const block = node.parentElement.closest('p,[data-hr-pptx-paragraph],div');
      if (text && block && previousBlock && previousBlock !== block) text += '\n';
      records.push({node, start: text.length, end: text.length + node.length});
      text += node.data;
      previousBlock = block;
    }
    return {text, records};
  }

  function domRange(map, start, end) {
    const first = map.records.find(record => record.start <= start && record.end > start);
    const last = map.records.find(record => record.start < end && record.end >= end);
    if (!first || !last) return null;
    const range = document.createRange();
    range.setStart(first.node, start - first.start);
    range.setEnd(last.node, end - last.start);
    return range;
  }

  function selectText(session) {
    const selection = window.getSelection();
    if (!selection?.rangeCount || selection.isCollapsed) return;
    const range = selection.getRangeAt(0);
    const node = closestObject(range.startContainer);
    if (!session.canvas.contains(node) || closestObject(range.endContainer) !== node) return;
    const object = session.objects.get(node.getAttribute('data-hr-pptx-object'));
    if (!object) return;
    const map = textMap(node);
    function endpoint(container, offset, start) {
      const direct = map.records.find(record => record.node === container);
      if (direct) return direct.start + offset;
      const point = document.createRange();
      point.setStart(container, offset);
      point.collapse(true);
      if (start) return map.records.find(record => point.comparePoint(record.node, 0) >= 0)?.start;
      return map.records.findLast(record => point.comparePoint(record.node, record.node.length) <= 0)?.end;
    }
    const offset = endpoint(range.startContainer, range.startOffset, true);
    const endOffset = endpoint(range.endContainer, range.endOffset, false);
    if (offset === undefined || endOffset === undefined) return;
    const selected = map.text.slice(offset, endOffset);
    if (!selected.trim() || selected.length > maxText) return;
    const model = normalize(object.text);
    let start = offset;
    if (model.slice(start, start + selected.length) !== selected) {
      const hits = positions(model, selected);
      if (hits.length !== 1) return;
      [start] = hits;
    }
    const snapped = targetAt(session, session.index, 'text', object, {range: {start, end: start + selected.length}});
    select(session, snapped, range);
  }

  async function ensureSlide(session, index) {
    if (session.hydrated.has(index) || active !== session) return;
    if (!session.hydrating.has(index)) {
      const pane = element('div', 'pptx-offscreen');
      pane.setAttribute('aria-hidden', 'true');
      session.root.append(pane);
      const task = (async () => {
        let rendered;
        try {
          rendered = await session.renderer.render(index, pane);
          if (active === session) session.hydrated.add(index);
        } catch (_) {
          // A failed preview leaves any parsed source metadata available.
        } finally {
          rendered?.dispose?.();
          pane.remove();
          session.hydrating.delete(index);
        }
      })();
      session.hydrating.set(index, task);
    }
    await session.hydrating.get(index);
  }

  async function resolveWithPreview(session, target, message) {
    if (target?.pptx?.object && target.pptx.slide) {
      const {slide, index} = findSlide(session, target.pptx);
      if (slide && (target.pptx.sub || !findObjects(slide, target.pptx, false).length || target.pptx.object.preview)) {
        await ensureSlide(session, index);
      }
    }
    return resolve(session, target, message);
  }

  async function fillThumbnail(session, index, item) {
    if (active !== session || session.thumbnailRenders.has(index)) return;
    const pane = item.querySelector('.pptx-thumbnail-preview');
    if (!pane) return;
    const pending = {};
    session.thumbnailRenders.set(index, pending);
    const slide = session.slides[index];
    const scale = pane.clientWidth / slide.width;
    if (!scale) {
      session.thumbnailRenders.delete(index);
      return;
    }
    const content = element('div', 'pptx-thumbnail-slide');
    Object.assign(content.style, {width: slide.width + 'px', height: slide.height + 'px', transform: 'scale(' + scale + ')'});
    pane.replaceChildren(content);
    try {
      const rendered = await session.renderer.render(index, content);
      if (active !== session || session.thumbnailRenders.get(index) !== pending) {
        rendered.dispose?.();
        return;
      }
      session.hydrated.add(index);
      session.thumbnailRenders.set(index, rendered);
    } catch (_) {
      if (session.thumbnailRenders.get(index) === pending) session.thumbnailRenders.delete(index);
      content.remove();
    }
  }

  function normalizedPoint(session, event) {
    const {left, top, width, height} = session.canvas.getBoundingClientRect();
    const clamp = value => Math.max(0, Math.min(1, value));
    return [clamp((event.clientX - left) / width), clamp((event.clientY - top) / height)];
  }

  function region(a, b) {
    const [x, y] = a, [endX, endY] = b;
    return [Math.min(x, endX), Math.min(y, endY), Math.abs(endX - x), Math.abs(endY - y)];
  }

  function draw(session, node, rect) {
    session.overlay.replaceChildren();
    const size = session.canvas.getBoundingClientRect();
    const rectangles = rect ? [{left: size.left + rect[0] * size.width, top: size.top + rect[1] * size.height, width: rect[2] * size.width, height: rect[3] * size.height}] :
      node instanceof Range ? Array.from(node.getClientRects()).slice(0, 250) : node ? [node.getBoundingClientRect()] : [];
    for (const box of rectangles) {
      const marker = element('i', 'pptx-highlight');
      Object.assign(marker.style, {left: (box.left - size.left) + 'px', top: (box.top - size.top) + 'px', width: box.width + 'px', height: box.height + 'px'});
      session.overlay.append(marker);
    }
  }

  function select(session, target, node) {
    session.selected = target;
    session.focused = {node, rect: target.kind === 'region' ? target.pptx.rect : undefined};
    draw(session, session.focused.node, session.focused.rect);
    session.emit({event: 'target', target, selectionSerial: ++session.selectionSerial});
  }

  function chooseObject(session, node) {
    const object = session.objects.get(node?.getAttribute('data-hr-pptx-object'));
    if (!object) return;
    select(session, targetAt(session, session.index, 'element', object), node);
  }

  function applyZoom(session) {
    const slide = session.slides[session.index];
    const width = Math.max(100, session.viewport.clientWidth - 32), height = Math.max(100, session.viewport.clientHeight - 32);
    const zoom = session.zoom === 'fit' ? Math.min(width / slide.width, height / slide.height) : Number(session.zoom);
    Object.assign(session.canvas.style, {width: slide.width * zoom + 'px', height: slide.height * zoom + 'px'});
    Object.assign(session.surface.style, {width: slide.width + 'px', height: slide.height + 'px', transform: 'scale(' + zoom + ')'});
    if (session.focused) draw(session, session.focused.node, session.focused.rect);
  }

  async function go(session, index) {
    if (!session || active !== session || !Number.isInteger(index) || !session.slides[index]) return false;
    if (session.index === index && session.currentRender) return true;
    const generation = ++session.generation;
    session.index = index;
    session.focused = null;
    session.currentRender?.dispose?.(); session.currentRender = null;
    session.surface.replaceChildren();
    session.overlay.replaceChildren();
    session.objects = new Map(session.slides[index].objects.map(object => [String(object.id), object]));
    session.pageInput.value = String(index + 1);
    session.previous.disabled = index === 0;
    session.next.disabled = index + 1 === session.slides.length;
    session.thumbnails.querySelector('[aria-current]')?.removeAttribute('aria-current');
    session.thumbnails.children[index]?.setAttribute('aria-current', 'page');
    applyZoom(session);
    // A detached per-render node prevents stale output from settling on a later slide.
    const surface = element('div', 'pptx-rendered-slide');
    try {
      session.surface.append(surface);
      const pending = session.renderer.render(index, surface);
      const rendered = await pending;
      if (active !== session || generation !== session.generation) {
        rendered?.dispose?.();
        return false;
      }
      for (const path of surface.querySelectorAll('[data-hr-pptx-type="connector"] > svg > :is(path,line,polyline)')) {
        const hit = path.cloneNode(false);
        for (const attribute of ['id', 'marker-start', 'marker-mid', 'marker-end']) hit.removeAttribute(attribute);
        hit.classList.add('pptx-connector-hit');
        hit.setAttribute('aria-hidden', 'true');
        hit.style.fill = 'none';
        hit.style.stroke = 'transparent';
        hit.style.strokeWidth = '8px';
        hit.style.vectorEffect = 'non-scaling-stroke';
        path.after(hit);
      }
      session.currentRender = rendered;
      session.hydrated.add(index);
      session.objects = new Map(session.slides[index].objects.map(object => [String(object.id), object]));
      applyZoom(session);
      return true;
    } catch (error) {
      if (active === session && generation === session.generation) {
        surface.replaceChildren(element('p', 'pptx-render-error', '这张幻灯片无法预览。'));
        session.emit({event: 'warning', message: bounded(error.message, 500)});
      }
      return false;
    }
  }

  async function focusTarget(session, target) {
    const index = target.pptx.slide.index - 1;
    if (!await go(session, index)) return;
    const old = target.pptx;
    let node = session.canvas;
    if (old.object) {
      const object = unique([...session.objects.values()], item => (old.object.qualifiedId ? objectMeta(item).qualifiedId === old.object.qualifiedId : objectMeta(item).id === old.object.id) && addressesEqual(item.sub, old.sub));
      if (!object) return;
      const visible = objectElements(session.surface, object.id).filter(item => item.getClientRects().length);
      node = visible[0];
      if (!node) return;
      if (target.kind === 'text') {
        const map = textMap(node);
        const exact = target.quote?.exact;
        const range = old.range;
        let start = range.start;
        if (map.text.slice(start, range.end) !== exact) {
          const hits = positions(map.text, exact);
          if (hits.length !== 1) {
            session.emit({event: 'warning', message: '当前页已打开，无法精确高亮这段文字。'});
            return;
          }
          [start] = hits;
        }
        const mapped = domRange(map, start, start + exact.length);
        if (!mapped) return;
        node = mapped;
      }
    }
    session.focused = {node, rect: old.rect};
    draw(session, node, old.rect);
    session.overlay.firstElementChild?.scrollIntoView({block: 'center', inline: 'center', behavior: 'instant'});
  }

  function search(session, query) {
    const text = clean(query).toLocaleLowerCase();
    const items = [], targets = [];
    if (!text) return {items, targets};
    for (const [index, slide] of session.slides.entries()) {
      for (const object of slide.objects) {
        const valueTarget = Boolean(object.sub?.type.startsWith('chart-')) || !object.text;
        const original = valueTarget ? displayText(object) : normalize(object.text);
        const lower = original.toLocaleLowerCase();
        if (lower.length !== original.length) continue;
        for (let start = lower.indexOf(text); start >= 0; start = lower.indexOf(text, start + text.length)) {
          const end = start + text.length;
          if (items.length < 50) items.push({index: targets.length, text: ('第 ' + (index + 1) + ' 页 · ' + original.slice(Math.max(0, start - 40), end + 100)).slice(0, 220)});
          targets.push(valueTarget ? targetAt(session, index, 'element', object) : targetAt(session, index, 'text', object, {range: {start, end}}));
          if (targets.length >= 10000) return {items, targets};
          if (valueTarget) break;
        }
      }
    }
    return {items, targets};
  }

  function attachInput(session) {
    const {canvas, root, viewport, controller} = session;
    const options = {signal: controller.signal};
    let origin;
    canvas.addEventListener('pointerdown', event => {
      if (session.mode !== 'region' || event.button !== 0) return;
      event.preventDefault();
      origin = normalizedPoint(session, event);
      canvas.setPointerCapture(event.pointerId);
    }, options);
    canvas.addEventListener('pointermove', event => {
      if (origin) draw(session, null, region(origin, normalizedPoint(session, event)));
    }, options);
    canvas.addEventListener('pointerup', event => {
      if (origin) {
        const rect = region(origin, normalizedPoint(session, event));
        origin = null;
        if (rect[2] > 0.004 && rect[3] > 0.004) select(session, targetAt(session, session.index, 'region', null, {rect}));
        else if (session.focused) draw(session, session.focused.node, session.focused.rect);
        else draw(session);
      } else if (session.mode === 'text') selectText(session);
    }, options);
    canvas.addEventListener('pointercancel', () => {
      origin = null;
      if (session.focused) draw(session, session.focused.node, session.focused.rect);
      else draw(session);
    }, options);
    canvas.addEventListener('click', event => {
      if (session.mode === 'page') select(session, targetAt(session, session.index, 'page'), session.canvas);
      if (session.mode !== 'element') return;
      session.hitObjects = [...new Set(document.elementsFromPoint(event.clientX, event.clientY)
        .map(closestObject).filter(node => canvas.contains(node)))];
      session.hitIndex = 0;
      chooseObject(session, session.hitObjects[0]);
    }, options);
    root.addEventListener('keydown', event => {
      if (event.target !== root && event.target !== viewport) return;
      if (event.key === 'PageDown' || event.key === 'PageUp') {
        event.preventDefault();
        go(session, session.index + (event.key === 'PageDown' ? 1 : -1));
      }
    }, options);
  }

  function dispose() {
    const session = active;
    active = null;
    if (!session) return;
    session.controller.abort();
    session.resize.disconnect();
    session.thumbnailObserver.disconnect();
    session.currentRender?.dispose?.();
    session.renderer.dispose?.();
    session.root.replaceChildren();
  }

  async function mount(prepared, root, emit) {
    dispose();
    const renderer = prepared.pptx, slides = renderer.slides;
    const controller = new AbortController();
    const toolbar = element('div', 'pptx-toolbar');
    const body = element('div', 'pptx-body');
    const viewport = element('div', 'pptx-viewport');
    viewport.tabIndex = 0;
    viewport.setAttribute('aria-label', '幻灯片预览');
    const thumbnails = element('nav', 'pptx-thumbnails');
    thumbnails.hidden = true;
    thumbnails.setAttribute('aria-label', '幻灯片');
    const canvas = element('div', 'pptx-canvas'), surface = element('div', 'pptx-surface'), overlay = element('div', 'pptx-overlay');
    overlay.setAttribute('aria-hidden', 'true');
    canvas.append(surface, overlay); viewport.append(canvas); body.append(thumbnails, viewport);
    const pageInput = element('input', 'pptx-page-number');
    Object.assign(pageInput, {type: 'number', min: 1, max: slides.length, value: 1});
    pageInput.setAttribute('aria-label', '幻灯片页码');
    const zoom = element('select', 'pptx-zoom');
    zoom.setAttribute('aria-label', '幻灯片缩放');
    zoom.append(new Option('适合窗口', 'fit'), new Option('75%', '.75'), new Option('100%', '1'), new Option('125%', '1.25'), new Option('150%', '1.5'), new Option('200%', '2'));
    const session = {renderer, slides, sourceHash: prepared.sourceHash, root, emit, controller, viewport, thumbnails, canvas, surface, overlay, pageInput,
      index: 0, generation: 0, selectionSerial: 0, searchGeneration: 0, mode: 'browse', zoom: 'fit',
      hydrated: new Set(), hydrating: new Map(), thumbnailRenders: new Map()};
    active = session;
    session.previous = button('上一页', () => go(session, session.index - 1));
    session.next = button('下一页', () => go(session, session.index + 1));
    const showThumbnails = button('幻灯片', () => {
      thumbnails.hidden = !thumbnails.hidden;
      showThumbnails.setAttribute('aria-expanded', String(!thumbnails.hidden));
      applyZoom(session);
    });
    showThumbnails.setAttribute('aria-expanded', 'false');
    const changePage = () => {
      const index = Number(pageInput.value) - 1;
      pageInput.value = String(session.index + 1);
      go(session, index);
    };
    pageInput.addEventListener('change', changePage);
    pageInput.addEventListener('keydown', event => {
      if (event.key !== 'Enter') return;
      event.preventDefault();
      event.stopPropagation();
      changePage();
    });
    zoom.addEventListener('change', () => { session.zoom = zoom.value; applyZoom(session); });
    toolbar.append(showThumbnails, session.previous, pageInput, element('span', '', '/ ' + slides.length), session.next, zoom);
    session.thumbnailObserver = new IntersectionObserver(entries => {
      for (const {target: item, isIntersecting} of entries) {
        const index = Number(item.dataset.index);
        if (isIntersecting) fillThumbnail(session, index, item);
        else if (session.thumbnailRenders.has(index)) {
          session.thumbnailRenders.get(index)?.dispose?.();
          session.thumbnailRenders.delete(index);
          item.querySelector('.pptx-thumbnail-preview').replaceChildren();
        }
      }
    }, {root: thumbnails, rootMargin: '120px 0px'});
    slides.forEach((slide, index) => {
      const item = button(String(index + 1) + ' · ' + (slide.title || '幻灯片'), () => go(session, index));
      item.classList.add('pptx-thumbnail');
      item.dataset.index = String(index);
      const thumb = element('span', 'pptx-thumbnail-preview');
      thumb.style.aspectRatio = slide.width + '/' + slide.height;
      thumb.setAttribute('aria-hidden', 'true');
      item.prepend(thumb);
      thumbnails.append(item);
      session.thumbnailObserver.observe(item);
    });
    root.replaceChildren(toolbar, body);
    session.resize = new ResizeObserver(() => applyZoom(session));
    session.resize.observe(viewport);
    attachInput(session);
    emit({event: 'pages', pages: slides.map((slide, index) => ({index: index + 1, title: bounded(slide.title || '幻灯片 ' + (index + 1), 100)}))});
    emit({event: 'document-outline', items: slides.map((slide, index) => ({index, level: 1, text: bounded(slide.title || '幻灯片 ' + (index + 1), 160)}))});
    await go(session, 0);
    if (active === session) emit({event: 'ready'});
  }

  async function command(name, input = {}) {
    const session = active;
    if (!session) return;
    const {emit} = session;
    switch (name) {
      case 'set-mode':
        if (session.mode === input.mode) return;
        session.mode = input.mode;
        session.canvas.dataset.mode = input.mode;
        session.selected = session.focused = null;
        draw(session);
        break;
      case 'clear-selection':
        if (Number.isSafeInteger(input.throughSelectionSerial) && input.throughSelectionSerial < session.selectionSerial) return;
        window.getSelection()?.removeAllRanges();
        session.selectionSerial++;
        // Fall through to clear focus.
      case 'clear-focus':
        session.selected = session.focused = null;
        draw(session);
        break;
      case 'cycle-target':
        if (session.hitObjects?.length > 1) chooseObject(session, session.hitObjects[++session.hitIndex % session.hitObjects.length]);
        break;
      case 'parent-target': {
        const node = session.focused?.node;
        const object = session.objects.get(node?.getAttribute?.('data-hr-pptx-object'));
        const mapped = object?.parentId === undefined ? [] : objectElements(session.surface, object.parentId);
        const parent = mapped[0] || node?.parentElement?.closest(objectSelector);
        if (parent) chooseObject(session, parent);
        else emit({event: 'warning', message: '已到达此对象的最外层。'});
        break;
      }
      case 'select-page': {
        const index = Number(input.index) - 1;
        go(session, index).then(ok => { if (ok && session.mode === 'page') select(session, targetAt(session, index, 'page'), session.canvas); });
        break;
      }
      case 'cancel-search':
        session.searchGeneration++;
        break;
      case 'search-document': {
        const query = bounded(input.query, 200);
        const request = ++session.searchGeneration;
        // Chart labels and values come from the rendered series model. Index
        // unopened charts without changing the slide in the reading pane.
        for (const [index, slide] of session.slides.entries()) {
          if (slide.objects.some(object => object.type === 'chart')) await ensureSlide(session, index);
          if (active !== session || request !== session.searchGeneration) return;
        }
        const {items, targets} = search(session, query);
        session.searchQuery = query; session.searchTargets = targets;
        emit({event: 'document-search', query, items, total: targets.length});
        break;
      }
      case 'navigate-document':
        if (input.kind === 'outline') go(session, input.index);
        else if (input.query === session.searchQuery && session.searchTargets[input.index]) focusTarget(session, session.searchTargets[input.index]);
        break;
      case 'check-targets':
        {
          const items = [];
          for (const item of input.items) {
            const {status, reason} = await resolveWithPreview(session, item.target, input);
            items.push({id: item.id, revision: item.revision, status, reason});
          }
          if (active === session) emit({event: 'targets-checked', requestId: input.requestId, items});
        }
        break;
      case 'review-candidates': {
        const {status, reason, candidates, comparison} = await resolveWithPreview(session, input.target, input);
        if (active === session) emit({event: 'review-candidates', requestId: input.requestId, locationToken: input.locationToken, status, reason, candidates, comparison});
        break;
      }
      case 'locate': {
        const {status, reason, candidate} = await resolveWithPreview(session, input.target);
        if (active !== session) return;
        if (candidate) focusTarget(session, candidate.target);
        emit({event: 'located', requestId: input.requestId, locationToken: input.locationToken, status, reason});
        break;
      }
      case 'preview-candidate':
        focusTarget(session, input.target);
        break;
    }
  }

  window.HRPptx = {
    async preview(data) {
      const pptx = await window.HRPptxRender.prepare(data);
      return {pptx, sourceHash: data.source.sha256, warnings: pptx.warnings || []};
    },
    mount, command, dispose,
    cancel() { window.HRPptxRender?.cancel?.(); }
  };
})();
