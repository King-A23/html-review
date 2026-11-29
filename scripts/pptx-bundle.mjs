import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {build} from 'esbuild';

// The pinned renderer has no shape-to-DOM callback. Observe the renderer boundary
// so hit testing follows its actual transforms, even inside nested groups.
export async function buildPptx(root) {
  const library = path.join(root,'node_modules/@aiden0z/pptx-renderer');
  const plugin = {
    name: 'html-review-pptx-node-mapping',
    setup(builder) {
      builder.onLoad({filter:/aiden0z-pptx-renderer\.es\.js$/}, async ({path:source}) => {
        let contents = await readFile(source,'utf8');
        function replace(before,after) {
          if(contents.indexOf(before)<0 || contents.indexOf(before)!==contents.lastIndexOf(before)) {
            throw new Error('PPTX renderer mapping changed. Review the pinned renderer before updating it.');
          }
          contents=contents.replace(before,after);
        }
        replace('  Ts as parseZip,','  Ts as parseZip, Kt as resolvePptxPart, qs as parsePptxChild,');
        replace('      case "graphicFrame":\n        return mp(e) ? rp(e) : pp(e) ? dp(e, t.rels, t.partPath ?? "") : hp(e) ? xp(e, t) : kp(e);',
          '      case "graphicFrame":\n        return (mp(e) ? rp(e) : pp(e) ? dp(e,t.rels,t.partPath ?? "") : hp(e) ? xp(e,t) : kp(e)) ?? {...fi(e),source:e,nodeType:"unknown"};');
        replace('a.setOption(t), n == null || n.add(a);','a.setOption({...t,animation:false,tooltip:{...t.tooltip,renderMode:"richText",triggerOn:"none"}}), n == null || n.add(a);');
        replace('function Ya(e, t) {','function Ya(e,t) { const view=hrRenderNode(e,t); if(view) t.onReviewNode?.(view,e,t); return view; }\nfunction hrRenderNode(e, t) {');
        replace('d.asyncTasks = r, d.externalMedia','d.onReviewNode = n?.onReviewNode; d.asyncTasks = r, d.externalMedia');
        replace(', s.appendChild(Av(y));','; const placeholder=Av(y); d.onReviewNode?.(placeholder,y,d); s.appendChild(placeholder);');
        return {contents,loader:'js',resolveDir:path.dirname(source)};
      });
    }
  };
  const output = await build({
    entryPoints:[path.join(root,'src/pptx-render.js')],
    platform:'browser',bundle:true,format:'iife',write:false,minify:true,legalComments:'inline',plugins:[plugin]
  });
  const licensePaths=[
    'LICENSE','THIRD_PARTY_NOTICES.md','licenses/mtx-decompressor-MPL-2.0.txt','licenses/ECMA-text-copyright-notice.txt'
  ];
  const notices=await Promise.all(licensePaths.map(name=>readFile(path.join(library,name),'utf8')));
  const dependencies=await Promise.all(['echarts/LICENSE','echarts/NOTICE','zrender/LICENSE']
    .map(name=>readFile(path.join(root,'node_modules',name),'utf8')));
  return {code:output.outputFiles[0].text,notices:['@aiden0z/pptx-renderer 1.4.0',...notices,...dependencies].join('\n\n')};
}
