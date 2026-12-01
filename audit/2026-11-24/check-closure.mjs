import {writeFile} from 'node:fs/promises';
import {buildRoadGraph} from '../../frontend/src/simulation/roadGraph.js';
import {buildScenarios,reachabilityPreserved} from '../../frontend/src/simulation/scenarios.js';
const road=(id,a,b)=>({type:'Feature',id,properties:{type:'road',highway:'residential'},geometry:{type:'LineString',coordinates:[a,b]}});
const graph=buildRoadGraph([road('a',[29,41],[29.001,41]),road('b',[29.001,41],[29.002,41])]);
const scenarios=buildScenarios(graph,new Float64Array(graph.nodes.length).fill(1));
const connected=reachabilityPreserved(graph,scenarios.S1.graph);
const result={id:'QA-26',observed:'Automatic closure returns disconnected S1 when no safe closure exists',reproduced:scenarios.S1.closure.disconnects===true&&!connected,closure:scenarios.S1.closure,reachabilityPreserved:connected};
console.log(JSON.stringify(result,null,2));await writeFile(new URL('closure-check.json',import.meta.url),JSON.stringify(result,null,2));
