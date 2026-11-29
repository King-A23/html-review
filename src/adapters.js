(function () {
  'use strict';
  let activeType = 'html';
  const sourceType = data => data?.source?.type || 'html';
  window.HRAdapters = {
    sourceType,
    capabilities(data) { const type=sourceType(data); return {pages:type!=='docx',search:type!=='html',region:type==='pdf'||type==='pptx'}; },
    preview(data, bridge) {
      const type=sourceType(data);
      return type==='pptx' ? window.HRPptx.preview(data) : type==='pdf' ? window.HRPdf.preview(data) : type==='docx' ? window.HRDocx.preview(data,bridge) : window.HRCore.createPreview(data,bridge);
    },
    async mount(prepared, container, emit) {
      if(activeType==='pdf') window.HRPdf.dispose();
      if(activeType==='pptx') window.HRPptx.dispose();
      activeType=prepared.pptx ? 'pptx' : prepared.pdf ? 'pdf' : 'html';
      if(prepared.pptx)return window.HRPptx.mount(prepared,container,emit);
      return prepared.pdf ? window.HRPdf.mount(prepared,container,emit) : Promise.resolve();
    },
    command(command,extra,iframe,channel) {
      if(activeType==='pptx')return window.HRPptx.command(command,extra);
      if(activeType==='pdf') { if(command==='cancel-operations') return window.HRPdf.cancelOperations(); return window.HRPdf.command(command,extra); }
      if(iframe.contentWindow&&channel) iframe.contentWindow.postMessage({hr:true,channel,command,...extra},'*');
    },
    cancel() { window.HRPptx?.cancel(); window.HRDocx?.cancel(); window.HRPdf?.cancel(); },
    dispose() { if(activeType==='pptx') window.HRPptx.dispose(); if(activeType==='pdf') window.HRPdf?.dispose(); activeType='html'; }
  };
})();
