import { initializeApp } from 'firebase/app';
import { initializeAuth, indexedDBLocalPersistence, browserLocalPersistence, browserPopupRedirectResolver, onAuthStateChanged, GoogleAuthProvider, signInWithPopup, signInWithEmailAndPassword, createUserWithEmailAndPassword, signOut } from 'firebase/auth';
import { initializeFirestore, persistentLocalCache, persistentMultipleTabManager, collection, doc, query, where, onSnapshot, setDoc, deleteDoc, waitForPendingWrites } from 'firebase/firestore';
import cfg from './firebase-config.js';

const CULT = ['Soja', 'Maíz', 'Trigo', 'Girasol', 'Sorgo', 'Cebada'];
const TIPOS = ['Siembra', 'Semilla', 'Fertilización', 'Fumigación', 'Cosecha', 'Alquiler', 'Estructura', 'Otro'];
const TCOL = { Siembra: '#6b8f3a', Semilla: '#2e6b34', Fertilización: '#3f7fb0', Fumigación: '#8a5bb0', Cosecha: '#e8b93a', Alquiler: '#a0522d', Estructura: '#7a7f70', Otro: '#c0a98a' };

const $ = s => document.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const n = v => { const x = parseFloat(String(v ?? '').replace(',', '.')); return isFinite(x) ? x : 0; };
const f0 = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 0 }), f1 = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 1 }), f2 = new Intl.NumberFormat('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const usd = v => 'US$ ' + f0.format(v);
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2)).replace(/[^a-zA-Z0-9-]/g, '');
const hoy = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
const campActual = () => { const d = new Date(), y = d.getFullYear() - (d.getMonth() < 6 ? 1 : 0); return y + '/' + String(y + 1).slice(2); };
const fecha = s => { const [y, m, d] = String(s).split('-'); return d ? d + '/' + m + '/' + y.slice(2) : ''; };

// Calculadora: acepta 12*85+3, 12x85, 1.200,50, etc.
function evalExpr(v) {
  let t = String(v ?? '').trim(); if (!t) return '';
  t = t.replace(/[×xX]/g, '*').replace(/÷/g, '/').replace(/−/g, '-').replace(/\s/g, '');
  if (/,/.test(t)) t = t.replace(/\.(?=\d{3}(\D|$))/g, '').replace(/,/g, '.');
  if (!/^[0-9+\-*/().]+$/.test(t)) return null;
  try { const r = Function('"use strict";return (' + t + ')')(); return isFinite(r) ? Math.round(r * 100) / 100 : null; } catch (_) { return null; }
}
const esExpr = v => /[+\-*/×x÷−(]/.test(String(v ?? '').replace(/^-/, ''));
const CLASES = ['Insumo', 'Mano de obra'];
function itemsDe(w) { return Array.isArray(w.items) && w.items.length ? w.items : [{ clase: 'Sin detalle', nombre: '', modo: w.modo || 'ha', monto: w.monto }]; }
function costoLabor(w, ha) {
  let ins = 0, mo = 0, otro = 0;
  for (const it of itemsDe(w)) { const v = it.modo === 'ha' ? n(it.monto) * ha : n(it.monto); if (it.clase === 'Insumo') ins += v; else if (it.clase === 'Mano de obra') mo += v; else otro += v; }
  return { ins, mo, otro, total: ins + mo + otro };
}
let S = { campos: {}, lotes: {}, labores: {} };
let camp = localStorage.getItem('camp') || '', view = { v: 'inicio' }, sim = null, me = null, fs = null, auth = null, ready = false, authKnown = false, pend = 0;
// último usuario que entró en este equipo: sirve para no mostrar la pantalla de ingreso mientras se abre la cuenta guardada sin señal
const lastUser = () => { try { return localStorage.getItem('lastUser') || ''; } catch (_) { return ''; } };
const subs = {};

// ---------- Firebase ----------
function setStatus() {
  const off = !navigator.onLine, st = $('#st');
  st.classList.toggle('off', off);
  if (!me) { st.textContent = off ? 'Sin señal' : ''; return; }
  st.textContent = off ? (pend ? 'Sin señal · por subir' : 'Sin señal') : pend ? 'Por subir…' : 'Sincronizado';
}
// Firestore guarda el cambio en el teléfono al instante; la promesa se cumple recién cuando llega al servidor
function track(p) { pend++; setStatus(); return p.finally(() => { pend--; setStatus(); }); }
function onNet() { setStatus(); const w = $('#offw'); if (w) w.hidden = navigator.onLine; if (!me && !authKnown) render(); }
addEventListener('online', onNet); addEventListener('offline', onNet);

function startData() {
  const email = me.email.toLowerCase();
  const q = query(collection(fs, 'campos'), where('miembros', 'array-contains', email));
  // si en el teléfono todavía no hay nada guardado y no hay señal, no quedarse en "Cargando…"
  setTimeout(() => { if (me && !ready && subs.campos) { ready = true; render(); } }, 4000);
  // cambios cargados sin señal en otra apertura de la app que todavía no llegaron al servidor
  track(waitForPendingWrites(fs)).catch(() => { });
  subs.campos = onSnapshot(q, snap => {
    const seen = new Set();
    for (const d of snap.docs) {
      seen.add(d.id); S.campos[d.id] = { ...d.data(), id: d.id };
      if (!subs['l' + d.id]) {
        subs['l' + d.id] = onSnapshot(collection(fs, 'campos', d.id, 'lotes'), s => { for (const k of Object.keys(S.lotes)) if (S.lotes[k].campo === d.id) delete S.lotes[k]; for (const x of s.docs) S.lotes[x.id] = { ...x.data(), id: x.id, campo: d.id }; render(); }, err);
        subs['w' + d.id] = onSnapshot(collection(fs, 'campos', d.id, 'labores'), s => { for (const k of Object.keys(S.labores)) if (S.labores[k].campo === d.id) delete S.labores[k]; for (const x of s.docs) S.labores[x.id] = { ...x.data(), id: x.id, campo: d.id }; render(); }, err);
      }
    }
    for (const id of Object.keys(S.campos)) if (!seen.has(id)) {
      delete S.campos[id]; for (const p of ['l', 'w']) { subs[p + id]?.(); delete subs[p + id]; }
      for (const k of Object.keys(S.lotes)) if (S.lotes[k].campo === id) delete S.lotes[k];
      for (const k of Object.keys(S.labores)) if (S.labores[k].campo === id) delete S.labores[k];
    }
    ready = true; render();
  }, err);
}
function stopData() { for (const k of Object.keys(subs)) { subs[k](); delete subs[k]; } S = { campos: {}, lotes: {}, labores: {} }; ready = false; }
function err(e) {
  console.error(e); $('#st').textContent = 'Error al leer datos';
  const perm = e && e.code === 'permission-denied';
  $('#app').innerHTML = `<div class="login"><h2>No se pudieron leer los datos</h2><p class="mute">${perm ? 'La base de datos no dio permiso. Revisá que las reglas de seguridad de Firestore estén publicadas.' : 'Probá recargar la página.'}</p><p class="mute">Código: ${esc(e && (e.code || e.message) || 'desconocido')} · ${esc(me && me.email || '')}</p><div class="bar" style="justify-content:center"><button class="pri" onclick="location.reload()">Recargar</button></div></div>`;
  fab.hidden = true;
}
const clean = o => JSON.parse(JSON.stringify(o));
function put(kind, o) {
  S[kind][o.id] = o;
  const { id, ...body } = o;
  const ref = kind === 'campos' ? doc(fs, 'campos', id) : doc(fs, 'campos', o.campo, kind, id);
  track(setDoc(ref, clean(body))).catch(e => { console.error(e); alertBox('No se pudo guardar: ' + (e.code || e.message)); });
}
function del(kind, id) {
  const o = S[kind][id]; if (!o) return; delete S[kind][id];
  const ref = kind === 'campos' ? doc(fs, 'campos', id) : doc(fs, 'campos', o.campo, kind, id);
  track(deleteDoc(ref)).catch(e => console.error(e));
}
function alertBox(t) { const m = $('#msg'); if (m) m.textContent = t; else $('#st').textContent = t; }

// ---------- cálculos ----------
function precio(campoId, cult, p) { const c = (S.campos[campoId]?.precios || {})[cult] || {}; const pr = p ?? n(c.precio); if (!pr) return null; const neto = pr - n(c.flete) - pr * n(c.com) / 100 - n(c.otros); return { pr, neto }; }
function calc(l, o = {}) {
  const labs = Object.values(S.labores).filter(w => w.lote === l.id).sort((a, b) => a.fecha < b.fecha ? -1 : 1);
  const ha = n(l.ha); let ins = 0, mo = 0; const costo = labs.reduce((s, w) => { const c = costoLabor(w, ha); ins += c.ins; mo += c.mo; return s + c.total; }, 0);
  const cha = ha ? costo / ha : 0; const p = precio(l.campo, l.cultivo, o.precio); const rinde = o.rinde ?? (n(l.rindeReal) || n(l.rindeEsp));
  const ri = p && p.neto > 0 ? cha / p.neto : null; const gan = ri != null && rinde ? (rinde - ri) * p.neto * ha : null;
  const porTipo = {}; for (const w of labs) { const v = costoLabor(w, ha).total; porTipo[w.tipo] = (porTipo[w.tipo] || 0) + v; }
  return { labs, ha, costo, cha, p, rinde, ri, gan, porTipo, ins, mo, real: !!n(l.rindeReal) };
}
const lotesCamp = cid => Object.values(S.lotes).filter(l => (!cid || l.campo === cid) && (!camp || l.campana === camp)).sort((a, b) => String(a.nombre).localeCompare(b.nombre, 'es', { numeric: true }));

// ---------- vistas ----------
const fab = document.createElement('button'); fab.className = 'pri fab'; fab.hidden = true; document.body.appendChild(fab);
function go(v) { view = v; sim = null; render(); scrollTo(0, 0); }
$('#back').onclick = () => { if (view.v === 'lote') go({ v: 'campo', id: S.lotes[view.id]?.campo }); else if (view.v === 'precios' || view.v === 'compartir') go({ v: 'campo', id: view.id }); else go({ v: 'inicio' }); };
function render() {
  const a = $('#app');
  $('#menu').hidden = !me;
  if (!cfg || !cfg.apiKey) { $('#ttl').textContent = 'Lotes'; a.innerHTML = '<div class="login"><h2>Falta configurar</h2><p class="mute">Todavía no se cargaron los datos del proyecto de Firebase.</p></div>'; fab.hidden = true; return; }
  if (!me && !authKnown) { $('#back').hidden = true; fab.hidden = true; a.innerHTML = `<p class="empty">${lastUser() ? 'Abriendo tu cuenta' + (navigator.onLine ? '' : ' sin señal') + '…' : 'Cargando…'}</p>`; return; }
  if (!me) { $('#back').hidden = true; fab.hidden = true; $('#ttl').textContent = 'Lotes'; if (!a.querySelector('.login')) a.innerHTML = login(); return; }
  if (!ready) { a.innerHTML = '<p class="empty">Cargando tus campos…</p>'; fab.hidden = true; return; }
  const camps = [...new Set([campActual(), ...Object.values(S.lotes).map(l => l.campana).filter(Boolean)])].sort().reverse();
  if (!camp || !camps.includes(camp)) camp = camps[0];
  if (['campo', 'precios', 'compartir'].includes(view.v) && !S.campos[view.id]) view = { v: 'inicio' };
  if (view.v === 'lote' && !S.lotes[view.id]) view = { v: 'inicio' };
  $('#back').hidden = view.v === 'inicio';
  if (view.v === 'inicio') { $('#ttl').textContent = 'Mis campos'; a.innerHTML = inicio(camps); }
  if (view.v === 'campo') { $('#ttl').textContent = S.campos[view.id].nombre; a.innerHTML = campo(S.campos[view.id]); }
  if (view.v === 'lote') { $('#ttl').textContent = S.lotes[view.id].nombre; const o = document.activeElement?.closest?.('details.sim'); a.innerHTML = lote(S.lotes[view.id]); }
  if (view.v === 'precios') { $('#ttl').textContent = 'Precios · ' + S.campos[view.id].nombre; a.innerHTML = precios(S.campos[view.id]); }
  if (view.v === 'compartir') { $('#ttl').textContent = 'Compartir · ' + S.campos[view.id].nombre; a.innerHTML = compartir(S.campos[view.id]); }
  const m = { inicio: ['+ Campo', 'nuevoCampo'], campo: ['+ Lote', 'nuevoLote'], lote: ['+ Labor', 'nuevaLabor'] }[view.v]; fab.hidden = !m; if (m) { fab.textContent = m[0]; fab.dataset.act = m[1]; }
  setStatus();
}
function login() {
  return `<div class="login"><h2>Gestión de lotes</h2><p class="mute">Campos, lotes, labores y costos. Rendimiento de indiferencia y ganancia de cada lote.</p>
  <button class="pri" data-act="google" style="width:100%">Entrar con Google</button>
  <p class="or">o con correo y contraseña</p>
  <p class="warn" id="offw"${navigator.onLine ? ' hidden' : ''}>Sin señal. La primera vez hay que entrar con señal; después la app abre y guarda datos aunque no haya conexión.</p>
  <form id="lg"><label for="lg_e">Correo</label><input id="lg_e" type="email" autocomplete="email" required><label for="lg_p">Contraseña</label><input id="lg_p" type="password" autocomplete="current-password" minlength="6" required>
  <div class="bar"><button class="pri" type="submit" name="in">Ingresar</button><button type="submit" name="up">Crear cuenta</button></div></form><p id="msg" class="neg" role="alert"></p></div>`;
}
function resumen(ls) {
  let ha = 0, c = 0, g = 0, gok = true; for (const l of ls) { const r = calc(l); ha += r.ha; c += r.costo; if (r.gan == null) gok = false; else g += r.gan; }
  return `<div class="kpis"><div class="kpi"><span>Hectáreas</span><b>${f0.format(ha)}</b></div><div class="kpi"><span>Costo total</span><b>${usd(c)}</b></div><div class="kpi"><span>Costo por ha</span><b>${usd(ha ? c / ha : 0)}</b></div><div class="kpi"><span>Ganancia estimada${gok ? '' : ' *'}</span><b class="${g < 0 ? 'neg' : 'pos'}">${ls.length ? usd(g) : '—'}</b></div></div>${gok ? '' : '<p class="mute">* Hay lotes sin precio o sin rinde esperado; no suman a la ganancia.</p>'}`;
}
function inicio(camps) {
  const cs = Object.values(S.campos).sort((a, b) => String(a.nombre).localeCompare(b.nombre, 'es'));
  return `<label for="camp">Campaña</label><select id="camp">${camps.map(c => `<option ${c === camp ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select>
  ${resumen(lotesCamp())}
  ${cs.length ? cs.map(c => {
    const ls = lotesCamp(c.id); const ok = ls.filter(l => { const r = calc(l); return r.gan != null && r.gan >= 0; }).length; const comp = (c.miembros || []).length > 1;
    return `<button class="row" data-go="campo" data-id="${esc(c.id)}"><span class="t"><b>${esc(c.nombre)}</b><small>${esc(c.ubic || '')}${c.ubic ? ' · ' : ''}${f0.format(n(c.sup))} ha · ${ls.length} lote${ls.length === 1 ? '' : 's'} en ${esc(camp)}${comp ? ' · compartido' : ''}</small></span><span class="num"><small>${ok}/${ls.length} cubren costos</small></span></button>`;
  }).join('')
    : `<div class="empty"><p>Todavía no tenés campos. Si alguien te compartió uno, va a aparecer acá.</p><div class="bar" style="justify-content:center"><button class="pri" data-act="nuevoCampo">Agregar campo</button><button data-act="ejemplo">Ver con datos de ejemplo</button></div></div>`}
  <div class="bar"><button data-act="nuevoCampo">+ Campo</button></div>
  <div class="card"><h3>Respaldo</h3><p class="mute">Los datos quedan en el teléfono y se suben solos cuando hay señal. Además podés bajar una copia en un archivo.</p><div class="bar"><button data-act="exportar">Bajar copia</button><button data-act="importar">Cargar copia</button></div><p id="expmsg" class="mute"></p></div>`;
}
function campo(c) {
  const ls = lotesCamp(c.id);
  return `<p class="mute">${esc(c.ubic || 'Sin ubicación')} · ${f0.format(n(c.sup))} ha totales · Campaña ${esc(camp)}</p>${resumen(ls)}${campoGraf(ls)}
  ${ls.length ? ls.map(l => {
    const r = calc(l); const cls = r.gan == null ? '' : r.gan >= 0 ? 'ok' : 'bad';
    return `<button class="row" data-go="lote" data-id="${esc(l.id)}"><span class="dot ${cls}"></span><span class="t"><b>${esc(l.nombre)}</b><small>${esc(l.cultivo)} · ${f1.format(r.ha)} ha · ${usd(r.cha)}/ha</small></span><span class="num"><small>Indif. ${r.ri != null ? f2.format(r.ri) + ' t/ha' : 'sin precio'}</small><br><b class="${r.gan == null ? '' : r.gan < 0 ? 'neg' : 'pos'}">${r.gan == null ? '—' : usd(r.gan)}</b></span></button>`;
  }).join('') : `<div class="empty">No hay lotes en la campaña ${esc(camp)}.</div>`}
  <div class="bar"><button class="pri" data-act="nuevoLote">+ Lote</button><button data-go="precios" data-id="${esc(c.id)}">Precios y gastos</button><button data-go="compartir" data-id="${esc(c.id)}">Compartir</button><button data-act="editCampo">Editar campo</button></div>`;
}
function campoGraf(ls) {
  if (!ls.length) return '';
  let ha = 0, costo = 0, ing = 0, cIng = 0, falt = 0; const porTipo = {};
  for (const l of ls) {
    const r = calc(l); ha += r.ha; costo += r.costo;
    for (const [t, v] of Object.entries(r.porTipo)) porTipo[t] = (porTipo[t] || 0) + v;
    if (r.p && r.p.neto > 0 && r.rinde) { ing += r.rinde * r.p.neto * r.ha; cIng += r.costo; } else falt++;
  }
  const tipos = Object.entries(porTipo).sort((a, b) => b[1] - a[1]); const tot = costo || 1; const H = ha || 1;
  const ok = ing >= cIng; const max = Math.max(ing, cIng, 1) * 1.15; const pct = v => Math.min(100, v / max * 100);
  const gauge = ing ? `<div class="gauge" role="img" aria-label="Ingreso neto ${usd(ing / H)} por ha contra costo ${usd(cIng / H)} por ha">
     <div class="fill ${ok ? '' : 'bad'}" style="width:${pct(ing)}%"></div><div class="mk" style="left:${pct(cIng)}%"></div>
     <span class="lb lt" style="left:${Math.min(80, Math.max(20, pct(cIng)))}%">Costo <b>${usd(cIng / H)}/ha</b></span>
     <span class="lb lbot" style="left:${Math.min(80, Math.max(20, pct(ing)))}%">Ingreso neto <b>${usd(ing / H)}/ha</b></span></div>
     ${falt ? `<p class="mute">No entran en la barra ${falt} lote${falt === 1 ? '' : 's'} sin precio o sin rinde esperado.</p>` : ''}` : '<p class="warn">Cargá precios y rindes esperados para comparar ingreso contra costo.</p>';
  return `<div class="card"><h3>Todo el campo en dólares</h3><p class="mute">Ingreso neto esperado de todos los lotes contra lo que cuestan, por hectárea.</p>${gauge}
  ${tipos.length ? `<h3 style="margin-top:28px">En qué se va el costo</h3><div class="mix">${tipos.map(([t, v]) => `<span style="width:${v / tot * 100}%;background:${TCOL[t] || '#999'}" title="${esc(t)}"></span>`).join('')}</div>
   <table><thead><tr><th>Rubro</th><th class="num">USD/ha</th><th class="num">USD total</th><th class="num">%</th></tr></thead><tbody>${tipos.map(([t, v]) => `<tr><td><span class="dot" style="display:inline-block;width:10px;height:10px;background:${TCOL[t] || '#999'}"></span> ${esc(t)}</td><td class="num">${f0.format(v / H)}</td><td class="num">${f0.format(v)}</td><td class="num">${f0.format(v / tot * 100)}%</td></tr>`).join('')}
   <tr><td><b>Total</b></td><td class="num"><b>${f0.format(costo / H)}</b></td><td class="num"><b>${f0.format(costo)}</b></td><td></td></tr></tbody></table>` : ''}</div>
  <h2 style="font-size:26px;margin-top:20px">Lotes</h2>`;
}
function lote(l) {
  const r0 = calc(l); const p0 = r0.p; const ha = r0.ha;
  return `<p class="mute">${esc(l.cultivo)} · ${f1.format(ha)} ha · Campaña ${esc(l.campana)} · ${esc(S.campos[l.campo]?.nombre || '')}</p>
  <div class="card"><div id="res">${loteRes(l)}</div>
  ${p0 ? `<details class="sim"><summary style="min-height:44px;cursor:pointer;padding-top:10px"><b>Simulador</b> <span class="mute">mové el precio o el rinde</span></summary>
    <label for="sp">Precio del cereal</label><input type="range" id="sp" min="${Math.round(p0.pr * .5)}" max="${Math.round(p0.pr * 1.5)}" step="1" value="${Math.round(p0.pr)}"><div class="simv"><span id="spv">US$ ${f0.format(p0.pr)}/t</span><span class="mute">cargado: ${f0.format(p0.pr)}</span></div>
    <label for="sr">Rinde</label><input type="range" id="sr" min="0" max="${Math.max(2, (r0.rinde || r0.ri || 3) * 2).toFixed(1)}" step="0.05" value="${(r0.rinde || 0).toFixed(2)}"><div class="simv"><span id="srv">${f2.format(r0.rinde || 0)} t/ha</span><span class="mute">cargado: ${f2.format(r0.rinde || 0)}</span></div>
    <div class="bar"><button data-act="simReset">Volver a los valores cargados</button></div></details>` : ''}</div>
  <h2 style="font-size:26px;margin-top:20px">Labores</h2>
  ${r0.labs.length ? r0.labs.slice().reverse().map(w => { const c = costoLabor(w, ha); const v = c.total; const its = Array.isArray(w.items) ? w.items : []; return `<button class="row" data-act="editLabor" data-id="${esc(w.id)}"><span class="dot" style="background:${TCOL[w.tipo] || '#999'}"></span><span class="t"><b>${esc(w.tipo)}${w.desc ? ' · ' + esc(w.desc) : ''}</b><small>${fecha(w.fecha)} · ${esc(w.quien || 'Propio')}${w.notas ? ' · ' + esc(w.notas) : ''}</small>${its.length ? `<small class="its">${its.map(it => esc((it.nombre || it.clase) + ' ' + usd(it.modo === 'ha' ? n(it.monto) * ha : n(it.monto)))).join(' · ')}</small>` : ''}</span><span class="num"><b>${usd(v)}</b><br><small>${usd(v / (ha || 1))}/ha</small></span></button>`; }).join('') : '<p class="empty">Sin labores cargadas.</p>'}
  <div class="bar"><button data-act="editLote">Editar lote</button></div>`;
}
function loteRes(l) {
  const r = sim ? calc(l, sim) : calc(l); const ha = r.ha;
  const max = Math.max(r.rinde || 0, r.ri || 0, 1) * 1.25; const pct = v => Math.min(100, v / max * 100);
  const ok = r.gan != null && r.gan >= 0;
  let g = '';
  if (!r.p) g = `<p class="warn">Falta el precio de ${esc(l.cultivo)}. <button data-go="precios" data-id="${esc(l.campo)}">Cargar precio</button></p>`;
  else if (r.p.neto <= 0) g = `<p class="warn">Los gastos de comercialización superan el precio: revisá Precios y gastos.</p>`;
  else g = `<div class="gauge" role="img" aria-label="Rinde ${f2.format(r.rinde || 0)} t/ha contra indiferencia ${f2.format(r.ri)} t/ha">
     <div class="fill ${ok ? '' : 'bad'}" style="width:${pct(r.rinde || 0)}%"></div><div class="mk" style="left:${pct(r.ri)}%"></div>
     <span class="lb lt" style="left:${Math.min(80, Math.max(20, pct(r.ri)))}%">Indiferencia <b>${f2.format(r.ri)} t/ha</b></span>
     <span class="lb lbot" style="left:${Math.min(80, Math.max(20, pct(r.rinde || 0)))}%">Rinde ${r.real && !sim ? 'real' : 'esperado'} <b>${r.rinde ? f2.format(r.rinde) + ' t/ha' : 'sin cargar'}</b></span></div>`;
  const kg = v => r.p && r.p.neto > 0 ? f0.format(v / r.p.neto * 1000) + ' kg' : '—';
  const tipos = Object.entries(r.porTipo).sort((a, b) => b[1] - a[1]); const tot = r.costo || 1;
  return `<div class="hero"><div><span class="mute">Rendimiento de indiferencia</span><div class="big">${r.ri != null ? f2.format(r.ri) + ' t/ha' : '—'}</div><small class="mute">${r.ri != null ? f1.format(r.ri * 10) + ' qq/ha' : ''}</small></div>
  <div><span class="mute">Ganancia estimada</span><div class="big ${r.gan == null ? '' : ok ? 'pos' : 'neg'}">${r.gan == null ? '—' : usd(r.gan)}</div><small class="mute">${r.gan == null ? 'Cargá el rinde esperado' : usd(r.gan / (ha || 1)) + ' por ha'}</small></div></div>${g}
  <div class="kpis"><div class="kpi"><span>Costo total</span><b>${usd(r.costo)}</b></div><div class="kpi"><span>Costo por ha</span><b>${usd(r.cha)}</b></div><div class="kpi"><span>Precio neto</span><b>${r.p ? usd(r.p.neto) + '/t' : '—'}</b></div>${r.ins || r.mo ? `<div class="kpi"><span>Insumos por ha</span><b>${usd(r.ins / (ha || 1))}</b></div><div class="kpi"><span>Mano de obra por ha</span><b>${usd(r.mo / (ha || 1))}</b></div>` : ''}</div>
  ${tipos.length ? `<h3 style="margin-top:28px">En qué se va el costo</h3><div class="mix">${tipos.map(([t, v]) => `<span style="width:${v / tot * 100}%;background:${TCOL[t] || '#999'}" title="${esc(t)}"></span>`).join('')}</div>
   <table><thead><tr><th>Rubro</th><th class="num">USD/ha</th><th class="num">Grano/ha</th><th class="num">%</th></tr></thead><tbody>${tipos.map(([t, v]) => `<tr><td><span class="dot" style="display:inline-block;width:10px;height:10px;background:${TCOL[t] || '#999'}"></span> ${esc(t)}</td><td class="num">${f0.format(v / (ha || 1))}</td><td class="num">${kg(v / (ha || 1))}</td><td class="num">${f0.format(v / tot * 100)}%</td></tr>`).join('')}
   <tr><td><b>Total</b></td><td class="num"><b>${f0.format(r.cha)}</b></td><td class="num"><b>${kg(r.cha)}</b></td><td></td></tr></tbody></table><p class="mute">Los kilos se calculan con el precio neto, así el total coincide con el rendimiento de indiferencia.</p>` : ''}`;
}
function precios(c) {
  const P = c.precios || {};
  return `<p class="mute">Precio del día en dólares por tonelada y gastos de comercialización de cada cultivo para este campo. Quien comparte el campo ve los mismos precios.</p>
  ${CULT.concat(Object.keys(P).filter(k => !CULT.includes(k))).map(k => {
    const p = P[k] || {}; const q = precio(c.id, k);
    return `<button class="row" data-act="editPrecio" data-id="${esc(k)}"><span class="t"><b>${esc(k)}</b><small>${q ? `Flete ${usd(n(p.flete))}/t · Comisión ${f1.format(n(p.com))}% · Otros ${usd(n(p.otros))}/t` : 'Sin precio cargado'}</small></span><span class="num">${q ? `<b>${usd(q.pr)}/t</b><br><small>neto ${usd(q.neto)}</small>` : ''}</span></button>`;
  }).join('')}`;
}
function compartir(c) {
  const mine = me.email.toLowerCase(); const M = c.miembros || [];
  return `<p class="mute">Las personas de esta lista ven y cargan los datos de este campo desde su teléfono. Entran con ese correo (con Google o con contraseña).</p>
  ${M.map(e => `<div class="chip"><span>${esc(e)}${e === mine ? ' <small class="mute">(vos)</small>' : ''}</span>${e !== mine ? `<button class="dang" data-act="quitar" data-id="${esc(e)}">Quitar</button>` : ''}</div>`).join('')}
  <form id="share" class="card"><label for="sh_e">Agregar a alguien por correo</label><input id="sh_e" type="email" placeholder="nombre@gmail.com" required><div class="bar"><button class="pri" type="submit">Dar acceso</button></div><p id="msg" class="neg" role="alert"></p></form>
  <p class="mute">Para que la otra persona instale la app, mandale este enlace: <b>${esc(location.origin + location.pathname)}</b></p>
  <div class="bar"><button data-act="copiarLink">Copiar enlace</button></div>`;
}

// ---------- formularios ----------
let onSave = null, onDel = null;
function sheet(title, fields, save, delFn) {
  const F = $('#frm'); onSave = save; onDel = delFn; closeCalc(); delete F.dataset.items;
  F.innerHTML = `<h2 style="font-size:26px">${esc(title)}</h2>` + fields.map(f => {
    if (f.seg) return `<label>${esc(f.label)}</label><div class="seg" role="radiogroup">${f.seg.map(([v, t]) => `<label><input type="radio" name="${f.k}" value="${esc(v)}" ${String(f.v) === v ? 'checked' : ''}><span>${esc(t)}</span></label>`).join('')}</div>`;
    const id = 'f_' + f.k; const lab = `<label for="${id}">${esc(f.label)}</label>`;
    if (f.opts) return lab + `<select id="${id}" name="${f.k}">${f.opts.map(o => { const [v, t] = Array.isArray(o) ? o : [o, o]; return `<option value="${esc(v)}" ${String(f.v) === String(v) ? 'selected' : ''}>${esc(t)}</option>`; }).join('')}</select>`;
    if (f.area) return lab + `<textarea id="${id}" name="${f.k}" rows="2">${esc(f.v)}</textarea>`;
    if (f.type === 'number') return lab + calcField(id, f.k, f.v, f.ph, f.req);
    return lab + `<input id="${id}" name="${f.k}" type="${f.type || 'text'}" value="${esc(f.v ?? '')}" placeholder="${esc(f.ph || '')}" ${f.req ? 'required' : ''}>`;
  }).join('') + `<p id="ferr" class="neg" role="alert"></p><div class="bar"><button class="pri" type="submit">Guardar</button><button type="button" data-act="cerrar">Cancelar</button>${delFn ? '<button type="button" class="dang" data-act="borrar">Borrar</button>' : ''}</div>`;
  $('#sheet').classList.add('on'); setTimeout(() => F.querySelector('input,select')?.focus(), 50);
}
const close = () => { closeCalc(); $('#sheet').classList.remove('on'); delete $('#frm').dataset.items; };
$('#frm').addEventListener('submit', e => {
  e.preventDefault(); const F = e.target; const o = {};
  for (const el of F.elements) { if (!el.name || el.closest('#items')) continue; if (el.type === 'radio') { if (el.checked) o[el.name] = el.value; } else o[el.name] = el.value.trim(); }
  for (const el of F.querySelectorAll('[required]')) if (!el.value.trim()) { $('#ferr').textContent = 'Completá: ' + (F.querySelector(`label[for="${el.id}"]`)?.textContent || 'un dato'); el.focus(); return; }
  for (const el of F.querySelectorAll('input.calc[name]')) { if (el.closest('#items')) continue; const r = evalExpr(el.value); if (r === null) { $('#ferr').textContent = 'Revisá la cuenta: ' + el.value; el.focus(); return; } o[el.name] = r === '' ? '' : String(r); }
  if (F.dataset.items) { const it = leerItems(F); if (it === null) return; o.items = it; }
  onSave(o); close(); sim = null; render();
});
$('#sheet').addEventListener('click', e => { if (e.target.id === 'sheet') close(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape') close(); });

let itemN = 0;
function itemHtml(it) {
  const k = 'it' + (itemN++);
  return `<div class="item card" style="padding:12px"><div class="two"><div><label for="${k}c">Tipo</label><select id="${k}c" name="i_clase">${CLASES.map(c => `<option ${c === it.clase ? 'selected' : ''}>${c}</option>`).join('')}</select></div><div><label for="${k}n">Producto o trabajo</label><input id="${k}n" name="i_nombre" value="${esc(it.nombre)}" placeholder="${it.clase === 'Mano de obra' ? 'Ej. Sembradora contratista' : 'Ej. Semilla DM 46'}"></div></div>
  <div class="seg" role="radiogroup" style="margin-top:10px">${[['ha', 'Por hectárea'], ['total', 'Total del lote']].map(([v, t]) => `<label><input type="radio" name="${k}m" data-i="modo" value="${v}" ${(it.modo || 'ha') === v ? 'checked' : ''}><span>${t}</span></label>`).join('')}</div>
  <label for="${k}v">Importe en US$</label>${calcField(k + 'v', 'i_monto', it.expr || it.monto, 'Ej. 12x85')}
  <div class="bar" style="margin:8px 0 0"><button type="button" class="dang" data-act="delItem">Quitar</button></div></div>`;
}
function leerItems(F) {
  const out = [];
  for (const d of F.querySelectorAll('#items .item')) {
    const nombre = d.querySelector('[name=i_nombre]').value.trim(); const raw = d.querySelector('[name=i_monto]').value.trim();
    if (!nombre && !raw) continue;
    const v = evalExpr(raw); if (v === null || v === '') { $('#ferr').textContent = 'Revisá el importe de ' + (nombre || 'un renglón'); d.querySelector('[name=i_monto]').focus(); return null; }
    const it = { clase: d.querySelector('[name=i_clase]').value, nombre, modo: d.querySelector('[data-i=modo]:checked')?.value || 'ha', monto: String(v) };
    if (esExpr(raw)) it.expr = raw; out.push(it);
  }
  if (!out.length) { $('#ferr').textContent = 'Cargá al menos un insumo o una mano de obra.'; return null; }
  return out;
}
function totItems() {
  const t = $('#itot'); if (!t) return; const l = S.lotes[view.id]; const ha = n(l?.ha);
  let tot = 0; for (const d of document.querySelectorAll('#items .item')) { const v = evalExpr(d.querySelector('[name=i_monto]').value) || 0; tot += d.querySelector('[data-i=modo]:checked')?.value === 'ha' ? v * ha : v; }
  t.textContent = 'Total de la labor: ' + usd(tot) + (ha ? ' · ' + usd(tot / ha) + ' por ha' : '');
}
// Campo numérico con calculadora
function calcField(id, name, v, ph, req) {
  return `<div class="cf"><input id="${id}" name="${name}" class="calc" type="text" inputmode="decimal" autocomplete="off" value="${esc(v ?? '')}" placeholder="${esc(ph || '')}" ${req ? 'required' : ''}><button type="button" class="cbtn" data-act="calcOpen" data-id="${id}" aria-label="Abrir calculadora">Calc</button></div><small class="cres" data-for="${id}"></small>`;
}
let calcEl = null;
function calcKey(k) {
  if (!calcEl) return; let v = calcEl.value;
  if (k === 'C') v = ''; else if (k === '←') v = v.slice(0, -1); else if (k === '=') { const r = evalExpr(v); if (r !== null) v = String(r).replace('.', ','); } else if (k === 'ok') { const r = evalExpr(v); if (r !== null && r !== '') v = String(r).replace('.', ','); const el = calcEl; el.value = v; closeCalc(); el.dispatchEvent(new Event('input', { bubbles: true })); return; } else v += k;
  calcEl.value = v; calcEl.dispatchEvent(new Event('input', { bubbles: true }));
}
function closeCalc() { $('#kpad')?.remove(); if (calcEl) calcEl.removeAttribute('inputmode'), calcEl.setAttribute('inputmode', 'decimal'); calcEl = null; }
function openCalc(id) {
  closeCalc(); calcEl = document.getElementById(id); if (!calcEl) return; calcEl.setAttribute('inputmode', 'none'); calcEl.blur();
  const keys = ['7', '8', '9', '÷', '4', '5', '6', '×', '1', '2', '3', '−', '0', ',', '←', '+', 'C', '(', ')', '='];
  calcEl.closest('.cf').nextElementSibling.insertAdjacentHTML('afterend', `<div id="kpad" class="kpad">${keys.map(k => `<button type="button" data-act="kp" data-id="${k}" class="${'÷×−+='.includes(k) ? 'op' : ''}">${k}</button>`).join('')}<button type="button" class="pri" data-act="kp" data-id="ok" style="grid-column:span 4">Listo</button></div>`);
}
const A = {
  google: async () => { try { await signInWithPopup(auth, new GoogleAuthProvider(), browserPopupRedirectResolver); } catch (e) { alertBox(authMsg(e)); } },
  nuevoCampo: () => A.editCampo(null, {}),
  editCampo: (_, c) => {
    c = c && !(c instanceof Element) ? c : S.campos[view.id];
    sheet(c.id ? 'Editar campo' : 'Nuevo campo', [{ k: 'nombre', label: 'Nombre', v: c.nombre, req: 1 }, { k: 'ubic', label: 'Ubicación', v: c.ubic, ph: 'Partido o paraje' }, { k: 'sup', label: 'Superficie total (ha)', type: 'number', v: c.sup }],
      o => {
        const otro = Object.values(S.campos).find(x => x.precios);
        const x = Object.assign({ miembros: [me.email.toLowerCase()], precios: otro ? clean(otro.precios) : {} }, c, o, { id: c.id || uid() }); put('campos', x); if (!c.id) view = { v: 'campo', id: x.id };
      },
      c.id && (() => { for (const l of Object.values(S.lotes).filter(l => l.campo === c.id)) A._delLote(l.id); del('campos', c.id); view = { v: 'inicio' }; }));
  },
  nuevoLote: () => A.editLote(null, { campo: view.id, campana: camp, cultivo: 'Soja' }),
  editLote: (_, l) => {
    l = l && !(l instanceof Element) ? l : S.lotes[view.id];
    sheet(l.id ? 'Editar lote' : 'Nuevo lote', [{ k: 'nombre', label: 'Número o nombre', v: l.nombre, req: 1 }, { k: 'ha', label: 'Hectáreas', type: 'number', v: l.ha, req: 1 }, { k: 'campana', label: 'Campaña', v: l.campana, ph: '2026/27' }, { k: 'cultivo', label: 'Cultivo', v: l.cultivo, opts: CULT }, { k: 'rindeEsp', label: 'Rinde esperado (t/ha)', type: 'number', v: l.rindeEsp, ph: 'Ej. 3,2' }, { k: 'rindeReal', label: 'Rinde real de cosecha (t/ha, opcional)', type: 'number', v: l.rindeReal }],
      o => { const x = Object.assign({}, l, o, { id: l.id || uid() }); put('lotes', x); camp = x.campana || camp; if (!l.id) view = { v: 'lote', id: x.id }; },
      l.id && (() => { A._delLote(l.id); view = { v: 'campo', id: l.campo }; }));
  },
  _delLote: id => { for (const w of Object.values(S.labores).filter(w => w.lote === id)) del('labores', w.id); del('lotes', id); },
  nuevaLabor: () => A.editLabor(null, { lote: view.id, campo: S.lotes[view.id].campo, fecha: hoy(), tipo: 'Siembra', modo: 'ha', quien: 'Propio' }),
  editLabor: (id, w) => {
    w = w && !(w instanceof Element) ? w : S.labores[id];
    const its = Array.isArray(w.items) && w.items.length ? w.items : w.id ? [{ clase: 'Insumo', nombre: w.desc || '', modo: w.modo || 'ha', monto: w.monto }] : [{ clase: 'Insumo', nombre: '', modo: 'ha', monto: '' }, { clase: 'Mano de obra', nombre: '', modo: 'ha', monto: '' }];
    sheet(w.id ? 'Editar labor' : 'Cargar labor', [{ k: 'tipo', label: 'Tipo', v: w.tipo, opts: TIPOS }, { k: 'fecha', label: 'Fecha', type: 'date', v: w.fecha, req: 1 }, { k: 'desc', label: 'Descripción', v: w.desc, ph: 'Ej. Siembra soja 1ra' }, { k: 'quien', label: 'Quién la hizo', v: w.quien, seg: [['Propio', 'Propio'], ['Contratista', 'Contratista']] }, { k: 'notas', label: 'Notas', v: w.notas, area: 1 }],
      o => { const x = Object.assign({}, w, o, { id: w.id || uid() }); delete x.modo; delete x.monto; put('labores', x); }, w.id && (() => del('labores', w.id)));
    const F = $('#frm'); F.dataset.items = '1';
    F.querySelector('[name=notas]').closest('textarea').insertAdjacentHTML('afterend', `<h3 style="margin-top:18px">Insumos y mano de obra</h3><p class="mute">Cada renglón puede ir por hectárea o por el total del lote. En el importe podés hacer cuentas, por ejemplo 12x85 (12 bolsas a 85 dólares).</p><div id="items">${its.map(itemHtml).join('')}</div><div class="bar"><button type="button" data-act="addItem" data-id="Insumo">+ Insumo</button><button type="button" data-act="addItem" data-id="Mano de obra">+ Mano de obra</button></div><p class="mute" id="itot"></p>`);
    totItems();
  },
  addItem: c => { $('#items').insertAdjacentHTML('beforeend', itemHtml({ clase: c, nombre: '', modo: 'ha', monto: '' })); totItems(); $('#items .item:last-child input[name=i_nombre]').focus(); },
  delItem: (_, t) => { t.closest('.item').remove(); totItems(); },
  kp: (k, t) => calcKey(k),
  editPrecio: k => {
    const c = S.campos[view.id]; const p = (c.precios || {})[k] || {};
    sheet('Precio de ' + k, [{ k: 'precio', label: 'Precio del día (US$/t)', type: 'number', v: p.precio }, { k: 'flete', label: 'Flete (US$/t)', type: 'number', v: p.flete }, { k: 'com', label: 'Comisiones (% del precio)', type: 'number', v: p.com }, { k: 'otros', label: 'Secada y otros gastos (US$/t)', type: 'number', v: p.otros }],
      o => put('campos', { ...c, precios: { ...(c.precios || {}), [k]: o } }));
  },
  quitar: e => { const c = S.campos[view.id]; put('campos', { ...c, miembros: (c.miembros || []).filter(x => x !== e) }); render(); },
  copiarLink: async () => { try { await navigator.clipboard.writeText(location.origin + location.pathname); alertBox('Enlace copiado.'); } catch (_) { alertBox('No se pudo copiar; copialo a mano.'); } },
  cerrar: close,
  calcOpen: id => openCalc(id),
  borrar: () => { const b = $('#frm [data-act=borrar]'); if (b.dataset.sure) { onDel(); close(); render(); } else { b.dataset.sure = 1; b.textContent = 'Tocá de nuevo para borrar'; } },
  simReset: () => { sim = null; const y = scrollY; render(); scrollTo(0, y); },
  exportar: () => {
    const txt = JSON.stringify({ app: 'lotes', v: 2, fecha: hoy(), S: { campos: S.campos, lotes: S.lotes, labores: S.labores } }, null, 1);
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([txt], { type: 'application/json' })); a.download = 'lotes-respaldo-' + hoy() + '.json'; document.body.appendChild(a); a.click(); a.remove();
    $('#expmsg').textContent = 'Copia descargada.';
  },
  importar: () => $('#imp').click(),
  ejemplo: () => {
    const c = { id: uid(), nombre: 'Campo de ejemplo', ubic: 'Ejemplo', sup: '420', miembros: [me.email.toLowerCase()], precios: { Soja: { precio: '310', flete: '18', com: '2', otros: '3' }, 'Maíz': { precio: '185', flete: '18', com: '2', otros: '9' } } }; put('campos', c);
    const L = [['Lote 1', 'Soja', '120', '3.4'], ['Lote 2', 'Maíz', '95', '8.5'], ['Lote 3', 'Soja', '80', '2.4']].map(([nm, cu, ha, re]) => { const l = { id: uid(), nombre: nm, campo: c.id, ha, campana: camp, cultivo: cu, rindeEsp: re }; put('lotes', l); return l; });
    const W = { Soja: [['Alquiler', 160], ['Semilla', 65], ['Siembra', 55], ['Fumigación', 70], ['Cosecha', 60]], 'Maíz': [['Alquiler', 160], ['Semilla', 150], ['Siembra', 55], ['Fertilización', 140], ['Fumigación', 55], ['Cosecha', 85]] };
    for (const l of L) W[l.cultivo].forEach(([t, m], i) => put('labores', { id: uid(), campo: c.id, lote: l.id, tipo: t, fecha: camp.slice(0, 4) + '-' + String(9 + Math.min(i, 3)).padStart(2, '0') + '-15', modo: 'ha', monto: String(m), quien: 'Contratista', desc: 'Ejemplo' }));
    render();
  },
};
// Importa copias de esta app y del prototipo web (v1, con precios globales)
$('#imp').onchange = async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return; const m = $('#expmsg');
  try {
    const j = JSON.parse(await f.text()); if (j.app !== 'lotes' || !j.S) throw 0;
    const email = me.email.toLowerCase(); const globP = j.S.cfg?.precios || {};
    for (const c of Object.values(j.S.campos || {})) { if (!c || typeof c.id !== 'string') continue; const mi = Array.isArray(c.miembros) ? c.miembros : []; put('campos', { ...c, precios: c.precios || clean(globP), miembros: mi.includes(email) ? mi : [...mi, email] }); }
    for (const k of ['lotes', 'labores']) for (const o of Object.values(j.S[k] || {})) {
      if (!o || typeof o.id !== 'string') continue;
      const campoId = o.campo || j.S.lotes?.[o.lote]?.campo; if (!campoId || !S.campos[campoId]) continue;
      put(k, { ...o, campo: campoId });
    }
    render(); $('#expmsg').textContent = 'Copia cargada.';
  } catch (_) { m.textContent = 'Ese archivo no es una copia de esta app.'; }
};

document.addEventListener('click', e => {
  const t = e.target.closest('[data-go],[data-act]'); if (!t) return;
  if (t.dataset.go) { go({ v: t.dataset.go, id: t.dataset.id }); return; }
  const f = A[t.dataset.act]; if (f) f(t.dataset.id, t);
});
document.addEventListener('change', e => { if (e.target.dataset?.i === 'modo') totItems(); if (e.target.id === 'camp') { camp = e.target.value; try { localStorage.setItem('camp', camp); } catch (_) { } render(); } });
document.addEventListener('input', e => {
  if (e.target.classList?.contains('calc')) { const r = evalExpr(e.target.value); const c = document.querySelector(`.cres[data-for="${e.target.id}"]`); if (c) c.textContent = esExpr(e.target.value) ? (r === null || r === '' ? 'Cuenta incompleta' : '= ' + f2.format(r)) : ''; totItems(); }
  if (e.target.dataset?.i === 'modo') totItems();
  if (e.target.id === 'sp' || e.target.id === 'sr') {
    const l = S.lotes[view.id]; sim = { precio: n($('#sp').value), rinde: n($('#sr').value) };
    $('#spv').textContent = 'US$ ' + f0.format(sim.precio) + '/t'; $('#srv').textContent = f2.format(sim.rinde) + ' t/ha'; $('#res').innerHTML = loteRes(l);
  }
});
document.addEventListener('submit', async e => {
  if (e.target.id === 'lg') {
    e.preventDefault(); const em = $('#lg_e').value.trim(), pw = $('#lg_p').value; const up = e.submitter?.name === 'up';
    try { if (up) await createUserWithEmailAndPassword(auth, em, pw); else await signInWithEmailAndPassword(auth, em, pw); } catch (x) { alertBox(authMsg(x)); }
  }
  if (e.target.id === 'share') {
    e.preventDefault(); const em = $('#sh_e').value.trim().toLowerCase(); if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(em)) { alertBox('Revisá el correo.'); return; }
    const c = S.campos[view.id]; const M = c.miembros || []; if (!M.includes(em)) put('campos', { ...c, miembros: [...M, em] }); render();
  }
});
function authMsg(e) {
  const c = e?.code || '';
  if (c.includes('invalid-credential') || c.includes('wrong-password') || c.includes('user-not-found')) return 'Correo o contraseña incorrectos.';
  if (c.includes('email-already-in-use')) return 'Ese correo ya tiene cuenta: tocá Ingresar.';
  if (c.includes('weak-password')) return 'La contraseña tiene que tener al menos 6 caracteres.';
  if (c.includes('popup')) return 'No se abrió la ventana de Google. Probá de nuevo o entrá con correo y contraseña.';
  if (c.includes('network')) return 'Hace falta señal para entrar la primera vez.';
  if (c.includes('operation-not-allowed')) return 'Esta forma de ingreso no está activada en Firebase.';
  return 'No se pudo entrar (' + c + ').';
}
$('#menu').onclick = () => sheet('Cuenta', [], () => { }, null) || ($('#frm h2').insertAdjacentHTML('afterend', `<p>${esc(me.email)}</p><div class="bar"><button type="button" class="dang" id="salir">Salir</button></div>`), $('#salir').onclick = async () => { close(); stopData(); await signOut(auth); });

// ---------- arranque ----------
// Con señal débil el teléfono "tiene internet" pero los pedidos quedan colgados. Al abrir, Firebase renueva el
// token y revisa la cuenta guardada, y espera hasta 30 s cada cosa antes de dejar entrar. Mientras la app abre,
// cortamos esos dos pedidos a los pocos segundos: Firebase lo toma como "sin red", entra con la cuenta guardada
// y reintenta solo cuando vuelve la señal. Ya adentro, los pedidos siguen sin límite.
{
  const f0 = self.fetch.bind(self);
  self.fetch = (input, init = {}) => {
    const url = String(input && input.url || input);
    const ms = authKnown ? 0 : url.includes('/v1/accounts:lookup') ? 3000 : url.includes('securetoken.googleapis.com/v1/token') ? 3000 : 0;
    if (!ms || init.signal) return f0(input, init);
    const c = new AbortController(), t = setTimeout(() => c.abort(), ms);
    return f0(input, { ...init, signal: c.signal }).finally(() => clearTimeout(t));
  };
}
if (cfg && cfg.apiKey) {
  const app = initializeApp(cfg);
  // Sesión guardada en el teléfono. Sin el "popupRedirectResolver" al arrancar, Firebase no intenta cargar
  // la ventana de Google (que necesita señal) antes de devolver el usuario guardado.
  auth = initializeAuth(app, { persistence: [indexedDBLocalPersistence, browserLocalPersistence] });
  fs = initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) });
  onAuthStateChanged(auth, u => {
    authKnown = true; stopData(); me = u;
    try { if (u) localStorage.setItem('lastUser', u.email || u.uid); else localStorage.removeItem('lastUser'); } catch (_) { }
    if (u) startData(); render(); setStatus();
  });
}
render();
if ('serviceWorker' in navigator) addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => { }));
