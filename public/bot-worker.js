import {choose} from './bot.js';
onmessage=e=>postMessage({k:e.data.k,m:choose(e.data.g,e.data.p,e.data.level)});
