const VERSION = 6;                       // subir junto con la de sw.js en cada cambio
const $ = id => document.getElementById(id);
// Si quedó guardada la pantalla de una versión anterior, se pide de nuevo.
if (!$('version') && !location.search) location.replace(`?v=${VERSION}`);
addEventListener('error', e => { if ($('version')) $('version').textContent = `Versión ${VERSION}. Error: ${e.message}`; });
const lector = $('lector'), tira = $('tira'), aviso = $('aviso'), barra = $('barra'), rango = $('rango');
let hojas = [...tira.children];          // [anterior, actual, siguiente]
let obrero, urls = [], total = 0, actual = 0, clave = '';
let vista = { z: 1, x: 0, y: 0 };        // zoom sobre la página ajustada a la pantalla
const ancho = () => lector.clientWidth, alto = () => lector.clientHeight;

/* ---------- Memoria de lectura ---------- */
const leerMemoria = () => { try { return JSON.parse(localStorage.getItem('comics')) || {}; } catch { return {}; } };
function guardar() {
  const m = leerMemoria(), antes = m[clave] || {};
  m[clave] = { pagina: actual, total, leido: antes.leido || actual === total - 1, fecha: Date.now() };
  try { localStorage.setItem('comics', JSON.stringify(m)); } catch {}
}
/* Copia de los últimos cómics dentro de la app (no en Descargas), para retomarlos. */
const COPIAS = 3;
const base = new Promise((ok, mal) => {
  const r = indexedDB.open('lector', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('copias');
  r.onsuccess = () => ok(r.result);
  r.onerror = () => mal(r.error);
});
base.catch(() => {});
async function copias(modo, accion) {
  const db = await base;
  return new Promise((ok, mal) => {
    const t = db.transaction('copias', modo), r = accion(t.objectStore('copias'));
    t.oncomplete = () => ok(r.result);
    t.onerror = t.onabort = () => mal(t.error);
  });
}
async function guardarCopia(file, k) {
  try {
    const claves = await copias('readonly', s => s.getAllKeys());
    if (!claves.includes(k)) {
      const m = leerMemoria();
      const sobran = claves.sort((a, b) => (m[b]?.fecha || 0) - (m[a]?.fecha || 0)).slice(COPIAS - 1);
      for (const v of sobran) await copias('readwrite', s => s.delete(v));
      await copias('readwrite', s => s.put(file, k));   // sin cargarlo entero en memoria
    }
  } catch {}                             // sin espacio: se puede buscar a mano
  if (lector.hidden) pintarLista();
}
async function retomar(k) {
  const blob = await copias('readonly', s => s.get(k)).catch(() => null);
  if (blob) abrir(new File([blob], k.slice(0, k.lastIndexOf('|'))));
  else $('archivo').click();
}

// Las marcas se guardan aparte: { cómic: { página: { d: destacada, n: nota } } }
const leerMarcas = () => { try { return JSON.parse(localStorage.getItem('marcas')) || {}; } catch { return {}; } };
const marcasDe = k => leerMarcas()[k] || {};
function cambiarMarca(pagina, cambios) {
  const todo = leerMarcas(), comic = todo[clave] || {}, m = { ...comic[pagina], ...cambios };
  if (m.d || m.n) comic[pagina] = m; else delete comic[pagina];
  if (Object.keys(comic).length) todo[clave] = comic; else delete todo[clave];
  try { localStorage.setItem('marcas', JSON.stringify(todo)); }
  catch { alert('No se pudo guardar. Puede que la tablet no tenga espacio.'); }
}
const listaDeMarcas = k => Object.entries(marcasDe(k)).map(([p, m]) => [Number(p), m]).sort((a, b) => a[0] - b[0]);
const textoMarca = (p, m) => `${m.d ? '★ ' : ''}Página ${p + 1}${m.n ? `: ${m.n}` : ''}`;

// La lista se dibuja de inmediato; las copias se consultan después.
let guardadas = new Set();
function pintarLista() {
  dibujarLista();
  copias('readonly', s => s.getAllKeys()).then(k => { guardadas = new Set(k); dibujarLista(); }).catch(() => {});
}
function dibujarLista() {
  const items = Object.entries(leerMemoria()).sort((a, b) => b[1].fecha - a[1].fecha);
  $('lista').replaceChildren(...items.map(([k, v]) => {
    const li = document.createElement('li'), n = document.createElement('span'), e = document.createElement('span');
    n.textContent = k.slice(0, k.lastIndexOf('|'));
    e.textContent = v.leido ? 'Leído ✓' : `Página ${v.pagina + 1} de ${v.total}`;
    li.className = v.leido ? 'leido' : '';
    const seguir = document.createElement('button');
    seguir.className = guardadas.has(k) ? 'btn activo' : 'btn';
    seguir.textContent = !guardadas.has(k) ? 'Buscar' : v.leido ? '▶ Releer' : '▶ Continuar';
    li.append(n, e, seguir);
    li.addEventListener('click', ev => {
      if (ev.target.closest('details')) return;
      if (guardadas.has(k)) retomar(k); else $('archivo').click();
    });
    const marcas = listaDeMarcas(k);
    if (marcas.length) {
      const d = document.createElement('details'), s = document.createElement('summary');
      s.textContent = marcas.length === 1 ? '1 página marcada' : `${marcas.length} páginas marcadas`;
      d.append(s, ...marcas.map(([p, m]) => Object.assign(document.createElement('p'), { textContent: textoMarca(p, m) })));
      li.append(d);
    }
    return li;
  }));
}

/* ---------- Abrir y cerrar ---------- */
for (const id of ['archivo', 'otro']) $(id).addEventListener('change', e => {
  const f = e.target.files[0];
  e.target.value = '';
  if (f) abrir(f);
});

let fallo = false, listas = 0;
const verControles = si => { $('arriba').hidden = !si; barra.hidden = !si || !total; };

// Evita que la pantalla se apague mientras lees.
let despierta = null;
async function mantenerPantalla() {
  try {
    despierta = await navigator.wakeLock?.request('screen');
    if (lector.hidden) despierta?.release();
  } catch {}
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && !lector.hidden) mantenerPantalla(); });

function abrir(file) {
  const yaLeyendo = !lector.hidden;
  cerrarArchivo();
  clave = `${file.name}|${file.size}`;
  $('titulo').textContent = file.name.replace(/\.(cbr|cbz|zip|rar)$/i, '');
  $('inicio').hidden = true; lector.hidden = false; verControles(false);
  mostrarAviso('Abriendo…');
  mantenerPantalla();
  navigator.storage?.persist?.();
  document.documentElement.requestFullscreen?.().catch(() => {});
  if (!yaLeyendo) history.pushState({ leyendo: true }, '');
  const k = clave;
  obrero = new Worker('worker.js');
  obrero.onerror = () => { fallo = true; mostrarAviso('No pude abrir este archivo. Toca el centro para volver.'); };
  obrero.onmessage = ({ data }) => {
    if (data.tipo === 'lista') {
      total = data.total; urls = new Array(total);
      const g = leerMemoria()[clave];
      // Si quedó en la última página, vuelve a empezar desde la primera.
      actual = g && g.pagina < total - 1 ? g.pagina : 0;
      rango.max = total;
      barra.hidden = $('arriba').hidden;
      pintar();
    } else if (data.tipo === 'pagina') {
      urls[data.i] = URL.createObjectURL(data.blob);
      listas++;
      if (Math.abs(data.i - actual) <= 1) pintar(false);
      if (!urls[actual]) mostrarAviso(`Abriendo… ${listas} de ${total} páginas`);
    } else if (data.tipo === 'error') {
      fallo = true; total = 0;
      mostrarAviso(`${data.texto} Toca el centro para volver.`);
      verControles(true);
    } else {
      obrero.terminate();
      guardarCopia(file, k);
    }
  };
  obrero.postMessage({ file });
}

function cerrarArchivo() {
  obrero?.terminate();
  urls.forEach(u => u && URL.revokeObjectURL(u));
  urls = []; total = 0; actual = 0; listas = 0; fallo = false;
  $('cinta').hidden = true;
  hojas.forEach(h => { const i = h.firstChild; i.removeAttribute('src'); delete i.dataset.url; i.style.visibility = 'hidden'; });
}
function volver() {
  cerrarArchivo();
  lector.hidden = true; $('inicio').hidden = false;
  despierta?.release(); despierta = null;
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  pintarLista();
}
$('salir').addEventListener('click', () => history.back());
addEventListener('popstate', () => {
  // El botón "atrás" de Android cierra primero la nota o la lista.
  if (!panel.hidden) { cerrarPanel(); history.pushState({ leyendo: true }, ''); return; }
  if (!lector.hidden) volver();
});

const mostrarAviso = t => { aviso.textContent = t; aviso.hidden = !t; };

/* ---------- Páginas ---------- */
function ajuste(img) {
  const s = Math.min(ancho() / img.naturalWidth, alto() / img.naturalHeight);
  return { s, w: img.naturalWidth * s, h: img.naturalHeight * s };
}
// La imagen conserva sus píxeles originales; solo se escala al dibujarla.
function colocar(img, v = { z: 1, x: 0, y: 0 }) {
  if (!img.naturalWidth) return;
  const a = ajuste(img);
  img.style.transform = `translate(${(ancho() - a.w * v.z) / 2 + v.x}px, ${(alto() - a.h * v.z) / 2 + v.y}px) scale(${a.s * v.z})`;
  img.style.visibility = 'visible';
}
function cargar(hoja, i, v) {
  const img = hoja.firstChild, url = urls[i];
  if (!url) { img.style.visibility = 'hidden'; img.removeAttribute('src'); delete img.dataset.url; return; }
  if (img.dataset.url === url) return colocar(img, v);
  img.style.visibility = 'hidden';
  img.dataset.url = url; img.src = url;
  img.decode().then(() => colocar(img, img === hojas[1].firstChild ? vista : undefined))
    .catch(() => { if (img.dataset.url === url && img === hojas[1].firstChild) mostrarAviso('Esta página está dañada.'); });
}
const ordenarHojas = () => hojas.forEach((h, k) => h.style.left = `${(k - 1) * 100}%`);

function pintar(reiniciarZoom = true) {
  if (reiniciarZoom) vista = { z: 1, x: 0, y: 0 };
  ordenarHojas();
  cargar(hojas[1], actual, vista);
  cargar(hojas[0], actual - 1);          // anterior y siguiente quedan precargadas
  cargar(hojas[2], actual + 1);
  mostrarAviso(urls[actual] ? '' : 'Abriendo…');
  rango.value = actual + 1;
  $('contador').textContent = `${actual + 1} / ${total}`;
  actualizarMarca();
  if (urls[actual]) guardar();
}

let animando = null;
function deslizar(x, alTerminar) {
  tira.style.transition = 'transform .22s ease-out';
  tira.style.transform = `translateX(${x}px)`;
  const fin = () => {
    clearTimeout(t); animando = null;
    tira.style.transition = ''; tira.style.transform = '';
    alTerminar?.();
  };
  const t = setTimeout(fin, 230);
  animando = fin;
}
function pasar(d) {
  animando?.();
  const j = actual + d;
  if (j < 0 || j >= total) return deslizar(0);
  deslizar(-d * ancho(), () => {
    if (d > 0) hojas.push(hojas.shift()); else hojas.unshift(hojas.pop());
    actual = j;
    pintar();
  });
}
rango.addEventListener('input', () => { actual = rango.value - 1; pintar(); });
$('primera').addEventListener('click', () => { animando?.(); actual = 0; pintar(); });

/* ---------- Destacados y notas ---------- */
const panel = $('panel'), texto = $('texto');
let paginaNota = 0;

function actualizarMarca() {
  const m = marcasDe(clave)[actual] || {};
  $('cinta').hidden = !(m.d || m.n);
  $('cinta').textContent = m.d ? '★' : '✎';
  $('destacar').textContent = m.d ? '★ Destacada' : '☆ Destacar';
  $('destacar').classList.toggle('activo', !!m.d);
  $('anotar').textContent = m.n ? '✎ Ver nota' : '✎ Nota';
}
$('destacar').addEventListener('click', () => {
  cambiarMarca(actual, { d: !marcasDe(clave)[actual]?.d });
  actualizarMarca();
});

function abrirPanel(esNota) {
  animando?.();
  panel.hidden = false;
  texto.hidden = $('borrarNota').hidden = !esNota;
  $('marcadas').hidden = esNota;
  $('cerrarPanel').textContent = esNota ? 'Guardar' : 'Cerrar';
  $('panelTitulo').textContent = esNota ? `Nota de la página ${actual + 1}` : 'Páginas marcadas';
}
function cerrarPanel() {
  panel.hidden = true;
  texto.blur();
  if (actualImg().naturalWidth) limitar(vista);
  pintar(false);
}
$('anotar').addEventListener('click', () => {
  abrirPanel(true);
  paginaNota = actual;
  texto.value = marcasDe(clave)[actual]?.n || '';
  texto.focus();
});
// La nota se guarda mientras escribes, para que no se pierda.
texto.addEventListener('input', () => cambiarMarca(paginaNota, { n: texto.value.trim() ? texto.value : '' }));
$('borrarNota').addEventListener('click', () => { cambiarMarca(paginaNota, { n: '' }); cerrarPanel(); });
$('cerrarPanel').addEventListener('click', cerrarPanel);
$('verMarcas').addEventListener('click', () => {
  abrirPanel(false);
  const botones = listaDeMarcas(clave).filter(([p]) => p < total).map(([p, m]) => {
    const b = Object.assign(document.createElement('button'), { className: 'btn', textContent: textoMarca(p, m) });
    b.addEventListener('click', () => { actual = p; panel.hidden = true; pintar(); });
    return b;
  });
  $('marcadas').replaceChildren(...(botones.length ? botones : ['Todavía no has marcado páginas de este cómic.']));
});

/* ---------- Zoom ---------- */
const actualImg = () => hojas[1].firstChild;
function limitar(v) {
  const a = ajuste(actualImg());
  v.z = Math.min(Math.max(v.z, 1), Math.max(4, 2 / a.s));   // al menos hasta el doble de los píxeles reales
  const mx = Math.max(0, (a.w * v.z - ancho()) / 2), my = Math.max(0, (a.h * v.z - alto()) / 2);
  v.x = Math.min(Math.max(v.x, -mx), mx);
  v.y = Math.min(Math.max(v.y, -my), my);
  return v;
}
// Acerca manteniendo fijo el punto (px, py) de la pantalla bajo los dedos.
function zoomEn(base, z, px, py, nx = px, ny = py) {
  const k = z / base.z, cx = ancho() / 2, cy = alto() / 2;
  return { z, x: nx - cx - (px - cx - base.x) * k, y: ny - cy - (py - cy - base.y) * k };
}
function animarZoom(v) {
  const img = actualImg();
  img.style.transition = 'transform .2s ease-out';
  vista = limitar(v);
  colocar(img, vista);
  setTimeout(() => img.style.transition = '', 210);
}

/* Busca la viñeta bajo el dedo: marca el "fondo" (márgenes entre viñetas)
   desde el borde de la página y toma la mancha que no es fondo. */
function buscarVineta(img, u, v) {
  const e = Math.min(1, 600 / Math.max(img.naturalWidth, img.naturalHeight));
  const W = Math.round(img.naturalWidth * e), H = Math.round(img.naturalHeight * e);
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(img, 0, 0, W, H);
  const p = g.getImageData(0, 0, W, H).data;

  // El color del margen es el más repetido en el contorno de la página.
  const borde = [];
  for (let x = 0; x < W; x++) borde.push(x, (H - 1) * W + x);
  for (let y = 0; y < H; y++) borde.push(y * W, y * W + W - 1);
  const grupos = new Map();
  for (const i of borde) {
    const k = (p[i*4] >> 4) << 8 | (p[i*4+1] >> 4) << 4 | p[i*4+2] >> 4;
    grupos.set(k, (grupos.get(k) || 0) + 1);
  }
  const k = [...grupos].sort((a, b) => b[1] - a[1])[0][0];
  const color = [(k >> 8) * 16 + 8, (k >> 4 & 15) * 16 + 8, (k & 15) * 16 + 8];
  const parecido = i => Math.abs(p[i*4] - color[0]) + Math.abs(p[i*4+1] - color[1]) + Math.abs(p[i*4+2] - color[2]) < 70;

  const fondo = new Uint8Array(W * H);
  function rellenar(inicio, marca, pasa) {
    const pila = [], caja = [W, H, 0, 0];
    const meter = i => { if (!fondo[i] && pasa(i)) { fondo[i] = marca; pila.push(i); } };
    inicio.forEach(meter);
    while (pila.length) {
      const i = pila.pop(), x = i % W, y = (i / W) | 0;
      caja[0] = Math.min(caja[0], x); caja[1] = Math.min(caja[1], y);
      caja[2] = Math.max(caja[2], x); caja[3] = Math.max(caja[3], y);
      if (x > 0) meter(i - 1);
      if (x < W - 1) meter(i + 1);
      if (y > 0) meter(i - W);
      if (y < H - 1) meter(i + W);
    }
    return caja;
  }
  rellenar(borde, 1, parecido);
  const toque = Math.round(v * (H - 1)) * W + Math.round(u * (W - 1));
  if (fondo[toque]) return null;
  const [x0, y0, x1, y1] = rellenar([toque], 2, () => true);
  const w = (x1 - x0 + 1) / W, h = (y1 - y0 + 1) / H;
  // Si salió casi la página entera o algo diminuto, no sirve.
  if (w * h > .7 || w < .12 || h < .08) return null;
  return { x: x0 / W, y: y0 / H, w, h };
}

function dobleToque(px, py) {
  if (vista.z > 1.01) return animarZoom({ z: 1, x: 0, y: 0 });
  const img = actualImg();
  if (!img.naturalWidth) return;
  const a = ajuste(img);
  const u = (px - (ancho() - a.w) / 2) / a.w, v = (py - (alto() - a.h) / 2) / a.h;
  if (u < 0 || u > 1 || v < 0 || v > 1) return;
  const r = buscarVineta(img, u, v);
  if (r) {
    const z = Math.min(ancho() / (r.w * a.w), alto() / (r.h * a.h)) * .97;
    if (z > 1.15) return animarZoom({ z, x: (.5 - r.x - r.w / 2) * a.w * z, y: (.5 - r.y - r.h / 2) * a.h * z });
  }
  animarZoom(zoomEn(vista, 2.5, px, py));
}

/* ---------- Gestos ---------- */
const dedos = new Map();
let gesto = null, toquePrevio = null, esperaToque = 0;
const medio = () => {
  const [a, b] = [...dedos.values()];
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) || 1 };
};

lector.addEventListener('pointerdown', e => {
  if (e.target.closest('.ui')) return;
  animando?.();
  lector.setPointerCapture(e.pointerId);
  dedos.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (dedos.size === 1) gesto = { x: e.clientX, y: e.clientY, t: e.timeStamp, base: { ...vista }, movido: false, pellizco: null };
  else if (dedos.size === 2) {
    gesto.movido = true; tira.style.transform = '';
    gesto.pellizco = { ...medio(), base: { ...vista } };
  }
});

lector.addEventListener('pointermove', e => {
  if (!dedos.has(e.pointerId)) return;
  dedos.set(e.pointerId, { x: e.clientX, y: e.clientY });
  const img = actualImg();
  if (gesto.pellizco && dedos.size >= 2) {
    if (!img.naturalWidth) return;
    const p = gesto.pellizco, m = medio();
    const z = limitar({ z: p.base.z * m.d / p.d, x: 0, y: 0 }).z;
    vista = limitar(zoomEn(p.base, z, p.x, p.y, m.x, m.y));
    return colocar(img, vista);
  }
  if (gesto.pellizco) return;            // quedó un dedo después de pellizcar
  const dx = e.clientX - gesto.x, dy = e.clientY - gesto.y;
  if (Math.hypot(dx, dy) > 10) gesto.movido = true;
  if (!gesto.movido) return;
  if (gesto.base.z > 1.01) {
    vista = limitar({ z: gesto.base.z, x: gesto.base.x + dx, y: gesto.base.y + dy });
    colocar(img, vista);
  } else {
    const tope = (actual === 0 && dx > 0) || (actual === total - 1 && dx < 0);
    tira.style.transform = `translateX(${tope ? dx / 4 : dx}px)`;
  }
});

function soltar(e) {
  if (!dedos.delete(e.pointerId) || dedos.size) return;
  const g = gesto, dx = e.clientX - g.x;
  if (g.pellizco) { if (vista.z < 1.05) animarZoom({ z: 1, x: 0, y: 0 }); return; }
  if (g.movido) {
    if (g.base.z > 1.01) return;
    const rapido = Math.abs(dx) / (e.timeStamp - g.t) > .4 && Math.abs(dx) > 30;
    if (e.type !== 'pointercancel' && (Math.abs(dx) > ancho() * .2 || rapido)) pasar(dx < 0 ? 1 : -1);
    else deslizar(0);
    return;
  }
  if (e.type !== 'pointercancel') tocar(e.clientX, e.clientY, e.timeStamp);
}
lector.addEventListener('pointerup', soltar);
lector.addEventListener('pointercancel', soltar);

function tocar(x, y, t) {
  const ampliado = vista.z > 1.01;
  // Los bordes responden al instante; el resto espera por si es un doble toque.
  if (!ampliado && x < ancho() * .15) return pasar(-1);
  if (!ampliado && x > ancho() * .85) return pasar(1);
  clearTimeout(esperaToque);
  if (toquePrevio && t - toquePrevio.t < 300 && Math.hypot(x - toquePrevio.x, y - toquePrevio.y) < 50) {
    toquePrevio = null;
    return dobleToque(x, y);
  }
  toquePrevio = { x, y, t };
  esperaToque = setTimeout(() => {
    toquePrevio = null;
    if (fallo) return history.back();
    verControles($('arriba').hidden);
  }, 300);
}

// Con el panel abierto no se redibuja (el teclado cambia el alto de la pantalla).
addEventListener('resize', () => { if (!lector.hidden && panel.hidden && total) pintar(); });
addEventListener('keydown', e => {
  if (lector.hidden || !panel.hidden) return;
  if (e.key === 'ArrowRight') pasar(1);
  if (e.key === 'ArrowLeft') pasar(-1);
});

$('version').textContent = `Versión ${VERSION}`;
pintarLista();
if ('serviceWorker' in navigator) {
  // Cuando llega una versión nueva, se aplica sola si estás en el inicio.
  const habia = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (habia && lector.hidden) location.reload(); });
  navigator.serviceWorker.register('sw.js');
}
