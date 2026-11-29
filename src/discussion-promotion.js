/* Turn one answer (or the selected part of it) into a separate change request. */
window.HRDiscussionPromotion = function ({send, validate, commit, reselect, canReselect, describeTarget, wholeTarget, pageTarget}) {
  const byId = id => document.getElementById(id);
  const dialog = byId('promotion-dialog'), comment = byId('promotion-comment');
  const status = byId('promotion-status'), choices = byId('promotion-candidates');
  const save = byId('promotion-save'), selectAgain = byId('promotion-reselect');
  let state, timer;

  function sync() {
    save.disabled = !state?.target || !comment.value.trim();
    selectAgain.disabled = !comment.value.trim() || !canReselect();
    selectAgain.title = canReselect() ? '' : '请先保存或清空正在编辑的草稿。';
  }
  function uncertain(message) {
    state.target = null;
    status.textContent = message;
    selectAgain.hidden = false;
    sync();
  }
  function open(annotation, reply, excerpt, channel, requestId) {
    clearTimeout(timer);
    state = {channel, requestId, annotation, reply, target:null};
    choices.replaceChildren();
    comment.value = excerpt || reply.text;
    byId('promotion-original').textContent = describeTarget(annotation.target).slice(0,600);
    status.textContent = '正在核对原位置…';
    selectAgain.hidden = true;
    sync();
    window.HRUI.openDialog(dialog);
    if (wholeTarget(annotation.target)) {
      const current = pageTarget();
      const original = annotation.target;
      const format = ['docx','pdf','pptx'].find(key => current[key]);
      state.target = format && original[format]?.sourceSha256 !== current[format].sourceSha256 ? current : original;
      status.textContent = '';
      sync();
    } else {
      timer = setTimeout(() => {
        if (state?.requestId === requestId) uncertain('暂时无法核实原位置，请重新选择。');
      }, 30000);
      send('review-candidates', {target:annotation.target, requestId, locationToken:requestId, compare:false});
    }
  }
  function receive(message, channel) {
    if (!state || channel !== state.channel || message.requestId !== state.requestId ||
        message.locationToken !== state.requestId) return false;
    clearTimeout(timer);
    if (!dialog.open || dialog.dataset.motion === 'closing') return true;
    const original = state.annotation.target, candidates = [];
    for (const candidate of (Array.isArray(message.candidates) ? message.candidates.slice(0,6) : [])) {
      if (validate(candidate?.target, original.kind)) candidates.push(candidate);
    }
    const first = candidates[0]?.target;
    const unchanged = first && ['domPath','position','pageIndex'].every(key =>
      JSON.stringify(first[key]) === JSON.stringify(original[key]));
    const format = ['docx','pdf','pptx'].find(key => original[key]);
    const sameVersion = !format || original[format].sourceSha256 === first?.[format]?.sourceSha256;
    if (message.status === 'exact' && unchanged && sameVersion) {
      state.target = original;
      status.textContent = '';
      sync();
      return true;
    }
    uncertain(candidates.length ? '原位置需要核对。请选择这条修改要求对应的位置。' : '当前文档中找不到原位置，请重新选择。');
    choices.replaceChildren();
    candidates.forEach((candidate,index) => {
      const label = document.createElement('label'), radio = document.createElement('input');
      radio.type = 'radio'; radio.name = 'promotion-location'; radio.value = String(index);
      const description = document.createElement('span');
      description.textContent = [candidate.label, candidate.prefix, candidate.text, candidate.suffix]
        .filter(Boolean).map(value=>String(value).slice(0,300)).join(' · ');
      radio.addEventListener('change', () => { state.target = candidate.target; sync(); });
      label.append(radio,description); choices.append(label);
    });
    return true;
  }
  function end() {
    clearTimeout(timer);
    state = null;
    window.HRUI.closeDialog(dialog);
  }
  comment.addEventListener('input', sync);
  save.addEventListener('click', () => {
    if (state?.target && commit(state, comment.value.trim())) end();
  });
  selectAgain.addEventListener('click', () => {
    if (state && canReselect() && reselect(state, comment.value.trim())) end();
  });
  dialog.addEventListener('close', () => {
    if (!dialog.open) {state=null; clearTimeout(timer);}
  });
  function button(annotation, reply, paragraph, launch) {
    const node = document.createElement('button');
    node.type='button'; node.className='text-button'; node.dataset.action='promote-reply';
    node.textContent='按此方案修改';
    function selection() {
      const selected=window.getSelection();
      if (selected?.rangeCount !== 1 || selected.isCollapsed) return '';
      const range=selected.getRangeAt(0);
      return paragraph.contains(range.commonAncestorContainer) ? range.toString().trim() : '';
    }
    let excerpt='';
    node.addEventListener('pointerdown', () => {excerpt=selection();});
    node.addEventListener('pointercancel', () => {excerpt='';});
    node.addEventListener('click', () => {
      launch(annotation,reply,selection() || excerpt); excerpt='';
    });
    return node;
  }
  return {open,receive,button,end};
};
