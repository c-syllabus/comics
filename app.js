const VERSION = 8;                       // subir junto con la de sw.js en cada cambio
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
// pendiente: nota que se quiere ver cuando hay que elegir el archivo a mano.
let pendiente = null;
function elegir(k, pagina) {
  pendiente = pagina === undefined ? null : { k, pagina };
  $('archivo').click();
}
async function retomar(k, pagina) {
  const blob = await copias('readonly', s => s.get(k)).catch(() => null);
  if (blob) abrir(new File([blob], k.slice(0, k.lastIndexOf('|'))), pagina);
  else elegir(k, pagina);
}
async function quitar(k) {
  const m = leerMemoria();
  delete m[k];
  try { localStorage.setItem('comics', JSON.stringify(m)); } catch {}
  await copias('readwrite', s => s.delete(k)).catch(() => {});
  await portadas('readwrite', s => s.delete(k)).catch(() => {});
  pintarLista();
}

/* Portadas: miniatura de la primera página, en una base aparte. */
const basePortadas = new Promise((ok, mal) => {
  const r = indexedDB.open('portadas', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('p');
  r.onsuccess = () => ok(r.result);
  r.onerror = () => mal(r.error);
});
basePortadas.catch(() => {});
async function portadas(modo, accion) {
  const db = await basePortadas;
  return new Promise((ok, mal) => {
    const t = db.transaction('p', modo), r = accion(t.objectStore('p'));
    t.oncomplete = () => ok(r.result);
    t.onerror = t.onabort = () => mal(t.error);
  });
}
async function guardarPortada(blob, k) {
  try {
    const img = await createImageBitmap(blob);
    const c = Object.assign(document.createElement('canvas'), { width: 192, height: 288 });
    const s = Math.max(c.width / img.width, c.height / img.height);   // llena el recuadro
    c.getContext('2d').drawImage(img, (c.width - img.width * s) / 2, 0, img.width * s, img.height * s);
    img.close();
    await portadas('readwrite', t => t.put(c.toDataURL('image/jpeg', .8), k));
    if (lector.hidden) pintarLista();
  } catch {}                             // sin portada queda el recuadro vacío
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
const sinExtension = n => n.replace(/\.(cbr|cbz|zip|rar)$/i, '');
const tituloDe = k => sinExtension(k.slice(0, k.lastIndexOf('|')));
const textoMarca = (p, m) => `${m.d ? '★ ' : ''}Página ${p + 1}${m.n ? `: ${m.n}` : ''}`;

// La lista se dibuja de inmediato; las copias y portadas se consultan después.
let guardadas = new Set(), miniaturas = new Map();
function pintarLista() {
  dibujarLista();
  copias('readonly', s => s.getAllKeys()).then(k => { guardadas = new Set(k); dibujarLista(); }).catch(() => {});
  let claves;
  portadas('readonly', s => (claves = s.getAllKeys(), s.getAll()))
    .then(v => { miniaturas = new Map(claves.result.map((k, i) => [k, v[i]])); dibujarLista(); }).catch(() => {});
}
const crear = (etiqueta, clase, texto = '') => Object.assign(document.createElement(etiqueta), { className: clase, textContent: texto });
function dibujarLista() {
  const abiertas = new Set([...$('lista').querySelectorAll('details[open]')].map(d => d.dataset.k));
  const items = Object.entries(leerMemoria()).sort((a, b) => b[1].fecha - a[1].fecha);
  $('lista').replaceChildren(...items.map(([k, v]) => {
    const li = crear('li', v.leido ? 'leido' : ''), portada = crear('div', 'portada'), info = crear('div', 'info');
    if (miniaturas.has(k)) portada.style.backgroundImage = `url(${miniaturas.get(k)})`;
    info.append(crear('span', 'nombre', tituloDe(k)), crear('span', 'estado', v.leido ? 'Leído ✓' : `Página ${v.pagina + 1} de ${v.total}`));
    const seguir = crear('button', guardadas.has(k) ? 'btn activo' : 'btn',
      !guardadas.has(k) ? 'Elegir archivo' : v.leido ? '▶ Releer' : '▶ Continuar');
    const pie = crear('div', 'pie'), borrar = crear('button', 'quitar', 'Quitar');
    const marcas = listaDeMarcas(k);
    if (marcas.length) {
      const d = crear('details', '');
      d.dataset.k = k;
      d.open = abiertas.has(k);
      d.append(crear('summary', '', marcas.length === 1 ? '1 página marcada' : `${marcas.length} páginas marcadas`),
        ...marcas.map(([p, m]) => {
          const b = crear('button', 'btn nota', textoMarca(p, m));
          b.addEventListener('click', () => guardadas.has(k) ? retomar(k, p) : elegir(k, p));
          return b;
        }));
      pie.append(d);
    }
    // Quitar pide un segundo toque; las notas se conservan.
    borrar.addEventListener('click', () => {
      if (borrar.textContent === 'Quitar') borrar.textContent = 'Toca otra vez para quitar';
      else quitar(k);
    });
    pie.append(borrar);
    li.append(portada, info, seguir, pie);
    li.addEventListener('click', ev => {
      if (ev.target.closest('.pie')) return;
      if (guardadas.has(k)) retomar(k); else elegir(k);
    });
    return li;
  }));
}

/* ---------- Abrir y cerrar ---------- */
for (const id of ['archivo', 'otro']) $(id).addEventListener('change', e => {
  const f = e.target.files[0];
  e.target.value = '';
  if (!f) return;
  const destino = pendiente?.k === `${f.name}|${f.size}` ? pendiente.pagina : undefined;
  pendiente = null;
  abrir(f, destino);
});
document.querySelector('.boton').addEventListener('click', e => { if (e.target.tagName !== 'INPUT') pendiente = null; });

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

function abrir(file, destino) {
  const yaLeyendo = !lector.hidden;
  cerrarArchivo();
  clave = `${file.name}|${file.size}`;
  $('titulo').textContent = sinExtension(file.name);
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
      if (destino !== undefined) actual = Math.min(destino, total - 1);
      rango.max = total;
      barra.hidden = $('arriba').hidden;
      pintar();
    } else if (data.tipo === 'pagina') {
      urls[data.i] = URL.createObjectURL(data.blob);
      listas++;
      if (data.i === 0) guardarPortada(data.blob, k);
      if (Math.abs(data.i - actual) <= 1) pintar(false);
      if (data.i === actual) mostrarAyuda();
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
  if (j < 0 || j >= total) {
    deslizar(0);
    if (total && j >= total) abrirPanel('fin');
    return;
  }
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

// El mismo recuadro sirve para la nota, las marcadas, la ayuda y el final.
let tipoPanel = '';
function abrirPanel(tipo) {
  animando?.();
  tipoPanel = tipo;
  panel.hidden = false;
  texto.hidden = tipo !== 'nota';
  $('marcadas').hidden = tipo !== 'marcas';
  $('ayuda').hidden = tipo !== 'ayuda' && tipo !== 'fin';
  const borrar = $('borrarNota');
  borrar.hidden = tipo !== 'nota' && tipo !== 'fin';
  borrar.textContent = tipo === 'fin' ? 'Volver al inicio' : 'Borrar nota';
  $('cerrarPanel').textContent = { nota: 'Guardar', marcas: 'Cerrar', ayuda: 'Entendido', fin: 'Seguir aquí' }[tipo];
  $('panelTitulo').textContent = { nota: `Nota de la página ${actual + 1}`, marcas: 'Páginas marcadas', ayuda: 'Cómo se lee', fin: 'Terminaste' }[tipo];
  if (tipo === 'fin') $('ayuda').textContent = 'Llegaste a la última página.';
  if (tipo === 'ayuda') $('ayuda').textContent = [
    'Pasar página: desliza o toca un borde.',
    'Ver los controles: toca el centro.',
    'Acercar una viñeta: toca dos veces. Repite para volver.',
    'Ampliar a tu gusto: pellizca.'
  ].join('\n');
}
// La ayuda aparece una sola vez, con la primera página que se abre.
function mostrarAyuda() {
  try {
    if (localStorage.getItem('ayuda') || !panel.hidden) return;
    localStorage.setItem('ayuda', '1');
  } catch { return; }
  abrirPanel('ayuda');
}
function cerrarPanel() {
  panel.hidden = true;
  texto.blur();
  if (actualImg().naturalWidth) limitar(vista);
  pintar(false);
}
$('anotar').addEventListener('click', () => {
  abrirPanel('nota');
  paginaNota = actual;
  texto.value = marcasDe(clave)[actual]?.n || '';
  texto.focus();
});
// La nota se guarda mientras escribes, para que no se pierda.
texto.addEventListener('input', () => cambiarMarca(paginaNota, { n: texto.value.trim() ? texto.value : '' }));
// Borrar pide un segundo toque.
$('borrarNota').addEventListener('click', () => {
  if (tipoPanel === 'fin') { panel.hidden = true; return history.back(); }
  const b = $('borrarNota');
  if (b.textContent === 'Borrar nota') { b.textContent = 'Toca otra vez para borrar'; return; }
  cambiarMarca(paginaNota, { n: '' });
  cerrarPanel();
});
$('cerrarPanel').addEventListener('click', cerrarPanel);
$('verMarcas').addEventListener('click', () => {
  abrirPanel('marcas');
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

/* ---------- Respaldo de notas ---------- */
// Un archivo .md legible; al final lleva los mismos datos para poder recuperarlos.
const avisar = t => $('mensaje').textContent = t;
const dia = f => new Date(f).toLocaleDateString('es-CL');
$('exportar').addEventListener('click', () => {
  const marcas = leerMarcas(), memoria = leerMemoria(), claves = Object.keys(marcas);
  if (!claves.length) return avisar('Todavía no tienes notas ni páginas destacadas.');
  const comics = {};
  const fichas = claves.map(k => {
    const v = memoria[k];
    if (v) comics[k] = v;
    const datos = [
      `## ${tituloDe(k)}`,
      `- Archivo: ${k.slice(0, k.lastIndexOf('|'))}`,
      ...(v ? [`- Estado: ${v.leido ? 'leído' : `en la página ${v.pagina + 1}`}`, `- Última lectura: ${dia(v.fecha)}`, `- Páginas: ${v.total}`] : [])
    ].join('\n');
    const paginas = listaDeMarcas(k).map(([p, m]) => `${m.d ? '★ ' : ''}Página ${p + 1}${m.n ? `\n${m.n}` : ''}`);
    return [datos, ...paginas].join('\n\n');
  });
  const datos = JSON.stringify({ marcas, comics }).replace(/>/g, '\\u003e');
  const md = `# Notas de Prexius Comic Reader\n\nExportadas el ${dia(Date.now())}\n\n${fichas.join('\n\n')}\n\n<!-- prexius ${datos} -->\n`;
  const hoy = new Date(), dos = n => String(n).padStart(2, '0');
  const nombre = `prexius-notas-${hoy.getFullYear()}-${dos(hoy.getMonth() + 1)}-${dos(hoy.getDate())}.md`;
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([md], { type: 'text/markdown' })), download: nombre });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  avisar(`Se descargó ${nombre}. Guárdalo en tu Drive.`);
});

// Suma lo del archivo a lo que ya hay, sin borrar nada.
function sumarRespaldo({ marcas, comics }) {
  const todo = leerMarcas(), memoria = leerMemoria();
  let paginas = 0;
  for (const [k, comic] of Object.entries(marcas)) {
    if (!k.includes('|')) continue;
    const mio = todo[k] || {};
    for (const [p, m] of Object.entries(comic)) {
      if (!/^\d+$/.test(p)) continue;
      const antes = mio[p] || {}, a = antes.n || '', b = typeof m.n === 'string' ? m.n : '';
      const n = a.includes(b) ? a : b.includes(a) ? b : `${a}\n\n${b}`;
      const d = !!(antes.d || m.d);
      if (d || n) { mio[p] = { d, n }; paginas++; }
    }
    if (Object.keys(mio).length) todo[k] = mio;
    const v = comics?.[k];
    if (!memoria[k] && v && [v.pagina, v.total, v.fecha].every(Number.isFinite))
      memoria[k] = { pagina: v.pagina, total: v.total, leido: !!v.leido, fecha: v.fecha };
  }
  localStorage.setItem('marcas', JSON.stringify(todo));
  localStorage.setItem('comics', JSON.stringify(memoria));
  return paginas;
}
$('recuperar').addEventListener('change', async e => {
  const f = e.target.files[0];
  e.target.value = '';
  if (!f) return;
  try {
    const hallado = (await f.text()).match(/<!-- prexius (\{.*\}) -->\s*$/);
    const n = sumarRespaldo(JSON.parse(hallado[1]));
    pintarLista();
    avisar(n === 1 ? 'Se recuperó 1 página marcada.' : `Se recuperaron ${n} páginas marcadas.`);
  } catch { avisar('No pude leer ese archivo. Elige uno exportado desde esta app.'); }
});

$('version').textContent = `Versión ${VERSION}`;
pintarLista();
if ('serviceWorker' in navigator) {
  // Cuando llega una versión nueva, se aplica sola si estás en el inicio.
  const habia = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (habia && lector.hidden) location.reload(); });
  navigator.serviceWorker.register('sw.js');
}
