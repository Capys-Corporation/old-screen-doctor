import { title } from './title.js';
const base = new URL('.', import.meta.url).pathname;
document.getElementById('root').innerHTML = '<h1>' + title + '</h1><p>Served from ' + base + '</p>';
