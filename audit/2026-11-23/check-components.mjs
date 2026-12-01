// jsdom component checks; no rendering engine, GPU, live HTTP or browser is exercised.
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { writeFile } from 'node:fs/promises';
const out = fileURLToPath(new URL('.', import.meta.url)), frontend = resolve(out, '../../frontend');
const require = createRequire(resolve(frontend, 'package.json'));
const mod = name => import(pathToFileURL(require.resolve(name)).href);
const { createServer } = await mod('vite'), React = await mod('react');
const { createRoot } = await mod('react-dom/client'), { JSDOM } = await mod('jsdom');
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const dom = new JSDOM('<div id="root"></div>', { url:'http://localhost:5173/' });
globalThis.window=dom.window;globalThis.document=dom.window.document;globalThis.localStorage=dom.window.localStorage;
globalThis.fetch=async()=>({ok:true,json:async()=>({providers:[{provider:'roboflow',ready:true},{provider:'yolo',ready:false},{provider:'geoai',ready:true}]})});
const server=await createServer({root:frontend,configFile:false,server:{middlewareMode:true,hmr:false},appType:'custom',plugins:[{
  name:'audit-context',enforce:'pre',load(id){if(id.replaceAll('\\','/').endsWith('/src/app/WorkspaceContext.jsx'))return 'export function useWorkspace(){return globalThis.__auditWs}';}
}]});
let root;const results=[];
const metric={precision:.6,recall:.5,f1:.55,mean_matched_iou:.7,tp:5,fp:3,fn:5};
const report={methods:{osm:metric,ai:metric,hybrid:metric},hybrid_minus_osm_f1_pp:0,hybrid_minus_ai_f1_pp:0,paired_ci95_pp:[-2,2],paired_ci95_hybrid_minus_ai_pp:[-2,2]};
globalThis.__auditWs={evaluation:{provider:'roboflow',runId:'20261123T120000_123456789abc',review:{dataset_role:'test'},report,thresholds:{results:[.25,.4,.6].map(t=>({inference_confidence:t,methods:{ai:{f1:.5}}}))}},notify(){},setScreen(){},meta:{}};
try{
 const {default:Model}=await server.ssrLoadModule('/src/screens/Screen11Model.jsx');
 root=createRoot(document.getElementById('root'));
 await React.act(async()=>root.render(React.createElement(Model)));
 const button=[...document.querySelectorAll('button')].find(b=>b.textContent==='Model ve eşiği dondur');
 await React.act(async()=>button.click());
 const frozen=JSON.parse(localStorage.getItem('geosim.frozenModel'));
 results.push({id:'QA-09',observed:'Unmeasured sample YOLO beats measured Roboflow and can be frozen despite missing weights',reproduced:frozen.provider==='yolo'&&frozen.measured===false,frozen});
 const {default:Accuracy}=await server.ssrLoadModule('/src/screens/Screen12Accuracy.jsx');
 await React.act(async()=>root.render(React.createElement(Accuracy)));
 const before=document.querySelector('tbody').textContent;
 const selects=document.querySelectorAll('select');
 await React.act(async()=>{selects[0].value='T3';selects[0].dispatchEvent(new dom.window.Event('change',{bubbles:true}));});
 results.push({id:'QA-10',observed:'Test window selector changes label but not data',reproduced:selects[0].value==='T3'&&document.querySelector('tbody').textContent===before});
 await React.act(async()=>{selects[2].value='shift';selects[2].dispatchEvent(new dom.window.Event('change',{bubbles:true}));});
 results.push({id:'QA-11',observed:'Shift-corrected arm selector does not change measured values',reproduced:selects[2].value==='shift'&&document.querySelector('tbody').textContent===before});
 console.log(JSON.stringify(results,null,2));await writeFile(resolve(out,'component-checks.json'),JSON.stringify(results,null,2));
}finally{if(root)await React.act(async()=>root.unmount());await server.close();dom.window.close();}
