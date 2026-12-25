// Önce / sonra canlı karşılaştırması: mevcut ağ (a) ve değiştirilmiş ağ (b) aynı talep ve aynı tohumla, aynı fizik
// adımlarıyla birlikte ilerler. Motor aynıdır; iki denetleyici de her tikte aynı süreyi alır, bu yüzden saatleri hep eşittir.
import { createSimController } from './simController.js';
import { Simulation } from './engine.js';
import { installLiveSim } from '../app/liveSim.js';

installLiveSim(Simulation); // canlı izleme: 30 dk süre, kaldırıma yanaşarak park

const side = name => createSimController((message, transfer) => self.postMessage({ ...message, side: name }, transfer));
const a = side('a'), b = side('b');
let last = performance.now();
const fail = error => self.postMessage({ type: 'error', message: String(error?.message ?? error) });

self.onmessage = ({ data }) => {
  try {
    a.handle(data.type === 'init' ? { ...data, scenario: 'S0' } : data);
    b.handle(data);
  } catch (error) { fail(error); }
};

setInterval(() => {
  const now = performance.now(), elapsed = (now - last) / 1000; last = now;
  try { a.tick(elapsed); b.tick(elapsed); } catch (error) { fail(error); }
}, 33);
