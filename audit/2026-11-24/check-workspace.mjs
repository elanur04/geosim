// Audit only: React hook checks with mocked HTTP and Workers, not a real browser test.
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { writeFile } from 'node:fs/promises';
const out = fileURLToPath(new URL('.', import.meta.url));
const frontend = resolve(out, '../../frontend');
const require = createRequire(resolve(frontend, 'package.json'));
const mod = name => import(pathToFileURL(require.resolve(name)).href);
const { createServer } = await mod('vite');
const React = await mod('react');
const { createRoot } = await mod('react-dom/client');
const { JSDOM } = await mod('jsdom');
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost:5173/' });
globalThis.window = dom.window; globalThis.document = dom.window.document;
globalThis.localStorage = dom.window.localStorage;
const workers = [];
globalThis.Worker = class {
  constructor(url) { this.url = String(url); workers.push(this); }
  postMessage(message) { this.message = message; }
  terminate() { this.terminated = true; }
};
const collection = (lat, ai) => ({ type: 'FeatureCollection', meta: {
  bounds: { west: 28.94, east: 28.96, south: lat - .01, north: lat + .01 },
  analysis_run_id: 'run_' + lat, osm_layer_source: 'original_osm', failed_tiles: 0,
}, features: [
  { type: 'Feature', id: 'b_' + lat, properties: { type: 'building', source: 'osm', name: ai ? 'AI response' : 'fast response' }, geometry: { type: 'Polygon', coordinates: [[[28.948, lat], [28.949, lat], [28.949, lat+.001], [28.948, lat]]] } },
  ...[0, 1].map(i => ({ type: 'Feature', id: 'r_' + lat + '_' + i, properties: { type: 'road', highway: 'residential' }, geometry: { type: 'LineString', coordinates: [[28.947+i*.001,lat-.002], [28.947+i*.001,lat], [28.947+i*.001,lat+.002]] } })),
] });
let holdAI = false, resolveAI;
const requests = [];
globalThis.fetch = async (url, options = {}) => {
  const body = options.body ? JSON.parse(options.body) : null;
  requests.push({ url: String(url), body });
  let data = {};
  if (String(url).endsWith('/model-status')) data = { providers: [] };
  else if (String(url).endsWith('/api/regions')) data = { regions: [] };
  else if (String(url).endsWith('/analyze')) {
    data = collection(body.latitude, body.include_ai);
    if (body.include_ai && holdAI) return new Promise((res,reject) => {
      resolveAI = () => res({ ok: true, json: async () => data });
      options.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), {once:true});
    });
  }
  return { ok: true, json: async () => data };
};
const server = await createServer({ root: frontend, configFile: false, server: { middlewareMode: true, hmr: false }, appType: 'custom' });
const results = [];
let root;
try {
  const { default: useWorkspace } = await server.ssrLoadModule('/src/app/useGeoWorkspace.js');
  let ws;
  function Harness() { ws = useWorkspace(); return null; }
  root = createRoot(document.getElementById('root'));
  await React.act(async () => { root.render(React.createElement(Harness)); });
  await React.act(async () => { ws.selectView(); });
  await React.act(async () => { ws.transferArea(); });
  const oldTransfer = ws.transfer;
  if (!oldTransfer) throw new Error('Invalid test setup: transfer missing');
  await React.act(async () => ws.editor.onMapClick({ object: { id: ws.buildings[0].id } }));
  await React.act(async () => ws.editor.patchSelected({ floors: 8, floors_source: 'manual' }));
  results.push({ id: 'QA-03', observed: 'Building floor edit must mark the transferred snapshot stale', reproduced: !!(ws.editor.dirty && ws.transfer && ws.transferStale !== true), dirty: ws.editor.dirty, transferStale: ws.transferStale, verification: 'Current workspace stale flag consumed by Screen05Transfer; obsolete ring-only check removed.' });
  await React.act(async () => ws.editor.undo());
  await React.act(async () => ws.setEvaluation({ runId: 'old-run', report: {} }));
  await React.act(async () => ws.startBatch({ seeds: [202601] }));
  const batchWorker = workers.findLast(w => w.url.includes('batch.worker'));
  await React.act(async () => batchWorker.onmessage({ data: { type: 'done', runs: [{ scenario: 'S0', density: 'low', seed: 202601, meanTravelTimeS: 42 }], cells: {}, total: 1, scenarios: {} } }));
  await React.act(async () => ws.analyze({ lat: 40.9855, lon: 29.0275, name: 'NEW REGION' }));
  results.push({ id: 'QA-01', observed: 'Old simulation transfer survives a new region analysis', reproduced: !!oldTransfer && ws.transfer === oldTransfer && ws.regionName === 'NEW REGION', activeRegion: ws.regionName, simulationRegion: ws.transfer?.regionName });
  results.push({ id: 'QA-02', observed: 'Old experiment and evaluation survive new region analysis', reproduced: ws.batch.runs.length === 1 && ws.evaluation?.runId === 'old-run', runs: ws.batch.runs.length, evaluationRun: ws.evaluation?.runId });
  localStorage.setItem('geosim.frozenModel', JSON.stringify({ provider: 'geoai', threshold: .6, measured: true }));
  await React.act(async () => ws.analyze({ lat: 41.1, lon: 28.95, name: 'FROZEN MODEL CHECK' }));
  const lastAI = requests.findLast(r => r.body?.include_ai);
  results.push({ id: 'QA-04', observed: 'Frozen model does not control analysis request', reproduced: lastAI.body.model_provider === 'roboflow' && lastAI.body.confidence === .4, sentProvider: lastAI.body.model_provider, sentConfidence: lastAI.body.confidence });
  holdAI = true;
  let pending;
  await React.act(async () => { pending = ws.analyze({ lat: 41.2, lon: 28.95, name: 'RACE CHECK' }); });
  const editId = ws.buildings[0].id;
  await React.act(async () => ws.editor.onMapClick({ object: { id: editId } }));
  await React.act(async () => ws.editor.patchSelected({ name: 'MUST_SURVIVE_AI' }));
  const before = ws.buildings[0].properties.name;
  await React.act(async () => { resolveAI(); await pending; });
  results.push({ id: 'QA-05', observed: 'Editing cancels pending AI request and preserves the edit', reproduced: false, status:'rejected-defect-hypothesis', protectionPassed: before === 'MUST_SURVIVE_AI' && ws.buildings[0].properties.name === before, before, after: ws.buildings[0].properties.name, dirty: ws.editor.dirty });
  const { clipLine, polygonIssues } = await server.ssrLoadModule('/src/app/geometry.js');
  const pieces = clipLine([[-1,.5],[2,.5]], [[0,0],[1,0],[1,1],[0,1],[0,0]]);
  results.push({ id: 'QA-06', observed: 'Crossing road with both endpoints outside selection disappears', reproduced: pieces.length === 0, expectedPieces: 1, actualPieces: pieces.length });
  const issues = polygonIssues({ type: 'Polygon', coordinates: [[[0,0],[1,1],[2,2],[0,0]]] });
  results.push({ id: 'QA-07', observed: 'Zero area collinear polygon is labelled valid by UI checker', reproduced: issues.length === 0, issues });
  const { pairedDifference } = await server.ssrLoadModule('/src/app/batchStats.js');
  const diff = pairedDifference([{ scenario:'S0',density:'low',seed:1,meanTravelTimeS:null },{ scenario:'S1',density:'low',seed:1,meanTravelTimeS:10 }], 'S1','S0','low');
  results.push({ id: 'QA-08', observed: 'Missing mean travel time is treated as zero in paired differences', reproduced: diff.n === 1 && diff.mean === 10, expectedPairs: 0, actualPairs: diff.n, mean: diff.mean });
  await React.act(async () => ws.editor.undo());
  globalThis.fetch = async () => ({ok:false,status:422,json:async()=>({detail:[{type:'less_than_equal',loc:['body','latitude'],msg:'Input should be less than or equal to 85',input:89}]})});
  await React.act(async () => ws.analyze({lat:89,lon:28.95,name:'INVALID LATITUDE'}));
  const { renderToString } = await mod('react-dom/server');
  let renderError = '';
  try { renderToString(React.createElement('div',null,ws.error)); } catch(e) { renderError=e.message; }
  results.push({id:'QA-22',observed:'Pydantic validation details become unreadable object-string error',reproduced:typeof ws.error === 'string' && ws.error.includes('[object Object]'),shownError:ws.error,renderError});
  await React.act(async () => { root.unmount(); }); root = null;
  console.log(JSON.stringify(results, null, 2));
  await writeFile(resolve(out, 'workspace-checks.json'), JSON.stringify(results, null, 2));
} finally {
  if (root) await React.act(async () => root.unmount());
  await server.close(); dom.window.close();
}
