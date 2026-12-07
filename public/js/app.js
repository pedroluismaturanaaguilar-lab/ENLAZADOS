const API = '/api';

async function solicitarLlamadaChat(otroId, tipo) {
  const r = await emitirAck('chat:llamada:iniciar', { otroId, tipo });
  if (r.error) { mostrarToast('Llamada', r.error); return; }
  llamadaChatActual = { id:r.llamadaId, otroId, tipo, soyEmisor:true };
  mostrarVentanaLlamadaChat(tipo, 'Llamando…');
  const estado = document.getElementById('chat-llamada-estado'); if (estado) estado.textContent = 'Esperando que responda…';
}

function mostrarVentanaLlamadaChat(tipo, nombre) {
  document.getElementById('modal-llamada-chat')?.remove();
  const modal = document.createElement('div'); modal.id = 'modal-llamada-chat'; modal.className = 'modal-fondo';
  modal.innerHTML = `<div class="modal-caja chat-llamada-modal"><h2>${tipo === 'video' ? '🎥 Videollamada' : '📞 Llamada de voz'}</h2><p id="chat-llamada-estado">${esc(nombre)}</p><video id="chat-video-remoto" autoplay playsinline ${tipo === 'voz' ? 'hidden' : ''}></video><audio id="chat-audio-remoto" autoplay></audio><video id="chat-video-local" autoplay muted playsinline ${tipo === 'voz' ? 'hidden' : ''}></video><button type="button" class="btn-mini peligro" id="chat-llamada-colgar">🔴 Colgar</button></div>`;
  document.body.appendChild(modal);
  modal.querySelector('#chat-llamada-colgar').addEventListener('click', () => finalizarLlamadaChat(true));
}

async function aceptarLlamadaChat(llamada) {
  const r = await emitirAck('chat:llamada:responder', { llamadaId:llamada.llamadaId, accion:'aceptar' });
  if (r.error) { mostrarToast('Llamada', r.error); return; }
  llamadaChatActual = { id:llamada.llamadaId, otroId:llamada.de, tipo:llamada.tipo, soyEmisor:false };
  mostrarVentanaLlamadaChat(llamada.tipo, `En llamada con ${llamada.nombre}`);
  await prepararMediosLlamadaChat(false);
}

async function prepararMediosLlamadaChat(iniciarOferta) {
  const llamada = llamadaChatActual; if (!llamada) return;
  try {
    streamChat = await navigator.mediaDevices.getUserMedia({ audio:true, video:llamada.tipo === 'video' });
    const local = document.getElementById('chat-video-local'); if (local && llamada.tipo === 'video') local.srcObject = streamChat;
  } catch { mostrarToast('Llamada', 'No se pudo activar el micrófono o la cámara.'); finalizarLlamadaChat(true); return; }
  pcChat = new RTCPeerConnection(ICE);
  streamChat.getTracks().forEach((track) => pcChat.addTrack(track, streamChat));
  pcChat.ontrack = (e) => {
    const remoto = document.getElementById(llamada.tipo === 'video' ? 'chat-video-remoto' : 'chat-audio-remoto');
    if (remoto) remoto.srcObject = e.streams[0];
  };
  pcChat.onicecandidate = (e) => { if (e.candidate) socket.emit('chat:llamada:senial', { llamadaId:llamada.id, datos:{ tipo:'candidate', candidate:e.candidate } }); };
  for (const candidate of candidatosChatPendientes.splice(0)) { try { await pcChat.addIceCandidate(candidate); } catch {} }
  for (const senial of senialesChatPendientes.splice(0)) await manejarSenialLlamadaChat(senial);
  if (iniciarOferta) {
    const offer = await pcChat.createOffer(); await pcChat.setLocalDescription(offer);
    socket.emit('chat:llamada:senial', { llamadaId:llamada.id, datos:{ tipo:'offer', sdp:offer } });
  }
}

async function manejarSenialLlamadaChat({ llamadaId, datos }) {
  if (!llamadaChatActual || llamadaChatActual.id !== llamadaId) return;
  if (!pcChat) { senialesChatPendientes.push({ llamadaId, datos }); return; }
  if (datos.tipo === 'offer') {
    await pcChat.setRemoteDescription(new RTCSessionDescription(datos.sdp));
    for (const candidate of candidatosChatPendientes.splice(0)) { try { await pcChat.addIceCandidate(candidate); } catch {} }
    const answer = await pcChat.createAnswer(); await pcChat.setLocalDescription(answer);
    socket.emit('chat:llamada:senial', { llamadaId, datos:{ tipo:'answer', sdp:answer } });
  } else if (datos.tipo === 'answer') {
    await pcChat.setRemoteDescription(new RTCSessionDescription(datos.sdp));
    for (const candidate of candidatosChatPendientes.splice(0)) { try { await pcChat.addIceCandidate(candidate); } catch {} }
  } else if (datos.tipo === 'candidate') {
    if (!pcChat.remoteDescription) candidatosChatPendientes.push(datos.candidate);
    else { try { await pcChat.addIceCandidate(datos.candidate); } catch {} }
  }
}

function finalizarLlamadaChat(avisar) {
  const actual = llamadaChatActual;
  if (avisar && actual) socket?.emit('chat:llamada:finalizar', { llamadaId:actual.id });
  pcChat?.close(); pcChat = null;
  streamChat?.getTracks().forEach((track) => track.stop()); streamChat = null;
  candidatosChatPendientes = []; senialesChatPendientes = []; llamadaChatActual = null;
  document.getElementById('modal-llamada-chat')?.remove();
}

/* ===================== Sesion POR PESTAÑA =====================
   Cada pestaña guarda su propio token (sessionStorage). Asi, si entras como
   Pedro en una pestaña y como Maribel en otra del mismo navegador, cada una
   sigue siendo su propia persona y nunca se mezclan. localStorage solo sirve
   para recordar la ultima sesion al abrir una pestaña nueva. */
function getToken() { return sessionStorage.getItem('token'); }
function setToken(t) { sessionStorage.setItem('token', t); localStorage.setItem('token', t); }
function clearToken() {
  sessionStorage.removeItem('token'); localStorage.removeItem('token');
  clearInterval(vigilanciaVencimientoPrueba);
  clearInterval(intervaloContadorPrueba);
}
if (!sessionStorage.getItem('token') && localStorage.getItem('token')) {
  sessionStorage.setItem('token', localStorage.getItem('token'));
}

let socket = null;
let miId = null;
let llamadaChatActual = null, pcChat = null, streamChat = null, candidatosChatPendientes = [], senialesChatPendientes = [];

/* ===================== Modo claro / oscuro (se guarda en el navegador) ===================== */
function aplicarTema(tema) {
  if (tema === 'oscuro') document.body.setAttribute('data-tema', 'oscuro');
  else document.body.removeAttribute('data-tema');
  const btn = document.getElementById('btn-tema');
  if (btn) btn.textContent = tema === 'oscuro' ? '☀️ Modo claro' : '🌙 Modo oscuro';
}
aplicarTema(localStorage.getItem('tema') || 'claro');
document.getElementById('btn-tema').addEventListener('click', () => {
  const nuevo = document.body.getAttribute('data-tema') === 'oscuro' ? 'claro' : 'oscuro';
  localStorage.setItem('tema', nuevo);
  aplicarTema(nuevo);
});

/* ===================== Avisos en pantalla (toast), sonido y notificaciones del sistema ===================== */
const esc = (t) => String(t ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function mostrarToast(titulo, texto, alClick) {
  let c = document.getElementById('toasts');
  if (!c) { c = document.createElement('div'); c.id = 'toasts'; c.className = 'toast-contenedor'; document.body.appendChild(c); }
  const t = document.createElement('div');
  t.className = 'toast';
  t.innerHTML = `<strong>${esc(titulo)}</strong><span>${esc(texto)}</span>`;
  t.addEventListener('click', () => { t.remove(); if (alClick) alClick(); });
  c.appendChild(t);
  setTimeout(() => t.remove(), 7000);
}
function beep() {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const o = ctx.createOscillator(); const g = ctx.createGain();
    o.connect(g); g.connect(ctx.destination); o.frequency.value = 880; g.gain.value = 0.05;
    o.start(); o.stop(ctx.currentTime + 0.12);
  } catch (e) { /* sin audio: no pasa nada */ }
}
function notificarSistema(titulo, texto) {
  if ('Notification' in window && Notification.permission === 'granted' && document.hidden) {
    try { new Notification(titulo, { body: texto, icon: '/logo-enlazados.svg' }); } catch (e) { /* ignorar */ }
  }
}
// Pide permiso para avisos del navegador la primera vez que la persona hace clic ya con sesion
document.addEventListener('click', () => {
  if ('Notification' in window && Notification.permission === 'default' && getToken()) Notification.requestPermission();
});

/* ===================== Service worker ===================== */
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('/service-worker.js').catch(() => {}));
}

/* Instalación PWA: Chrome/Edge muestran el prompt nativo; Safari ofrece instrucciones. */
let instalacionPWA = null;
const esAplicacionInstalada = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
window.addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault(); instalacionPWA = event;
  document.querySelectorAll('.bienvenida-instalar').forEach((b) => { b.hidden = false; });
  if (getToken() && !sessionStorage.getItem('aviso-pwa-mostrado')) {
    sessionStorage.setItem('aviso-pwa-mostrado', '1');
    mostrarToast('Instala ENLAZADOS', 'Puedes instalar la aplicación desde el botón de tu perfil.');
  }
});
document.addEventListener('click', async (event) => {
  const boton = event.target.closest('[data-instalar-app]'); if (!boton) return;
  if (esAplicacionInstalada()) { mostrarToast('ENLAZADOS', 'La aplicación ya está instalada en este dispositivo.'); return; }
  if (!instalacionPWA) {
    const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
    mostrarToast('Instalar ENLAZADOS', ios ? 'En Safari, toca Compartir y selecciona «Añadir a pantalla de inicio».' : 'Abre el menú ⋮ del navegador y elige «Instalar aplicación» o «Añadir a pantalla de inicio».');
    return;
  }
  await instalacionPWA.prompt();
  const resultado = await instalacionPWA.userChoice;
  instalacionPWA = null;
  if (resultado?.outcome === 'accepted') mostrarToast('ENLAZADOS', 'La instalación comenzó.');
});
window.addEventListener('appinstalled', () => {
  instalacionPWA = null;
  document.querySelectorAll('[data-instalar-app]').forEach((b) => { b.textContent = '✅ Aplicación instalada'; b.disabled = true; });
});

const botonMenuMovil = document.getElementById('btn-menu-movil');
const shellUsuario = document.querySelector('.app-shell');
document.querySelectorAll('.item-menu').forEach((button) => button.addEventListener('click', () => {
  shellUsuario?.classList.remove('menu-abierto'); botonMenuMovil?.setAttribute('aria-expanded','false');
  if (botonMenuMovil) botonMenuMovil.innerHTML = '☰ <span>Menú</span>';
}));
botonMenuMovil?.addEventListener('click', () => {
  const abierto = shellUsuario.classList.toggle('menu-abierto');
  botonMenuMovil.setAttribute('aria-expanded', String(abierto));
  botonMenuMovil.innerHTML = abierto ? '✕ <span>Cerrar</span>' : '☰ <span>Menú</span>';
});
shellUsuario?.addEventListener('click', (event) => {
  if (event.target === shellUsuario && shellUsuario.classList.contains('menu-abierto')) {
    shellUsuario.classList.remove('menu-abierto'); botonMenuMovil?.setAttribute('aria-expanded','false');
  }
});

/* ===================== Navegacion entre pantallas ===================== */
function irA(id) {
  document.querySelectorAll('.pantalla').forEach((p) => p.classList.remove('activa'));
  document.getElementById(id).classList.add('activa');
}
document.querySelectorAll('[data-ir]').forEach((el) => {
  el.addEventListener('click', (e) => { e.preventDefault(); irA(el.dataset.ir); });
});

/* ===================== Ojo mostrar/ocultar contraseña (delegado, sirve para formularios creados dinamicamente) ===================== */
document.addEventListener('click', (e) => {
  const btn = e.target.closest('.toggle-ojo');
  if (!btn) return;
  const input = btn.previousElementSibling;
  const mostrar = input.type === 'password';
  input.type = mostrar ? 'text' : 'password';
  btn.textContent = mostrar ? '🙈' : '👁️';
});

/* ===================== Modales (terminos / privacidad) ===================== */
document.getElementById('link-terminos').addEventListener('click', (e) => { e.preventDefault(); document.getElementById('modal-terminos').classList.remove('oculto'); });
document.getElementById('link-privacidad').addEventListener('click', (e) => { e.preventDefault(); document.getElementById('modal-privacidad').classList.remove('oculto'); });
document.querySelectorAll('[data-cerrar-modal]').forEach((btn) => {
  btn.addEventListener('click', () => document.getElementById(btn.dataset.cerrarModal).classList.add('oculto'));
});

/* ===================== Validacion de contraseñas en registro ===================== */
const formRegistro = document.getElementById('form-registro');
const msgPasswords = document.getElementById('msg-passwords');
function validarPasswordsRegistro() {
  const coincide = formRegistro.elements.confirmar_password.value === '' || formRegistro.elements.password.value === formRegistro.elements.confirmar_password.value;
  msgPasswords.textContent = coincide ? '' : 'Las contraseñas no coinciden.';
  return coincide;
}
formRegistro.elements.password.addEventListener('input', validarPasswordsRegistro);
formRegistro.elements.confirmar_password.addEventListener('input', validarPasswordsRegistro);

function formularioAJson(form) {
  const datos = Object.fromEntries(new FormData(form).entries());
  Object.keys(datos).forEach((k) => { if (datos[k] === '') delete datos[k]; });
  return datos;
}

/* ===================== Registro ===================== */
formRegistro.addEventListener('submit', async (e) => {
  e.preventDefault();
  const msg = document.getElementById('msg-registro');
  msg.textContent = '';
  if (!validarPasswordsRegistro()) return;
  if (!document.getElementById('check-terminos').checked) {
    msg.textContent = 'Debes aceptar los Términos y la Política de Privacidad.';
    return;
  }
  const datos = formularioAJson(formRegistro);
  datos.acepta_terminos = true;

  try {
    const resp = await fetch(`${API}/auth/registro`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(datos),
    });
    const data = await resp.json();
    if (!resp.ok) throw new Error(data.error || 'Error al registrar');
    // Fotos de galería: OPCIONALES (hasta 10). Se suben con la sesión recién creada,
    // que no se guarda: despues de registrarse se vuelve a iniciar sesion como siempre.
    const fotosElegidas = [...(document.getElementById('fotos-registro')?.files || [])].slice(0, 10);
    let fotosFallidas = 0;
    for (const f of fotosElegidas) {
      try {
        const fd = new FormData(); fd.append('foto', f);
        const rf = await fetch(`${API}/fotos`, { method: 'POST', headers: { Authorization: `Bearer ${data.token}` }, body: fd });
        if (!rf.ok) fotosFallidas++;
      } catch (e) { fotosFallidas++; }
    }
    if (fotosFallidas) alert('Tu cuenta se creó, pero no pudimos subir algunas fotos. Puedes subirlas después desde Ajustes.');
    const fechaFinPrueba = data.prueba_hasta ? new Date(`${data.prueba_hasta}T12:00:00-05:00`).toLocaleDateString('es-CO', { day: 'numeric', month: 'long', year: 'numeric' }) : '';
    document.getElementById('mensaje-prueba-registro').textContent = `${data.mensaje || 'Recibiste 60 días para chatear y hacer videollamadas sin consumir monedas.'}${fechaFinPrueba ? ` Tu periodo gratis vence el ${fechaFinPrueba} a las 12:00 a. m.` : ''}`;
    formRegistro.reset();
    msgPasswords.textContent = '';
    document.getElementById('modal-exito').classList.remove('oculto');
  } catch (err) {
    msg.textContent = err.message;
  }
});
document.getElementById('btn-continuar-exito').addEventListener('click', () => {
  document.getElementById('modal-exito').classList.add('oculto');
  irA('pantalla-login');
});

/* ===================== Login ===================== */
document.getElementById('form-login').addEventListener('submit', async (e) => {
  e.preventDefault();
  const msg = document.getElementById('msg-login');
  msg.textContent = '';
  const datosLogin = formularioAJson(e.target);
  try {
    const resp = await fetch(`${API}/auth/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(datosLogin),
    });
    const data = await resp.json();
    if (!resp.ok) throw new Error(data.error || 'Error al iniciar sesión');
    if (data.debe_cambiar_password) {                      // contraseña temporal: hay que elegir una nueva
      mostrarCambioObligatorio(data.token, datosLogin.password);
      return;
    }
    setToken(data.token);
    e.target.reset();
    // Recarga completa: garantiza que nada de una sesion anterior (nombre,
    // listas, id) quede en memoria cuando entra otra persona en el mismo navegador.
    location.reload();
  } catch (err) {
    msg.textContent = err.message;
  }
});

function mostrarCambioObligatorio(token, passwordTemporal) {
  const m = document.createElement('div');
  m.className = 'modal-fondo';
  m.innerHTML = `<div class="modal-caja">
    <h2>Elige tu nueva contraseña</h2>
    <p style="margin:0;font-size:.9rem;">Entraste con una contraseña temporal. Por seguridad debes crear una nueva antes de continuar.</p>
    <form id="form-cambio-obligatorio" style="display:flex;flex-direction:column;gap:10px;">
      <div class="campo-password"><input name="nueva" type="password" placeholder="Nueva contraseña (mínimo 8 caracteres)" required minlength="8"><button type="button" class="toggle-ojo">👁️</button></div>
      <div class="campo-password"><input name="confirmar" type="password" placeholder="Confirmar nueva contraseña" required minlength="8"><button type="button" class="toggle-ojo">👁️</button></div>
      <button class="btn-primario" type="submit">Guardar y continuar</button>
    </form><p class="msg" id="msg-cambio-obligatorio"></p></div>`;
  document.body.appendChild(m);
  m.querySelector('form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const msg = document.getElementById('msg-cambio-obligatorio');
    const { nueva, confirmar } = e.target.elements;
    if (nueva.value !== confirmar.value) { msg.textContent = 'Las contraseñas no coinciden.'; return; }
    const r = await fetch(`${API}/perfil/password`, { method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify({ password_actual: passwordTemporal, password_nueva: nueva.value }) });
    const d = await r.json();
    if (!r.ok) { msg.textContent = d.error || 'No se pudo cambiar la contraseña'; return; }
    m.remove();
    document.getElementById('msg-login').style.color = '#7ee2a0';
    document.getElementById('msg-login').textContent = 'Contraseña actualizada. Inicia sesión con tu nueva contraseña.';
  });
}

function headersAuth(json) {
  const h = { Authorization: `Bearer ${getToken()}` };
  if (json) h['Content-Type'] = 'application/json';
  return h;
}
// Si el administrador suspendio/bloqueo/elimino la cuenta, el servidor lo avisa
// y se cierra la sesion mostrando el motivo.
async function manejarCuentaInactiva(r) {
  const data = await r.json();
  if (data && data.cuenta_inactiva) {
    clearToken();
    alert(data.error);
    location.reload();
  }
  return data;
}
async function apiGet(ruta) { return manejarCuentaInactiva(await fetch(`${API}${ruta}`, { headers: headersAuth() })); }
async function apiPost(ruta, body) {
  const r = await fetch(`${API}${ruta}`, { method: 'POST', headers: headersAuth(true), body: JSON.stringify(body || {}) });
  return { ok: r.ok, data: await r.json() };
}
async function apiPut(ruta, body) {
  const r = await fetch(`${API}${ruta}`, { method: 'PUT', headers: headersAuth(true), body: JSON.stringify(body || {}) });
  return { ok: r.ok, data: await r.json() };
}
async function apiPatch(ruta, body) {
  const r = await fetch(`${API}${ruta}`, { method: 'PATCH', headers: headersAuth(true), body: JSON.stringify(body || {}) });
  return { ok: r.ok, data: await r.json() };
}
async function apiDelete(ruta) {
  const r = await fetch(`${API}${ruta}`, { method: 'DELETE', headers: headersAuth() });
  return { ok: r.ok, data: await r.json() };
}

/* ===================== Entrar al panel ===================== */
async function entrarAlPanel() {
  const token = getToken();
  if (!token) { irA('pantalla-bienvenida'); return; }

  const perfil = await apiGet('/perfil/mio');
  if (perfil.error) { clearToken(); irA('pantalla-bienvenida'); return; }

  miId = perfil.id;
  window.__miUsuarioId = perfil.id;
  window.__pruebaActiva = Boolean(perfil.prueba_activa);
  iniciarVigilanciaPrueba(perfil.prueba_hasta);
  document.getElementById('nombre-usuario-panel').textContent = perfil.nombre;
  document.getElementById('saldo-monedas-panel').textContent = perfil.prueba_activa ? 'GRATIS' : `🪙 ${perfil.saldo_monedas ?? 0}`;
  pintarAvatar(perfil.foto_perfil);

  conectarSocket(token);
  actualizarCampana();
  actualizarBadges();
  irA('pantalla-panel');
  seleccionarSeccion('inicio');
}

function pintarAvatar(ruta){
  const avatar=document.getElementById('avatar-circulo');
  if(!avatar)return;
  avatar.innerHTML=ruta?`<img src="${esc(ruta)}" alt="Foto de perfil">`:'👤';
}
async function actualizarAvatarDesdePerfil(){
  const perfil=await apiGet('/perfil/mio');
  if(perfil&&!perfil.error)pintarAvatar(perfil.foto_perfil);
}

async function abrirOpcionesFoto(){
  const identidad=await apiGet('/perfil/imagenes');
  if(!identidad||identidad.error)return;
  const principal=identidad.foto_perfil||null;
  const modal=document.createElement('div'); modal.className='modal-fondo';
  modal.innerHTML=`<div class="modal-caja centrado">
    <h2>📷 Foto de perfil</h2><p>Elige una opción para tu foto.</p>
    <input id="avatar-nueva-foto" type="file" accept="image/jpeg,image/png,image/webp" hidden>
    <input id="portada-nueva-foto" type="file" accept="image/jpeg,image/png,image/webp" hidden>
    <div class="acciones-tarjeta" style="justify-content:center">
      <button type="button" class="btn-primario" data-avatar-cambiar>${principal?'Cambiar foto':'Poner foto'}</button>
      ${principal?'<button type="button" class="btn-mini peligro" data-avatar-eliminar>Eliminar foto de perfil</button>':''}
      <button type="button" class="btn-mini" data-portada-cambiar>${identidad.foto_portada?'Cambiar portada':'Poner portada'}</button>
      ${identidad.foto_portada?'<button type="button" class="btn-mini peligro" data-portada-eliminar>Eliminar portada</button>':''}
      <button type="button" class="btn-mini" data-avatar-cerrar>Cerrar</button>
    </div><p id="avatar-foto-msg" role="status"></p></div>`;
  document.body.appendChild(modal);
  const input=modal.querySelector('#avatar-nueva-foto');
  const inputPortada=modal.querySelector('#portada-nueva-foto');
  modal.querySelector('[data-avatar-cerrar]').onclick=()=>modal.remove();
  modal.addEventListener('click',e=>{if(e.target===modal)modal.remove();});
  modal.querySelector('[data-avatar-cambiar]').onclick=()=>input.click();
  modal.querySelector('[data-avatar-eliminar]')?.addEventListener('click',async()=>{
    if(!confirm('¿Eliminar tu foto de perfil?'))return;
    const r=await apiDelete('/perfil/imagenes/perfil');
    if(!r.ok){modal.querySelector('#avatar-foto-msg').textContent=r.data.error||'No se pudo eliminar la foto.';return;}
    const perfil=await apiGet('/perfil/mio'); pintarAvatar(perfil.foto_perfil); modal.remove();
  });
  modal.querySelector('[data-portada-cambiar]').onclick=()=>inputPortada.click();
  modal.querySelector('[data-portada-eliminar]')?.addEventListener('click',async()=>{
    if(!confirm('¿Eliminar tu foto de portada?'))return;
    const r=await apiDelete('/perfil/imagenes/portada');
    if(!r.ok){modal.querySelector('#avatar-foto-msg').textContent=r.data.error||'No se pudo eliminar la portada.';return;}
    modal.remove();
  });
  input.addEventListener('change',async()=>{
    const archivo=input.files?.[0]; if(!archivo)return;
    const fd=new FormData();fd.append('foto',archivo);
    try{
      const r=await fetch(`${API}/perfil/imagenes/perfil`,{method:'PUT',headers:headersAuth(),body:fd}),d=await r.json();
      if(!r.ok){modal.querySelector('#avatar-foto-msg').textContent=d.error||'No se pudo subir la foto.';return;}
      const perfil=await apiGet('/perfil/mio');pintarAvatar(perfil.foto_perfil);modal.remove();
    }catch{modal.querySelector('#avatar-foto-msg').textContent='No se pudo conectar para subir la foto.';}
  });
  inputPortada.addEventListener('change',async()=>{
    const archivo=inputPortada.files?.[0];if(!archivo)return;
    const fd=new FormData();fd.append('foto',archivo);
    try{
      const r=await fetch(`${API}/perfil/imagenes/portada`,{method:'PUT',headers:headersAuth(),body:fd}),d=await r.json();
      if(!r.ok){modal.querySelector('#avatar-foto-msg').textContent=d.error||'No se pudo subir la portada.';return;}
      modal.remove();
    }catch{modal.querySelector('#avatar-foto-msg').textContent='No se pudo conectar para subir la portada.';}
  });
}
document.getElementById('avatar-circulo').addEventListener('click',abrirOpcionesFoto);

const observerMisPublicaciones=new MutationObserver(()=>{
  const lista=document.getElementById('mis-publicaciones-propias');
  if(lista&&lista.dataset.cargado==='no')cargarMisPublicacionesPropias();
});
observerMisPublicaciones.observe(document.getElementById('contenido-panel'),{childList:true,subtree:true});
document.addEventListener('click',async(e)=>{
  const boton=e.target.closest('[data-borrar-publicacion-propia]');
  if(!boton)return;
  if(!confirm('¿Eliminar permanentemente esta publicación?'))return;
  const r=await apiDelete(`/mis-publicaciones/${boton.dataset.borrarPublicacionPropia}`);
  if(!r.ok){alert(r.data.error||'No se pudo eliminar la publicación.');return;}
  boton.closest('.publicacion-propia').remove();
});

function conectarSocket(token) {
  if (socket) return;
  socket = io({ auth: { token } });

  socket.on('presencia:cambio', ({ usuario_id, en_linea }) => {
    document.querySelectorAll(`[data-presencia="${usuario_id}"]`).forEach((el) => {
      if (el.classList.contains('punto-presencia')) el.textContent = en_linea ? '🟢' : '⚪';
      else el.textContent = en_linea ? '🟢 En línea' : '⚪ Desconectado';
      el.classList.toggle('en-linea', en_linea);
    });
  });

  // Mensaje que llega a la conversacion que tengo abierta: se pinta al instante
  socket.on('chat:mensaje', (m) => {
    if (m.conversacion_id && m.conversacion_id === window.__conversacionAbierta) {
      pintarMensajeSiCorresponde(m);
      if (m.remitente_id !== miId) apiPost(`/chat/${window.__chatAbiertoCon}/leer`).then(() => actualizarBadges());
    }
  });
  // Mensaje de alguien: aviso en pantalla + contador en el menu + lista del chat
  socket.on('chat:notificacion', (n) => {
    const viendoEseChat = window.__chatAbiertoCon === n.de && document.getElementById('chat-ventana') && !document.hidden;
    if (!viendoEseChat) {
      mostrarToast(`💬 ${esc(n.nombre || 'Nuevo mensaje')}`, n.texto || 'Te escribió', () => abrirChatCon(n.de));
      notificarSistema(`💬 ${esc(n.nombre || 'Nuevo mensaje')}`, n.texto || 'Te escribió');
      beep();
    }
    actualizarBadges();
    refrescarListaChat();
  });
  // Avisos generales (solicitud de amistad, aceptaron tu solicitud, recompensas...)
  socket.on('notificacion:nueva', (n) => {
    mostrarToast('🔔 Notificación', n.mensaje);
    notificarSistema('🔔 ENLAZADOS', n.mensaje);
    beep();
    actualizarCampana();
  });
  // Cambio en amistades: Chat, Amigos e Inicio se actualizan solos
  socket.on('amigos:actualizado', () => {
    actualizarBadges();
    refrescarListaChat();
    const activo = document.querySelector('.item-menu.activo')?.dataset.seccion;
    if (activo === 'amigos') renderAmigos(document.getElementById('contenido-panel'));
    if (activo === 'conocer') renderConocer(document.getElementById('contenido-panel'));
    if (activo === 'inicio') renderInicioSocial();
  });
  socket.on('chat:escribiendo', ({ usuario_id }) => {
    if (window.__chatAbiertoCon === usuario_id) {
      const ind = document.getElementById('chat-escribiendo');
      if (ind) { ind.textContent = 'Escribiendo…'; clearTimeout(window.__escribiendoTimeout); window.__escribiendoTimeout = setTimeout(() => { ind.textContent = ''; }, 2000); }
    }
  });

  socket.on('chat:llamada:entrante', (llamada) => {
    document.getElementById('modal-llamada-chat')?.remove();
    const modal = document.createElement('div'); modal.id = 'modal-llamada-chat'; modal.className = 'modal-fondo';
    modal.innerHTML = `<div class="modal-caja chat-llamada-modal"><h2>${llamada.tipo === 'video' ? '🎥 Videollamada entrante' : '📞 Llamada de voz entrante'}</h2><p>${esc(llamada.nombre)} te está llamando.</p><div class="acciones-tarjeta"><button type="button" class="btn-primario" id="chat-llamada-aceptar">Aceptar</button><button type="button" class="btn-mini peligro" id="chat-llamada-rechazar">Rechazar</button></div></div>`;
    document.body.appendChild(modal);
    modal.querySelector('#chat-llamada-aceptar').addEventListener('click', () => aceptarLlamadaChat(llamada));
    modal.querySelector('#chat-llamada-rechazar').addEventListener('click', async () => { await emitirAck('chat:llamada:responder', { llamadaId:llamada.llamadaId, accion:'rechazar' }); modal.remove(); });
    notificarSistema(llamada.tipo === 'video' ? 'Videollamada entrante' : 'Llamada entrante', `${llamada.nombre} te está llamando.`);
  });
  socket.on('chat:llamada:estado', async (estado) => {
    if (!llamadaChatActual || llamadaChatActual.id !== estado.llamadaId) { if (['cancelada','finalizada'].includes(estado.estado)) document.getElementById('modal-llamada-chat')?.remove(); return; }
    if (estado.estado === 'aceptada' && llamadaChatActual.soyEmisor) {
      const p = document.getElementById('chat-llamada-estado'); if (p) p.textContent = 'Conectando…';
      await prepararMediosLlamadaChat(true);
    } else if (estado.estado === 'rechazada') { mostrarToast('Llamada', 'La otra persona rechazó la llamada.'); finalizarLlamadaChat(false); }
    else if (estado.estado === 'sin_respuesta') { mostrarToast('Llamada', 'La otra persona no contestó.'); finalizarLlamadaChat(false); }
    else if (estado.estado === 'finalizada') { mostrarToast('Llamada', 'La llamada terminó.'); finalizarLlamadaChat(false); }
  });
  socket.on('chat:llamada:senial', manejarSenialLlamadaChat);

  escucharEventosLlamada();
  registrarEventosExtra();
}

document.getElementById('btn-cerrar-sesion').addEventListener('click', () => {
  if (typeof limpiarLive === 'function') limpiarLive();
  clearToken();
  if (socket) { socket.disconnect(); socket = null; }
  location.reload();
});

document.querySelectorAll('.item-menu[data-seccion]').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.item-menu').forEach((b) => b.classList.remove('activo'));
    btn.classList.add('activo');
    seleccionarSeccion(btn.dataset.seccion);
  });
});

function seleccionarSeccion(seccion) {
  const cont = document.getElementById('contenido-panel');
  window.__chatAbiertoCon = null;
  window.__conversacionAbierta = null;
  if (seccion === 'inicio') return renderInicio(cont);
  if (seccion === 'amigos') return renderAmigos(cont);
  if (seccion === 'conocer') return renderConocer(cont);
  if (seccion === 'videollamada') return renderVideollamada(cont);
  if (seccion === 'chat') return renderChat(cont);
  if (seccion === 'monedas') return renderMonedas(cont);
  if (seccion === 'lugares') return renderLugares(cont);
  if (seccion === 'envivo') return renderEnVivo(cont);
  if (seccion === 'juegos') return renderJuegos(cont);
  if (seccion === 'ganar') return renderGanar(cont);
  if (seccion === 'informacion') return renderInformacion(cont);
  if (seccion === 'ajustes') return renderAjustes(cont);
}

function tarjetaPersona(p, acciones) {
  const foto = p.foto_principal
    ? `<img src="${p.foto_principal}" alt="">`
    : '👤';
  const edad = p.fecha_nacimiento ? '' : '';
  return `
    <div class="tarjeta-persona">
      <div class="avatar-circulo">${foto}</div>
      <div class="tarjeta-persona-info">
        <strong>${esc(p.nombre)}</strong>
        <small>${[p.ciudad, p.sexo].filter(Boolean).join(' · ') || 'Sin ciudad registrada'}</small>
        <span class="estado-conexion ${p.en_linea ? 'en-linea' : ''}" data-presencia="${p.id || p.usuario_id}">${p.en_linea ? '🟢 En línea' : '⚪ Desconectado'}</span>
      </div>
      <div class="acciones-tarjeta"><button class="btn-mini" data-ver-perfil="${p.id || p.usuario_id}">Ver perfil</button>${acciones}</div>
    </div>
  `;
}

/* ---------- Inicio ---------- */
async function renderInicio(cont) {
  cont.innerHTML = '<div id="mural-bloque"><p>Cargando publicaciones…</p></div>';
  await renderMural();
}

let intervaloContadorPrueba;
let vigilanciaVencimientoPrueba;
function iniciarVigilanciaPrueba(fechaVencimiento) {
  clearInterval(vigilanciaVencimientoPrueba);
  if (!fechaVencimiento) return;
  vigilanciaVencimientoPrueba = setInterval(async () => {
    const perfil = await apiGet('/perfil/mio');
    if (perfil.error) return;
    window.__pruebaActiva = Boolean(perfil.prueba_activa);
    const nuevoVencimiento = perfil.prueba_hasta;
    const node = document.getElementById('contador-prueba');
    if (node && nuevoVencimiento) {
      node.dataset.pruebaHasta = nuevoVencimiento;
      const dias = Math.max(0, Math.ceil((Date.parse(`${nuevoVencimiento}T05:00:00Z`) - Date.now()) / 86400000));
      node.textContent = dias ? `Te quedan ${dias} días gratis.` : 'Tu periodo gratis termina ahora.';
    }
    const wallet = document.getElementById('saldo-monedas-panel');
    if (wallet) wallet.textContent = perfil.prueba_activa ? 'GRATIS' : `🪙 ${perfil.saldo_monedas ?? 0}`;
  }, 60000);
}
function iniciarContadorPrueba() {
  clearInterval(intervaloContadorPrueba);
  const actualizar = () => {
    const node = document.getElementById('contador-prueba');
    if (!node) { clearInterval(intervaloContadorPrueba); return; }
    const vencimiento = Date.parse(`${node.dataset.pruebaHasta}T05:00:00Z`);
    const dias = Math.max(0, Math.ceil((vencimiento - Date.now()) / 86400000));
    node.textContent = dias ? `Te quedan ${dias} días gratis.` : 'Tu periodo gratis termina ahora.';
    if (!dias && window.__pruebaActiva) {
      window.__pruebaActiva = false;
      apiGet('/monedas/saldo').then((saldo) => { if (!saldo.error) document.getElementById('saldo-monedas-panel').textContent = `🪙 ${saldo.saldo}`; });
    }
  };
  actualizar();
  intervaloContadorPrueba = setInterval(actualizar, 30000);
}

// Amigos, solicitudes, conectados y sugerencias (se refresca solo cuando algo cambia)
async function renderInicioSocial() {
  const cont = document.getElementById('inicio-social');
  if (!cont) return;
  const [amigos, solicitudes, sugerencias, conectados] = await Promise.all([
    apiGet('/amigos'), apiGet('/amigos/solicitudes'), apiGet('/amigos/sugerencias'), apiGet('/conectados'),
  ]);
  cont.innerHTML = `
    ${solicitudes.length ? `<h3>Solicitudes de amistad (${solicitudes.length})</h3>` + solicitudes.map((s) => tarjetaPersona(
      { id: s.usuario_id, nombre: s.nombre, ciudad: s.ciudad },
      `<button class="btn-mini" data-aceptar="${s.id}">Aceptar</button><button class="btn-mini peligro" data-rechazar="${s.id}">Rechazar</button>`
    )).join('') : ''}
    <h3>Amigos conectados</h3>
    ${amigos.filter((a) => a.en_linea).length ? amigos.filter((a) => a.en_linea).map((a) => tarjetaPersona(a, `<button class="btn-mini" data-chat="${a.id}">Chat</button>`)).join('') : '<div class="vacio">Ninguno de tus amigos está en línea ahora mismo.</div>'}
    <h3>Personas conectadas ahora</h3>
    ${conectados.length ? conectados.map((c) => tarjetaPersona(c, `<button class="btn-mini" data-agregar="${c.id}">Agregar</button><button class="btn-mini" data-chat="${c.id}">Chat</button>`)).join('') : '<div class="vacio">Por ahora no hay otras personas conectadas.</div>'}
    <h3>Sugerencias para ti</h3>
    ${sugerencias.length ? sugerencias.slice(0, 5).map((s) => tarjetaPersona(s, `<button class="btn-mini" data-agregar="${s.id}">Agregar</button>`)).join('') : '<div class="vacio">No hay sugerencias todavía. Completa tu ciudad en Ajustes para encontrar más personas.</div>'}
  `;
  cablearAccionesTarjetas(cont);
}

/* ---------- Mural de publicaciones permanentes (fotos / videos) ---------- */
function tiempoRestante(expira) {
  if (!expira || expira === 'infinity' || !Number.isFinite(new Date(expira).getTime())) return 'Permanente';
  const ms = new Date(expira) - Date.now();
  if (ms <= 0) return 'por vencer';
  const h = Math.floor(ms / 3600000); const m = Math.floor((ms % 3600000) / 60000);
  return h > 0 ? `${h} h` : `${m} min`;
}

function duracionVideo(archivo) {
  return new Promise((resolver) => {
    const v = document.createElement('video');
    v.preload = 'metadata';
    v.onloadedmetadata = () => { URL.revokeObjectURL(v.src); resolver(v.duration); };
    v.onerror = () => resolver(null);
    v.src = URL.createObjectURL(archivo);
  });
}

function htmlPublicacion(p, cfg) {
  const umbral = Number(cfg.likes_para_recompensa || 6); const premio = Number(cfg.monedas_recompensa_likes || 3);
  const media = p.tipo === 'video'
    ? `<video src="${esc(p.ruta_archivo)}" controls preload="metadata" playsinline></video>`
    : `<img src="${esc(p.ruta_archivo)}" alt="publicación">`;
  const meta = p.mia
    ? `<span class="meta-recompensa">${p.recompensada ? `🎉 ¡Ganaste ${premio} monedas!` : `❤️ ${p.likes}/${umbral} para ganar 🪙 ${premio}`}</span>` : '';
  return `
    <article class="publicacion" data-pub="${p.id}">
      <header>
        <div class="avatar-circulo">${p.foto_autor ? `<img src="${p.foto_autor}" alt="">` : '👤'}</div>
        <div><strong>${esc(p.nombre)}</strong><small>${tiempoRestante(p.expira_en) === 'Permanente' ? 'Publicación permanente' : `publicada hace ${tiempoRestante(p.expira_en)}`}</small></div>
        ${p.mia ? `<button class="btn-mini peligro" data-borrar-pub="${p.id}" style="margin-left:auto;">🗑️</button>` : ''}
      </header>
      ${p.texto ? `<p class="texto-pub">${esc(p.texto)}</p>` : ''}
      <div class="media-pub">${media}</div>
      <footer>
        <button class="btn-mini ${p.me_gusta ? 'me-gusta-activo' : ''}" data-like="${p.id}" ${p.mia ? 'disabled title="No puedes darle me gusta a tu propia publicación"' : ''}>❤️ <span>${p.likes}</span></button>
        <button class="btn-mini" data-ver-comentarios="${p.id}">💬 <span>${p.comentarios}</span></button>
        ${meta}
      </footer>
      <div class="comentarios-pub" id="com-${p.id}" hidden></div>
    </article>`;
}

async function renderMural() {
  const cont = document.getElementById('mural-bloque');
  if (!cont) return;
  const [posts, cfg] = await Promise.all([apiGet('/publicaciones'), apiGet('/configuracion-publica')]);
  const maxVideo = Number(cfg.max_video_segundos || 60);
  cont.innerHTML = `
    <section class="mural">
      <h3>📰 Mural</h3>
      <form id="form-publicar" class="form-publicar">
        <textarea name="texto" maxlength="300" placeholder="¿Qué quieres compartir? (opcional)"></textarea>
        <div class="fila-publicar">
          <label class="btn-mini">📷 Elegir foto o video
            <input type="file" id="archivo-publicacion" accept="image/*,video/*" hidden>
          </label>
          <span id="nombre-archivo-pub" class="nota-pago">Ninguno seleccionado</span>
          <button type="submit" class="btn-primario" style="margin:0;">Publicar</button>
        </div>
        <small class="nota-pago">Las publicaciones se guardan de forma permanente y puedes eliminarlas cuando quieras. Videos de hasta ${maxVideo >= 60 ? '1 minuto' : maxVideo + ' segundos'}. Si tu publicación llega a ${cfg.likes_para_recompensa || 6} me gusta, ganas 🪙 ${cfg.monedas_recompensa_likes || 3} monedas.</small>
      </form>
      <p id="msg-publicar"></p>
      <div id="mural-lista">
        ${Array.isArray(posts) && posts.length ? posts.map((p) => htmlPublicacion(p, cfg)).join('') : '<div class="vacio">Aún no hay publicaciones. ¡Sé la primera persona en publicar!</div>'}
      </div>
    </section>`;

  const inputArchivo = document.getElementById('archivo-publicacion');
  inputArchivo.addEventListener('change', () => {
    document.getElementById('nombre-archivo-pub').textContent = inputArchivo.files[0] ? inputArchivo.files[0].name : 'Ninguno seleccionado';
  });

  document.getElementById('form-publicar').addEventListener('submit', async (e) => {
    e.preventDefault();
    const msg = document.getElementById('msg-publicar');
    const archivo = inputArchivo.files[0];
    if (!archivo) { msg.textContent = 'Elige primero una foto o un video.'; return; }
    if (archivo.type.startsWith('video')) {
      const dur = await duracionVideo(archivo);
      if (dur && dur > maxVideo + 1) { msg.textContent = `El video dura ${Math.round(dur)} s y el máximo es ${maxVideo} s. Recórtalo e inténtalo de nuevo.`; return; }
    }
    msg.textContent = 'Publicando…';
    const fd = new FormData(e.target);          // incluye "texto"
    fd.append('archivo', archivo);
    const r = await fetch(`${API}/publicaciones`, { method: 'POST', headers: headersAuth(), body: fd });
    const d = await r.json();
    if (!r.ok) { msg.textContent = d.error || 'No se pudo publicar'; return; }
    renderMural();
  });

  const lista = document.getElementById('mural-lista');
  lista.querySelectorAll('[data-like]').forEach((b) => b.addEventListener('click', async () => {
    const { ok, data } = await apiPost(`/publicaciones/${b.dataset.like}/me-gusta`);
    if (!ok) { alert(data.error || 'No se pudo'); return; }
    b.querySelector('span').textContent = data.likes;
    b.classList.toggle('me-gusta-activo', data.me_gusta);
  }));
  lista.querySelectorAll('[data-borrar-pub]').forEach((b) => b.addEventListener('click', async () => {
    if (!confirm('¿Eliminar esta publicación?')) return;
    await apiDelete(`/publicaciones/${b.dataset.borrarPub}`);
    renderMural();
  }));
  lista.querySelectorAll('[data-ver-comentarios]').forEach((b) => b.addEventListener('click', () => alternarComentarios(b.dataset.verComentarios, b)));
}

async function alternarComentarios(id, boton) {
  const caja = document.getElementById(`com-${id}`);
  if (!caja.hidden) { caja.hidden = true; return; }
  caja.hidden = false;
  const pintar = (lista) => {
    caja.innerHTML = `
      <div class="lista-comentarios">${lista.length ? lista.map((c) => `<p><strong>${esc(c.nombre)}:</strong> ${esc(c.texto)}</p>`).join('') : '<small>Sé la primera persona en comentar.</small>'}</div>
      <form class="form-comentario"><input name="texto" maxlength="300" placeholder="Escribe un comentario…" autocomplete="off"><button class="btn-mini" type="submit">Enviar</button></form>`;
    caja.querySelector('form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const texto = e.target.elements.texto.value.trim();
      if (!texto) return;
      const { ok, data } = await apiPost(`/publicaciones/${id}/comentarios`, { texto });
      if (!ok) { alert(data.error || 'No se pudo comentar'); return; }
      const nuevos = await apiGet(`/publicaciones/${id}/comentarios`);
      pintar(nuevos);
      boton.querySelector('span').textContent = nuevos.length;
    });
  };
  pintar(await apiGet(`/publicaciones/${id}/comentarios`));
}

function cablearAccionesTarjetas(cont) {
  cont.querySelectorAll('[data-aceptar]').forEach((b) => b.addEventListener('click', async () => { await apiPost(`/amigos/solicitudes/${b.dataset.aceptar}/aceptar`); seleccionarSeccion(document.querySelector('.item-menu.activo').dataset.seccion); }));
  cont.querySelectorAll('[data-rechazar]').forEach((b) => b.addEventListener('click', async () => { await apiPost(`/amigos/solicitudes/${b.dataset.rechazar}/rechazar`); seleccionarSeccion(document.querySelector('.item-menu.activo').dataset.seccion); }));
  cont.querySelectorAll('[data-agregar]').forEach((b) => b.addEventListener('click', async () => {
    const { ok, data } = await apiPost(`/usuarios/${b.dataset.agregar}/solicitar`);
    b.textContent = ok ? 'Solicitud pendiente ✓' : (data.error || 'Error');
    b.disabled = true;
    if (ok) mostrarToast('Solicitud enviada', 'La persona desaparecerá de Conocer mientras esté pendiente.');
  }));
  cont.querySelectorAll('[data-chat]').forEach((b) => b.addEventListener('click', () => abrirChatCon(b.dataset.chat)));
  cont.querySelectorAll('[data-ver-perfil]').forEach((b) => b.addEventListener('click', () => verPerfil(b.dataset.verPerfil)));
  cont.querySelectorAll('[data-eliminar-amigo]').forEach((b) => b.addEventListener('click', async () => { await apiDelete(`/amigos/${b.dataset.eliminarAmigo}`); seleccionarSeccion('amigos'); }));
  cont.querySelectorAll('[data-bloquear]').forEach((b) => b.addEventListener('click', async () => { if (confirm('¿Bloquear a esta persona?')) { await apiPost(`/usuarios/${b.dataset.bloquear}/bloquear`); seleccionarSeccion(document.querySelector('.item-menu.activo').dataset.seccion); } }));
  cont.querySelectorAll('[data-reportar]').forEach((b) => b.addEventListener('click', async () => {
    const motivo = prompt('¿Por qué reportas a esta persona? (acoso, spam, suplantación, contenido inapropiado, amenazas, estafa, perfil falso, otro)');
    if (!motivo) return;
    const descripcion = prompt('Describe lo ocurrido (opcional):') || '';
    await apiPost(`/usuarios/${b.dataset.reportar}/reportar`, { motivo, descripcion });
    alert('Reporte enviado. El equipo de moderación lo revisará.');
  }));
}

/* ---------- Amigos ---------- */
async function renderAmigos(cont) {
  cont.innerHTML = `
    <h2>👥 Amigos</h2>
    <div class="tabs-internas">
      <button class="tab-interna activa" data-tab="amigos">Mis amigos</button>
      <button class="tab-interna" data-tab="recibidas">Solicitudes recibidas</button>
      <button class="tab-interna" data-tab="enviadas">Solicitudes enviadas</button>
      <button class="tab-interna" data-tab="sugerencias">Sugerencias</button>
    </div>
    <div id="amigos-contenido">Cargando…</div>
  `;
  async function cargar(tab) {
    cont.querySelectorAll('.tab-interna').forEach((t) => t.classList.toggle('activa', t.dataset.tab === tab));
    const destino = document.getElementById('amigos-contenido');
    if (tab === 'amigos') {
      const amigos = await apiGet('/amigos');
      destino.innerHTML = amigos.length ? amigos.map((a) => tarjetaPersona(a, `<button class="btn-mini" data-chat="${a.id}">Chat</button><button class="btn-mini peligro" data-eliminar-amigo="${a.id}">Eliminar</button><button class="btn-mini peligro" data-bloquear="${a.id}">Bloquear</button>`)).join('') : '<div class="vacio">Todavía no tienes amigos agregados.</div>';
    } else if (tab === 'recibidas') {
      const solicitudes = await apiGet('/amigos/solicitudes');
      destino.innerHTML = solicitudes.length ? solicitudes.map((s) => tarjetaPersona({ id: s.usuario_id, nombre: s.nombre, ciudad: s.ciudad }, `<button class="btn-mini" data-aceptar="${s.id}">Aceptar</button><button class="btn-mini peligro" data-rechazar="${s.id}">Rechazar</button>`)).join('') : '<div class="vacio">No tienes solicitudes pendientes.</div>';
    } else if (tab === 'enviadas') {
      const enviadas = await apiGet('/amigos/solicitudes/enviadas');
      destino.innerHTML = enviadas.length ? enviadas.map((s) => tarjetaPersona({ id: s.usuario_id, nombre: s.nombre, ciudad: s.ciudad }, `<span class="estado-conexion">Pendiente</span>`)).join('') : '<div class="vacio">No has enviado solicitudes.</div>';
    } else {
      const sugerencias = await apiGet('/amigos/sugerencias');
      destino.innerHTML = sugerencias.length ? sugerencias.map((s) => tarjetaPersona(s, `<button class="btn-mini" data-agregar="${s.id}">Agregar</button><button class="btn-mini" data-chat="${s.id}">Chat</button>`)).join('') : '<div class="vacio">No hay sugerencias todavía.</div>';
    }
    cablearAccionesTarjetas(cont);
  }
  cont.querySelectorAll('.tab-interna').forEach((t) => t.addEventListener('click', () => cargar(t.dataset.tab)));
  cargar('amigos');
}

/* ---------- Conocer ---------- */
async function renderConocer(cont) {
  cont.innerHTML = '<h2>🔎 Conocer</h2><p>Buscando personas cerca de ti…</p>';
  const personas = await apiGet('/conocer');
  cont.innerHTML = `
    <h2>🔎 Conocer</h2>
    ${personas.length ? personas.map((p) => tarjetaPersona(
      { ...p, ciudad: p.distancia_aproximada || p.ciudad },
      `<button class="btn-mini" data-agregar="${p.id}">Agregar</button><button class="btn-mini" data-chat="${p.id}">Chat</button><button class="btn-mini peligro" data-reportar="${p.id}">Reportar</button>`
    )).join('') : '<div class="vacio">Todavía no hay personas para mostrarte. Completa tu ciudad en Ajustes, o espera a que se registren más personas.</div>'}
  `;
  cablearAccionesTarjetas(cont);
}

/* ---------- Chat ---------- */
// Lista de la izquierda: conversaciones + TODOS tus amigos (aunque aun no hayas escrito)
// + personas con solicitud pendiente (enviada o recibida). Se actualiza sola.
async function datosListaChat() {
  const [convs, amigos, recibidas, enviadas] = await Promise.all([
    apiGet('/chat/conversaciones'), apiGet('/amigos'), apiGet('/amigos/solicitudes'), apiGet('/amigos/solicitudes/enviadas'),
  ]);
  const lista = (x) => (Array.isArray(x) ? x : []);
  const mapa = new Map();
  lista(convs).forEach((c) => mapa.set(c.otro_id, {
    id: c.otro_id, nombre: c.otro_nombre, ultimo: c.ultimo_mensaje, ultimo_en: c.ultimo_mensaje_en,
    no_leidos: c.no_leidos || 0, en_linea: c.en_linea, etiqueta: '',
  }));
  const poner = (id, nombre, etiqueta, enLinea) => {
    const e = mapa.get(id);
    if (e) { if (!e.etiqueta) e.etiqueta = etiqueta; return; }
    mapa.set(id, { id, nombre, ultimo: null, ultimo_en: null, no_leidos: 0, en_linea: !!enLinea, etiqueta });
  };
  lista(amigos).forEach((a) => poner(a.id, a.nombre, 'Amigo', a.en_linea));
  lista(recibidas).forEach((r) => poner(r.usuario_id, r.nombre, 'Quiere ser tu amigo', false));
  lista(enviadas).forEach((r) => poner(r.usuario_id, r.nombre, 'Solicitud enviada', false));
  return [...mapa.values()].sort((x, y) =>
    (y.no_leidos > 0) - (x.no_leidos > 0)
    || (new Date(y.ultimo_en || 0)) - (new Date(x.ultimo_en || 0))
    || String(x.nombre).localeCompare(String(y.nombre)));
}

function htmlListaChat(items) {
  if (!items.length) return '<div class="vacio" style="margin:8px;">Aún no tienes amigos. Agrega a alguien desde Conocer o Amigos y aparecerá aquí automáticamente.</div>';
  return items.map((c) => `
    <button class="item-conversacion ${window.__chatAbiertoCon === c.id ? 'activa' : ''}" data-abrir-chat="${c.id}">
      <strong><span class="punto-presencia" data-presencia="${c.id}">${c.en_linea ? '🟢' : '⚪'}</span> ${esc(c.nombre)}
        ${c.no_leidos > 0 ? `<span class="contador-campana">${c.no_leidos}</span>` : ''}</strong>
      <small>${esc([c.etiqueta, c.ultimo ? String(c.ultimo).slice(0, 28) : ''].filter(Boolean).join(' · ') || 'Sin mensajes todavía')}</small>
    </button>`).join('');
}

function cablearListaChat() {
  document.querySelectorAll('#chat-lista [data-abrir-chat]').forEach((b) => b.addEventListener('click', () => abrirChatCon(b.dataset.abrirChat)));
}

// Actualiza SOLO la lista de la izquierda (sin tocar la conversacion abierta)
async function refrescarListaChat() {
  const caja = document.getElementById('chat-lista');
  if (!caja) return;
  caja.innerHTML = htmlListaChat(await datosListaChat());
  cablearListaChat();
}

async function renderChat(cont) {
  const items = await datosListaChat();
  cont.innerHTML = `
    <h2>💬 Chat</h2>
    <div class="chat-layout">
      <div class="chat-lista" id="chat-lista">${htmlListaChat(items)}</div>
      <div class="chat-ventana" id="chat-ventana">
        <div class="vacio">Selecciona una conversación.</div>
      </div>
    </div>
  `;
  cablearListaChat();
  if (window.__chatAbiertoCon) abrirChatCon(window.__chatAbiertoCon);
}

// Contadores del menu: mensajes sin leer (Chat) y solicitudes recibidas (Amigos)
async function actualizarBadges() {
  if (!getToken()) return;
  const [convs, rec] = await Promise.all([apiGet('/chat/conversaciones'), apiGet('/amigos/solicitudes')]);
  const noLeidos = Array.isArray(convs) ? convs.reduce((t, c) => t + (c.no_leidos || 0), 0) : 0;
  const pendientes = Array.isArray(rec) ? rec.length : 0;
  const bc = document.getElementById('badge-chat'); if (bc) bc.textContent = noLeidos > 0 ? noLeidos : '';
  const ba = document.getElementById('badge-amigos'); if (ba) ba.textContent = pendientes > 0 ? pendientes : '';
  document.title = noLeidos > 0 ? `(${noLeidos}) ENLAZADOS — Plataforma de Citas` : 'ENLAZADOS — Plataforma de Citas';
}
setInterval(actualizarBadges, 60000);

async function abrirChatCon(otroId) {
  // Si no estamos en la seccion Chat, nos cambiamos a ella primero
  if (!document.getElementById('chat-ventana')) {
    document.querySelectorAll('.item-menu').forEach((b) => b.classList.toggle('activo', b.dataset.seccion === 'chat'));
    await renderChat(document.getElementById('contenido-panel'));
  }
  window.__chatAbiertoCon = otroId;
  document.querySelectorAll('.item-conversacion').forEach((b) => b.classList.toggle('activa', b.dataset.abrirChat === otroId));

  const data = await apiGet(`/chat/${otroId}/mensajes`);
  if (data.error) { document.getElementById('chat-ventana').innerHTML = `<div class="vacio">${data.error}</div>`; return; }

  socket?.emit('chat:unirse', { otroId });
  window.__conversacionAbierta = data.conversacion_id;

  const ventana = document.getElementById('chat-ventana');
  const puedoEnviarLibre = data.estado_solicitud === 'aceptada' || data.iniciada_por !== miId;
  ventana.innerHTML = `
    <div class="chat-acciones-superiores"><strong>Chat privado</strong><div><button class="btn-mini" type="button" id="btn-chat-llamada" title="Llamada de voz">📞</button><button class="btn-mini" type="button" id="btn-chat-video" title="Videollamada">🎥</button></div></div>
    <div class="chat-mensajes" id="chat-mensajes"></div>
    <small id="chat-escribiendo" style="min-height:1.2em;color:#8b87a3;"></small>

    <form id="form-chat" class="form-chat">
      <button type="button" class="btn-adjuntar" id="btn-adjuntar" title="Enviar foto o video">📎</button>
      <input type="file" id="input-adjunto" accept="image/*,video/*" style="display:none;">
      <button type="button" class="btn-adjuntar" id="btn-voz" title="Grabar mensaje de voz">🎙️</button>
      <input name="contenido" placeholder="Escribe un mensaje…" autocomplete="off">
      <button type="submit">➤</button>
    </form>
    <div id="chat-voz-preview" class="chat-voz-preview" hidden></div>
    <p class="limite-mensajes" id="limite-mensajes">${textoContadorMensajes(data)}</p>
  `;
  const cajaMensajes = document.getElementById('chat-mensajes');
  data.mensajes.forEach((m) => pintarMensaje(cajaMensajes, m));
  cajaMensajes.scrollTop = cajaMensajes.scrollHeight;


  const form = document.getElementById('form-chat');
  const inputTexto = form.elements.contenido;
  document.getElementById('btn-chat-llamada').addEventListener('click', () => solicitarLlamadaChat(otroId, 'voz'));
  document.getElementById('btn-chat-video').addEventListener('click', () => solicitarLlamadaChat(otroId, 'video'));
  let grabadoraVoz = null, fragmentosVoz = [];
  document.getElementById('btn-voz').addEventListener('click', async (ev) => {
    const boton = ev.currentTarget;
    if (grabadoraVoz?.state === 'recording') { grabadoraVoz.stop(); boton.textContent = '🎙️'; return; }
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) { mostrarToast('Mensaje de voz', 'Tu navegador no permite grabar audio.'); return; }
    try {
      const streamVoz = await navigator.mediaDevices.getUserMedia({ audio: true });
      fragmentosVoz = [];
      const opcionesGrabacion = MediaRecorder.isTypeSupported('audio/webm') ? { mimeType:'audio/webm' } : undefined;
      grabadoraVoz = new MediaRecorder(streamVoz, opcionesGrabacion);
      grabadoraVoz.ondataavailable = (e) => { if (e.data.size) fragmentosVoz.push(e.data); };
      grabadoraVoz.onstop = () => {
        streamVoz.getTracks().forEach((t) => t.stop());
        const blob = new Blob(fragmentosVoz, { type: (grabadoraVoz.mimeType || 'audio/webm').split(';')[0] });
        const preview = document.getElementById('chat-voz-preview'); if (!preview) return;
        const url = URL.createObjectURL(blob); preview.hidden = false;
        preview.innerHTML = `<audio controls src="${url}"></audio><button class="btn-mini" type="button" id="btn-voz-enviar">Enviar audio</button><button class="btn-mini peligro" type="button" id="btn-voz-descartar">Descartar</button>`;
        document.getElementById('btn-voz-enviar').addEventListener('click', async () => {
          const fd = new FormData(); fd.append('archivo', blob, 'mensaje.webm');
          const resp = await fetch(`${API}/chat/${otroId}/archivo`, { method:'POST', headers:headersAuth(), body:fd }); const d = await resp.json();
          if (!resp.ok) { mostrarToast('Mensaje de voz', d.error || 'No se pudo enviar.'); return; }
          preview.hidden = true; preview.replaceChildren(); URL.revokeObjectURL(url);
        });
        document.getElementById('btn-voz-descartar').addEventListener('click', () => { preview.hidden = true; preview.replaceChildren(); URL.revokeObjectURL(url); });
      };
      grabadoraVoz.start(); boton.textContent = '⏹️'; mostrarToast('Grabando audio', 'Presiona detener para escuchar y enviar el mensaje.');
    } catch { mostrarToast('Mensaje de voz', 'No se pudo acceder al micrófono. Revisa los permisos del navegador.'); }
  });
  let escribiendoTimeout;
  inputTexto.addEventListener('input', () => {
    socket?.emit('chat:escribiendo', { otroId });
  });

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const contenido = inputTexto.value.trim();
    if (!contenido) return;
    socket?.emit('chat:mensaje', { otroId, contenido }, (resp) => {
      if (resp?.error) {
        alert(resp.error);
        return;
      }
      inputTexto.value = '';
      refrescarContadorChat(otroId);
    });
  });

  document.getElementById('btn-adjuntar').addEventListener('click', () => document.getElementById('input-adjunto').click());
  document.getElementById('input-adjunto').addEventListener('change', async (e) => {
    const archivo = e.target.files[0];
    if (!archivo) return;
    const form = new FormData();
    form.append('archivo', archivo);
    const r = await fetch(`${API}/chat/${otroId}/archivo`, { method: 'POST', headers: headersAuth(), body: form });
    const data2 = await r.json();
    if (!r.ok) { alert(data2.error || 'Error al enviar el archivo'); return; }
    // El servidor entrega el mensaje por la sala Socket.IO, igual que los de texto.
  });

  window.__chatOtroIdEnviado = otroId;
  // al abrir el chat los mensajes quedan leidos: se actualizan contadores y lista
  actualizarBadges();
  refrescarListaChat();
}

function textoContadorMensajes(data) {
  if (data.periodo_prueba_activo) return `Tu prueba gratis está activa. Te quedan ${data.dias_prueba_restantes} días para chatear sin consumir monedas.`;
  if (data.mensajes_gratis_restantes > 0) return `Te quedan ${data.mensajes_gratis_restantes} mensaje(s) gratis en esta conversación.`;
  if (data.mensajes_restantes_bloque_pagado > 0) return `Te quedan ${data.mensajes_restantes_bloque_pagado} mensaje(s) del bloque pagado (1 moneda = ${data.mensajes_por_moneda} mensajes).`;
  return `Tus mensajes gratis se acabaron: el siguiente mensaje usa 1 moneda (= ${data.mensajes_por_moneda} mensajes).`;
}

async function refrescarContadorChat(otroId) {
  const data = await apiGet(`/chat/${otroId}/mensajes`);
  const el = document.getElementById('limite-mensajes');
  if (el && !data.error) el.textContent = textoContadorMensajes(data);
  const perfil = await apiGet('/perfil/mio');
  if (!perfil.error) { window.__pruebaActiva = Boolean(perfil.prueba_activa); document.getElementById('saldo-monedas-panel').textContent = perfil.prueba_activa ? 'GRATIS' : `🪙 ${perfil.saldo_monedas ?? 0}`; }
}

function pintarMensaje(contenedor, m) {
  const propio = m.remitente_id === miId;
  let contenido = '';
  if (m.tipo === 'foto') contenido = `<img src="${esc(m.ruta_archivo)}">`;
  else if (m.tipo === 'video') contenido = `<video src="${esc(m.ruta_archivo)}" controls></video>`;
  else if (m.tipo === 'audio') contenido = `<audio src="${esc(m.ruta_archivo)}" controls preload="metadata"></audio>`;
  else contenido = (m.contenido || '').replace(/</g, '&lt;');
  const div = document.createElement('div');
  div.className = `burbuja ${propio ? 'propia' : ''}`;
  div.innerHTML = contenido;
  if (m.creado_en) {
    const fecha = new Date(m.creado_en);
    if (Number.isFinite(fecha.getTime())) {
      const dia = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(fecha);
      if (contenedor.dataset.ultimoDiaMensaje !== dia) {
        const separador = document.createElement('div'); separador.className = 'chat-separador-dia';
        separador.textContent = fecha.toLocaleDateString('es-CO', { timeZone: 'America/Bogota', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
        contenedor.appendChild(separador); contenedor.dataset.ultimoDiaMensaje = dia;
      }
      const hora = document.createElement('small'); hora.className = 'chat-hora'; hora.textContent = fecha.toLocaleTimeString('es-CO', { timeZone: 'America/Bogota', hour: '2-digit', minute: '2-digit' });
      div.appendChild(hora);
    }
  }
  contenedor.appendChild(div);
}

function pintarMensajeSiCorresponde(m) {
  const cajaMensajes = document.getElementById('chat-mensajes');
  if (!cajaMensajes) return;
  pintarMensaje(cajaMensajes, m);
  cajaMensajes.scrollTop = cajaMensajes.scrollHeight;
}

/* ---------- Videollamada aleatoria ---------- */
let limiteLlamadaSeg = 300, llamadaEsGratis = true, buscandoContinuo = false, pc = null, streamLocal = null, otroEnLlamada = null, salaLlamadaActual = null, iniciadorLlamada = false, cronometroLlamada = null, segundosLlamada = 0;

async function renderVideollamada(cont) {
  const estado = await apiGet('/llamadas/puedo-llamar');
  cont.innerHTML = `
    <h2>📹 Videollamada aleatoria</h2>
    <p>${estado.prueba_activa ? `🎁 Prueba gratis activa: ${estado.dias_prueba_restantes} días restantes, hasta ${new Date(`${estado.prueba_hasta}T12:00:00-05:00`).toLocaleDateString('es-CO')}.` : `Llamadas gratis restantes: <strong>${estado.llamadas_gratis_restantes}</strong>`}
       ${estado.prueba_activa ? '· Videollamadas ilimitadas' : `(de ${Math.round(estado.duracion_gratis_segundos / 60)} min cada una)`} · Saldo: ${estado.prueba_activa ? 'GRATIS' : `🪙 ${estado.saldo_monedas}`}
       ${estado.llamadas_gratis_restantes === 0 ? `· Alcanza para ${estado.minutos_disponibles_con_monedas} min` : ''}</p>
    ${!estado.puede_llamar ? '<div class="vacio">Has utilizado tus llamadas gratuitas. Recarga monedas para continuar.</div>' : `
      <div class="video-contenedor">
        <video id="video-remoto" autoplay playsinline></video>
        <video id="video-local" autoplay playsinline muted></video>
      </div>
      <div class="video-controles">
        <button class="btn-primario" id="btn-buscar-llamada" style="max-width:220px;">Buscar persona</button>
        <button class="btn-mini" id="btn-cambiar-persona" style="display:none;">🔄 Cambiar persona</button>
        <button class="btn-mini peligro" id="btn-colgar" style="display:none;">Colgar</button>
      </div>
      <p id="estado-llamada" style="margin-top:10px;color:#8b87a3;"></p>
    `}
  `;
  if (!estado.puede_llamar) return;

  limiteLlamadaSeg = estado.prueba_activa ? 0 : estado.llamadas_gratis_restantes > 0 ? estado.duracion_gratis_segundos : estado.minutos_disponibles_con_monedas * 60;
  llamadaEsGratis = Boolean(estado.prueba_activa || estado.llamadas_gratis_restantes > 0);
  llamadaEsGratis = Boolean(estado.prueba_activa || estado.llamadas_gratis_restantes > 0);

  document.getElementById('btn-buscar-llamada').addEventListener('click', async () => {
    buscandoContinuo = true;
    try {
      streamLocal = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
      document.getElementById('video-local').srcObject = streamLocal;
    } catch (err) {
      document.getElementById('estado-llamada').textContent = avisoCamara(err);
      return;
    }
    document.getElementById('estado-llamada').textContent = 'Buscando a alguien disponible…';
    document.getElementById('btn-buscar-llamada').style.display = 'none';
    const bc = document.getElementById('btn-colgar');
    bc.textContent = 'Cancelar búsqueda'; bc.style.display = 'inline-block';
    socket?.emit('llamada:buscar');
  });

  document.getElementById('btn-colgar').addEventListener('click', () => {
    buscandoContinuo = false;
    if (otroEnLlamada) { finalizarLlamada(true); return; }
    // todavia no hay llamada: es "cancelar busqueda"
    socket.emit('llamada:cancelar-busqueda');
    streamLocal?.getTracks().forEach((t) => t.stop()); streamLocal = null;
    document.getElementById('btn-buscar-llamada').style.display = 'inline-block';
    document.getElementById('btn-buscar-llamada').disabled = false;
    document.getElementById('btn-colgar').style.display = 'none';
    document.getElementById('estado-llamada').textContent = 'Búsqueda cancelada.';
  });
  document.getElementById('btn-cambiar-persona').addEventListener('click', async (e) => {
    if (!otroEnLlamada || e.currentTarget.disabled) return;
    const boton = e.currentTarget; boton.disabled = true;
    const r = await emitirAck('llamada:cambiar', { otroId: otroEnLlamada });
    if (r.error) { boton.disabled = false; mostrarToast('Videollamada', r.error); return; }
    buscandoContinuo = true;
    await finalizarLlamada(false);
    const estado = document.getElementById('estado-llamada'); if (estado) estado.textContent = 'Buscando otra persona…';
    boton.disabled = false;
    await continuarBusqueda();
  });
}

function escucharEventosLlamada() {
  socket.on('llamada:error', ({ mensaje }) => {
    buscandoContinuo = false;
    streamLocal?.getTracks().forEach((track) => track.stop());
    streamLocal = null;
    const buscar = document.getElementById('btn-buscar-llamada');
    const colgar = document.getElementById('btn-colgar');
    if (buscar) { buscar.style.display = 'inline-block'; buscar.disabled = false; }
    if (colgar) colgar.style.display = 'none';
    const estado = document.getElementById('estado-llamada');
    if (estado) estado.textContent = mensaje || 'No puedes iniciar una llamada en este momento.';
  });
  socket.on('llamada:buscando', () => {
    const el = document.getElementById('estado-llamada');
    if (el) el.textContent = buscandoContinuo ? 'No encontramos otra persona en este momento. Seguimos buscando…' : 'Buscando a alguien disponible…';
  });

  socket.on('llamada:encontrada', async ({ otroId, salaLlamada, iniciador }) => {
    otroEnLlamada = otroId; salaLlamadaActual = salaLlamada; iniciadorLlamada = iniciador;
    const el = document.getElementById('estado-llamada');
    if (el) el.textContent = 'Persona encontrada, conectando…';
    document.getElementById('btn-buscar-llamada').style.display = 'none';
    const cambiar = document.getElementById('btn-cambiar-persona'); if (cambiar) cambiar.style.display = 'inline-block';
    { const bc2 = document.getElementById('btn-colgar'); bc2.textContent = 'Colgar'; bc2.style.display = 'inline-block'; }

    pc = new RTCPeerConnection(ICE);
    streamLocal.getTracks().forEach((t) => pc.addTrack(t, streamLocal));
    pc.ontrack = (e) => { document.getElementById('video-remoto').srcObject = e.streams[0]; };
    pc.onicecandidate = (e) => {
      if (e.candidate) socket.emit('llamada:senial', { salaLlamada, otroId, datos: { tipo: 'candidate', candidate: e.candidate } });
    };

    if (iniciador) {
      const oferta = await pc.createOffer();
      await pc.setLocalDescription(oferta);
      socket.emit('llamada:senial', { salaLlamada, otroId, datos: { tipo: 'offer', sdp: oferta } });
    }

    segundosLlamada = 0;
    cronometroLlamada = setInterval(() => {
      segundosLlamada++;
      if (el) el.textContent = `En llamada — ${segundosLlamada}s`;
      if (limiteLlamadaSeg > 0 && segundosLlamada >= limiteLlamadaSeg) {
        // tope de la llamada (gratis o minutos pagados): termina y sigue buscando
        finalizarLlamada(true).then(() => { if (buscandoContinuo) continuarBusqueda(); });
      }
    }, 1000);
  });

  socket.on('llamada:senial', async ({ de, datos }) => {
    if (!pc) return;
    if (datos.tipo === 'offer') {
      await pc.setRemoteDescription(new RTCSessionDescription(datos.sdp));
      const respuesta = await pc.createAnswer();
      await pc.setLocalDescription(respuesta);
      socket.emit('llamada:senial', { salaLlamada: salaLlamadaActual, otroId: de, datos: { tipo: 'answer', sdp: respuesta } });
    } else if (datos.tipo === 'answer') {
      await pc.setRemoteDescription(new RTCSessionDescription(datos.sdp));
    } else if (datos.tipo === 'candidate') {
      try { await pc.addIceCandidate(datos.candidate); } catch (err) { /* ignorar candidatos tardios */ }
    }
  });

  socket.on('llamada:finalizada-por-otro', async () => {
    await finalizarLlamada(false);
    // La otra persona colgo: yo sigo en la busqueda automaticamente (si aun puedo llamar)
    if (buscandoContinuo) continuarBusqueda();
  });
}

async function continuarBusqueda() {
  const estado = await apiGet('/llamadas/puedo-llamar');
  const el = document.getElementById('estado-llamada');
  if (!estado.puede_llamar) {
    buscandoContinuo = false;
    if (el) el.textContent = 'Has utilizado tus llamadas gratuitas. Recarga monedas para continuar.';
    return;
  }
  limiteLlamadaSeg = estado.prueba_activa ? 0 : estado.llamadas_gratis_restantes > 0 ? estado.duracion_gratis_segundos : estado.minutos_disponibles_con_monedas * 60;
  try {
    streamLocal = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
    const vl = document.getElementById('video-local');
    if (vl) vl.srcObject = streamLocal;
  } catch (err) { buscandoContinuo = false; return; }
  if (el) el.textContent = 'Buscando a otra persona…';
  const cambiar = document.getElementById('btn-cambiar-persona'); if (cambiar) cambiar.style.display = 'none';
  document.getElementById('btn-buscar-llamada').style.display = 'none';
  const bcc = document.getElementById('btn-colgar');
  bcc.textContent = 'Cancelar búsqueda'; bcc.style.display = 'inline-block';
  socket.emit('llamada:buscar');
}

async function finalizarLlamada(avisarAlOtro) {
  clearInterval(cronometroLlamada);
  if (avisarAlOtro && otroEnLlamada) socket.emit('llamada:finalizar', { otroId: otroEnLlamada });
  if (otroEnLlamada) {
    await apiPost('/llamadas', { usuario2_id: otroEnLlamada, tipo: 'video', duracion_segundos: segundosLlamada });
  }
  pc?.close(); pc = null;
  streamLocal?.getTracks().forEach((t) => t.stop()); streamLocal = null;
  otroEnLlamada = null; salaLlamadaActual = null;
  const videoRemoto = document.getElementById('video-remoto');
  const videoLocal = document.getElementById('video-local');
  if (videoRemoto) videoRemoto.srcObject = null;
  if (videoLocal) videoLocal.srcObject = null;
  const btnBuscar = document.getElementById('btn-buscar-llamada');
  const btnColgar = document.getElementById('btn-colgar');
  const btnCambiar = document.getElementById('btn-cambiar-persona');
  if (btnBuscar) { btnBuscar.style.display = 'inline-block'; btnBuscar.disabled = false; }
  if (btnColgar) btnColgar.style.display = 'none';
  if (btnCambiar) btnCambiar.style.display = 'none';
  const el = document.getElementById('estado-llamada');
  if (el) el.textContent = 'Llamada finalizada.';
}

/* ---------- Monedas ---------- */
const ETIQUETA_ESTADO = { pendiente: 'Pendiente', aprobada: 'Aprobado', rechazada: 'Rechazado' };
const formatoCOP = (n) => '$' + Number(n).toLocaleString('es-CO');

async function renderMonedas(cont) {
  const [saldo, solicitudes, compras, cfg] = await Promise.all([
    apiGet('/monedas/saldo'), apiGet('/monedas/mis-solicitudes'), apiGet('/monedas/mis-compras'),
    apiGet('/configuracion-publica'),
  ]);
  const minutosPor5 = Number(cfg.minutos_por_5_monedas || 3);
  const paquetes = [5, 10, 15, 20].map((m) => ({
    monedas: m, precio: Number(cfg[`precio_monedas_${m}`] || 0), minutos: (m / 5) * minutosPor5,
  }));

  cont.innerHTML = `
    <h2>🪙 Recargar monedas</h2>
    <p>Tu saldo actual: <strong>${saldo.saldo}</strong> monedas</p>

    <h3>Comprar monedas</h3>
    <div class="paquetes-monedas">
      ${paquetes.map((p) => `
        <label class="paquete-moneda">
          <input type="radio" name="paquete" value="${p.monedas}" data-precio="${p.precio}">
          <strong>${p.monedas} monedas</strong>
          <span>${formatoCOP(p.precio)} COP</span>
          <small>${p.minutos} min de videollamada</small>
        </label>
      `).join('')}
    </div>
    <div class="acciones-compra">
      <a class="btn-primario btn-enlace" id="btn-comprar-wompi" href="${cfg.wompi_link}" target="_blank" rel="noopener">Comprar monedas</a>
    </div>
    <p class="nota-pago">Después de pagar en Wompi, sube tu comprobante abajo para que el administrador acredite tus monedas.
      ¿No puedes pagar por el enlace? Envía el dinero por <strong>Nequi al ${cfg.nequi_numero}</strong> y sube el pantallazo.</p>

    <h3>Subir comprobante de pago</h3>
    <form id="form-comprobante" class="form-panel">
      <label>Método de pago
        <select name="metodo">
          <option value="wompi">Wompi (enlace de pago)</option>
          <option value="nequi">Nequi (${cfg.nequi_numero})</option>
        </select>
      </label>
      <label>Monedas que compraste
        <select name="cantidad">
          ${paquetes.map((p) => `<option value="${p.monedas}">${p.monedas} monedas — ${formatoCOP(p.precio)}</option>`).join('')}
        </select>
      </label>
      <label>Valor que pagaste (COP)
        <input name="monto_declarado" type="number" min="0" placeholder="Ej: 6000">
      </label>
      <label>Pantallazo del comprobante
        <input name="comprobante" type="file" accept="image/*,application/pdf" required>
      </label>
      <button type="submit" class="btn-primario" style="max-width:240px;">Enviar comprobante</button>
    </form>
    <p id="msg-comprobante"></p>

    <h3>Mis compras</h3>
    ${compras.length ? `
      <table class="tabla-panel">
        <thead><tr><th>Método</th><th>Solicitadas</th><th>Acreditadas</th><th>Estado</th><th>Fecha</th></tr></thead>
        <tbody>${compras.map((c) => `<tr><td>${esc(c.metodo)}</td><td>${c.cantidad_solicitada}</td><td>${c.cantidad_aprobada ?? '—'}</td><td>${ETIQUETA_ESTADO[c.estado] || c.estado}</td><td>${new Date(c.creado_en).toLocaleDateString()}</td></tr>`).join('')}</tbody>
      </table>` : '<div class="vacio">Aún no has enviado comprobantes.</div>'}

    <h3 style="margin-top:28px;">Solicitar monedas al administrador</h3>
    <form id="form-solicitar-monedas" class="form-panel">
      <input name="cantidad" type="number" min="1" placeholder="Cantidad de monedas" required>
      <textarea name="mensaje" placeholder="Mensaje para el administrador (opcional)"></textarea>
      <button type="submit" class="btn-primario" style="max-width:240px;">Enviar solicitud</button>
    </form>
    <p id="msg-monedas"></p>

    <h3>Mis solicitudes</h3>
    ${solicitudes.length ? `
      <table class="tabla-panel">
        <thead><tr><th>Cantidad</th><th>Estado</th><th>Fecha</th></tr></thead>
        <tbody>${solicitudes.map((s) => `<tr><td>${s.cantidad_solicitada}</td><td>${ETIQUETA_ESTADO[s.estado] || s.estado}</td><td>${new Date(s.creado_en).toLocaleDateString()}</td></tr>`).join('')}</tbody>
      </table>` : '<div class="vacio">Aún no has solicitado monedas.</div>'}
  `;

  document.getElementById('form-comprobante').addEventListener('submit', async (e) => {
    e.preventDefault();
    const msg = document.getElementById('msg-comprobante');
    const fd = new FormData(e.target);
    const r = await fetch(`${API}/monedas/comprar`, { method: 'POST', headers: headersAuth(), body: fd });
    const data = await r.json();
    msg.textContent = r.ok ? data.mensaje : (data.error || 'Error al enviar el comprobante');
    if (r.ok) renderMonedas(cont);
  });

  document.getElementById('form-solicitar-monedas').addEventListener('submit', async (e) => {
    e.preventDefault();
    const { ok, data } = await apiPost('/monedas/solicitar', formularioAJson(e.target));
    document.getElementById('msg-monedas').textContent = ok ? 'Solicitud enviada. Estado: Pendiente.' : (data.error || 'Error al enviar');
    if (ok) renderMonedas(cont);
  });
}

/* ---------- Informacion (texto editable desde el admin) ---------- */
async function renderInformacion(cont) {
  const cfg = await apiGet('/configuracion-publica');
  const texto = String(cfg.informacion_plataforma || 'Pronto habrá información aquí.').replace(/</g, '&lt;');
  const paquetes = [5, 10, 15, 20].map((m) => `${m} monedas = ${formatoCOP(cfg[`precio_monedas_${m}`] || 0)}`).join(' · ');
  cont.innerHTML = `
    <h2>ℹ️ Información</h2>
    <div class="info-plataforma">${texto.replace(/\n/g, '<br>')}</div>
    <h3>Precios actuales de las monedas</h3>
    <p>${paquetes}</p>
    <p>5 monedas = ${cfg.minutos_por_5_monedas} minutos de videollamada.</p>
    <div class="info-funciones">
      <h3>Cómo usar Enlazados</h3>
      <details><summary>Periodo gratuito y monedas</summary><p>Al registrarte recibes dos meses de acceso gratuito desde tu fecha de registro. Después, algunas funciones consumen monedas. Puedes revisar tu saldo y las opciones de recarga en «Recargar monedas».</p></details>
      <details><summary>Amigos y Conocer</summary><p>En «Conocer» exploras perfiles disponibles y puedes enviar una solicitud de amistad. Mientras está pendiente no puedes enviar otra; si la aceptan, la persona aparece en «Amigos». Las sugerencias excluyen amistades y solicitudes pendientes.</p></details>
      <details><summary>Chat, fotos, videos y mensajes de voz</summary><p>Abre una conversación desde Chat o desde el perfil de un amigo. Puedes enviar texto y archivos, grabar un audio, escucharlo y luego enviarlo. Cada mensaje muestra su fecha y hora.</p></details>
      <details><summary>Llamadas privadas</summary><p>En la conversación puedes iniciar una llamada de voz o videollamada. La otra persona puede aceptar o rechazar; puedes colgar desde la ventana de llamada. La videollamada aleatoria se encuentra en su propia sección.</p></details>
      <details><summary>En vivo, seguidores, videos y regalos</summary><p>Inicia un directo con un título. Los espectadores pueden comentar, enviar corazones gratuitos y regalos con monedas. Puedes seguir perfiles, compartir tu transmisión y moderar comentarios y espectadores. En «Mis seguidores» y «Siguiendo» administras tus listas. Publica videos MP4 de hasta 60 segundos para tus seguidores; puedes reportar videos y el equipo administrador puede revisarlos y retirarlos.</p></details>
      <details><summary>Lugares para salir</summary><p>Escribe un lugar y presiona Enter o «Buscar». También puedes filtrar por categoría. Los resultados provienen de Geoapify y se buscan en la ciudad y zona de tu perfil; usa «Ver ubicación» o «Cómo llegar» para consultar el mapa y la ruta.</p></details>
      <details><summary>Publicaciones y juegos</summary><p>En Inicio puedes publicar fotos y videos, ver publicaciones e interactuar con ellas. En Juegos puedes invitar a otra persona a jugar; las reglas y el costo se muestran antes de iniciar cada partida.</p></details>
    </div>
  `;
}

/* ---------- Lugares ---------- */
async function renderLugares(cont) {
  cont.innerHTML = `
    <h2>📍 Lugares para salir</h2>
    <p id="lugares-ciudad">Buscando lugares de tu ciudad…</p>
    <div class="lugares-controles">
      <label>Buscar lugar <span aria-hidden="true">🔎</span><input id="lugares-buscar" type="search" maxlength="80" placeholder="Escribe hoteles, parques, piscinas…"></label>
      <button id="lugares-buscar-btn" class="btn-primario" type="button" aria-label="Buscar lugares">🔎 Buscar</button>
      <label>Filtrar resultados por categoría <select id="lugares-categoria"><option value="">Todas las categorías</option></select><small>«Todas» muestra cualquier categoría. Elige una para limitar los resultados.</small></label>
      <label>Ruta <select id="lugares-modo"><option value="drive">🚗 Automóvil</option><option value="motorcycle">🏍️ Motocicleta</option><option value="walk">🚶 Caminando</option></select></label>
      <button id="lugares-limpiar-ruta" class="btn-mini" type="button">Limpiar ruta</button>
    </div>
    <div id="mapa-lugares" aria-label="Mapa interactivo de lugares" role="region"></div>
    <div id="lugares-lista" class="lugares-lista"><p>Cargando resultados reales de Geoapify…</p></div>
  `;
  const mapNode = document.getElementById('mapa-lugares');
  const listNode = document.getElementById('lugares-lista');
  const cityNode = document.getElementById('lugares-ciudad');
  if (!window.L) {
    listNode.innerHTML = '<div class="vacio">No se cargó el mapa. Comprueba tu conexión e inténtalo de nuevo.</div>';
    return;
  }

  let perfil = await apiGet('/perfil/mio');
  let map;
  let pins;
  let ruta;
  let places = [];
  const mapEl = L.map(mapNode, { scrollWheelZoom: false });
  map = mapEl;
  L.tileLayer('/mapa/tiles/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: 'Map tiles &copy; <a href="https://www.geoapify.com/" target="_blank" rel="noopener">Geoapify</a> | &copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>',
  }).addTo(map);
  pins = L.layerGroup().addTo(map);
  map.setView([4.5709, -74.2973], 6);

  const category = document.getElementById('lugares-categoria');
  const mode = document.getElementById('lugares-modo');
  const googleUrl = (place, travelMode) => `https://www.google.com/maps/dir/?api=1&destination=${place.lat},${place.lon}&travelmode=${travelMode === 'walk' ? 'walking' : 'driving'}`;
  const safePopup = (place) => `<strong>${esc(place.name)}</strong><br>${esc(place.address)}`;

  let secuenciaBusqueda = 0;
  async function cargarLugares() {
    const secuencia = ++secuenciaBusqueda;
    listNode.innerHTML = '<p>Buscando lugares reales en Geoapify…</p>';
    cityNode.textContent = perfil.ciudad ? `Lugares encontrados en ${perfil.ciudad}${perfil.municipio ? `, ${perfil.municipio}` : ''}` : 'Agrega tu ciudad en Ajustes para buscar lugares.';
    const params = new URLSearchParams();
    if (category.value) params.set('categoria', category.value);
    const search = document.getElementById('lugares-buscar').value.trim();
    if (search) params.set('buscar', search);
    const query = params.toString();
    const qs = query ? `?${query}` : '';
    const data = await apiGet(`/lugares${qs}`);
    if (secuencia !== secuenciaBusqueda) return;
    if (data.error) {
      places = [];
      listNode.innerHTML = `<div class="vacio">${esc(data.error)}</div>`;
      return;
    }
    places = Array.isArray(data.lugares) ? data.lugares : [];
    if (data.centro?.lat && data.centro?.lon) map.setView([data.centro.lat, data.centro.lon], 12);
    if (category.options.length === 1) (data.categorias || []).forEach((value) => category.add(new Option(value, value)));
    pins.clearLayers();
    if (ruta) { map.removeLayer(ruta); ruta = null; }
    places.forEach((place, i) => {
      const marker = L.marker([place.lat, place.lon]).bindPopup(safePopup(place));
      marker.addTo(pins);
      marker.on('click', () => { document.querySelector(`[data-lugar="${i}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); });
    });
    if (places.length) {
      map.fitBounds(L.latLngBounds(places.map((p) => [p.lat, p.lon])), { padding: [24, 24], maxZoom: 14 });
      listNode.innerHTML = places.map((place, i) => `
        <article class="tarjeta-lugar" data-lugar="${i}">
          <h3>${esc(place.name)}</h3>
          <p><strong>Dirección:</strong> ${esc(place.address)}</p>
          <p><strong>Ciudad:</strong> ${esc(place.city)}</p>
          <p><strong>Categoría:</strong> ${esc(place.category)}</p>
          <p>${esc(place.description)}</p>
          <div class="acciones-tarjeta">
            <button class="btn-mini" type="button" data-ver-lugar="${i}">Ver ubicación</button>
            <button class="btn-primario" type="button" data-ruta-lugar="${i}">Cómo llegar ${mode.value === 'walk' ? 'caminando' : mode.value === 'motorcycle' ? 'en motocicleta' : 'en automóvil'}</button>
            <a class="btn-mini btn-enlace" data-google-maps="${i}" href="${googleUrl(place, mode.value)}" target="_blank" rel="noopener">Google Maps</a>
          </div>
        </article>`).join('');
      listNode.querySelectorAll('[data-ver-lugar]').forEach((button) => button.addEventListener('click', () => {
        const p = places[Number(button.dataset.verLugar)];
        map.setView([p.lat, p.lon], 16);
        pins.getLayers()[Number(button.dataset.verLugar)]?.openPopup();
      }));
      listNode.querySelectorAll('[data-ruta-lugar]').forEach((button) => button.addEventListener('click', () => obtenerRuta(Number(button.dataset.rutaLugar))));
    } else {
      listNode.innerHTML = `<div class="vacio">Geoapify no encontró lugares${perfil.ciudad ? ` de esta categoría en ${esc(perfil.ciudad)}` : ''}. Prueba otra categoría o revisa tu ciudad en Ajustes.</div>`;
    }
    setTimeout(() => map.invalidateSize(), 50);
  }

  async function obtenerRuta(index) {
    const destino = places[index];
    if (!navigator.geolocation) { alert('Tu navegador no permite consultar la ubicación actual.'); return; }
    navigator.geolocation.getCurrentPosition(async ({ coords }) => {
      const query = new URLSearchParams({
        origenLat: coords.latitude, origenLon: coords.longitude,
        destinoLat: destino.lat, destinoLon: destino.lon, modo: mode.value,
      });
      const data = await apiGet(`/lugares/ruta?${query}`);
      if (data.error) { alert(data.error); return; }
      if (ruta) map.removeLayer(ruta);
      ruta = L.geoJSON(data, { style: { color: '#8b2be2', weight: 5, opacity: 0.82 } }).addTo(map);
      const origen = L.marker([coords.latitude, coords.longitude]).bindPopup('Tu ubicación actual').addTo(map);
      ruta.once('remove', () => map.removeLayer(origen));
      const bounds = ruta.getBounds();
      if (bounds.isValid()) map.fitBounds(bounds, { padding: [28, 28] });
      pins.eachLayer((marker) => { if (marker.getLatLng().lat === destino.lat && marker.getLatLng().lng === destino.lon) marker.openPopup(); });
    }, () => alert('No pudimos obtener tu ubicación. Permite el acceso a ubicación e inténtalo otra vez.'), { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 });
  }

  category.addEventListener('change', cargarLugares);
  let timerBusqueda;
  const buscarInput = document.getElementById('lugares-buscar');
  const ejecutarBusqueda = () => { clearTimeout(timerBusqueda); cargarLugares(); };
  document.getElementById('lugares-buscar-btn').addEventListener('click', ejecutarBusqueda);
  buscarInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); ejecutarBusqueda(); } });
  buscarInput.addEventListener('input', () => { clearTimeout(timerBusqueda); timerBusqueda = setTimeout(ejecutarBusqueda, 600); });
  mode.addEventListener('change', () => {
    listNode.querySelectorAll('[data-ruta-lugar]').forEach((button) => { button.textContent = mode.value === 'walk' ? 'Cómo llegar caminando' : 'Cómo llegar en automóvil'; });
    listNode.querySelectorAll('[data-google-maps]').forEach((link) => { link.href = googleUrl(places[Number(link.dataset.googleMaps)], mode.value); });
  });
  document.getElementById('lugares-limpiar-ruta').addEventListener('click', () => { if (ruta) { map.removeLayer(ruta); ruta = null; } });
  await cargarLugares();
}


/* ---------- Campanita de notificaciones ---------- */
async function actualizarCampana() {
  if (!getToken()) return;
  const d = await apiGet('/notificaciones');
  const c = document.getElementById('campana-contador');
  if (!c || d.error) return;
  c.textContent = d.no_leidas > 0 ? d.no_leidas : '';
}
document.getElementById('btn-campana').addEventListener('click', async () => {
  const d = await apiGet('/notificaciones');
  const modal = document.createElement('div');
  modal.className = 'modal-fondo';
  modal.innerHTML = `
    <div class="modal-caja">
      <h2>🔔 Notificaciones</h2>
      <div class="modal-scroll">
        ${d.notificaciones?.length ? d.notificaciones.map((n) => `
          <div class="item-notificacion ${n.leida ? '' : 'nueva'}">
            <p>${String(n.mensaje).replace(/</g, '&lt;')}</p>
            <small>${new Date(n.creado_en).toLocaleString()}</small>
          </div>`).join('') : '<div class="vacio">No tienes notificaciones.</div>'}
      </div>
      <button class="btn-primario" data-cerrar>Cerrar</button>
    </div>`;
  document.body.appendChild(modal);
  modal.querySelector('[data-cerrar]').addEventListener('click', () => modal.remove());
  modal.addEventListener('click', (e) => { if (e.target === modal) modal.remove(); });
  await apiPost('/notificaciones/leer');
  actualizarCampana();
});
setInterval(actualizarCampana, 30000);

/* ---------- Ver perfil de otra persona (con sus fotos) ---------- */
async function verPerfil(id) {
  const p = await apiGet(`/perfil/${id}`);
  if (p.error) { alert(p.error); return; }
  const modal = document.createElement('div');
  modal.className = 'modal-fondo';
  const fotos = (p.fotos || []).map((f) => `<img src="${esc(f.ruta_archivo)}" alt="foto">`).join('');
  modal.innerHTML = `
    <div class="modal-caja">
      <h2>${esc(p.nombre)}${p.edad ? `, ${p.edad}` : ''}</h2>
      <div class="modal-scroll">
        ${p.foto_portada?`<img class="perfil-portada" src="${esc(p.foto_portada)}" alt="Foto de portada">`:''}
        <div class="perfil-fotos">${fotos || '<div class="vacio">Esta persona aún no ha subido fotos.</div>'}</div>
        <p><span class="estado-conexion ${p.en_linea ? 'en-linea' : ''}">${p.en_linea ? '🟢 En línea' : '⚪ Desconectado'}</span></p>
        <p>📍 ${[p.barrio, p.corregimiento, p.municipio, p.ciudad].filter(Boolean).join(', ') || 'Ubicación no indicada'}</p>
        ${p.descripcion ? `<p>${String(p.descripcion).replace(/</g, '&lt;')}</p>` : ''}
        ${p.intereses ? `<p><strong>Intereses:</strong> ${String(p.intereses).replace(/</g, '&lt;')}</p>` : ''}
      </div>
      <div class="acciones-tarjeta">
        <button class="btn-mini" data-modal-agregar>Agregar</button>
        <button class="btn-mini" data-modal-chat>Chat</button>
        <button class="btn-mini peligro" data-modal-reportar>Reportar</button>
        <button class="btn-primario" data-modal-cerrar style="margin-left:auto;">Cerrar</button>
      </div>
    </div>`;
  document.body.appendChild(modal);
  const cerrar = () => modal.remove();
  modal.querySelector('[data-modal-cerrar]').addEventListener('click', cerrar);
  modal.addEventListener('click', (e) => { if (e.target === modal) cerrar(); });
  modal.querySelector('[data-modal-agregar]').addEventListener('click', async (e) => {
    const { ok, data } = await apiPost(`/usuarios/${id}/solicitar`);
    e.target.textContent = ok ? 'Enviada ✓' : (data.error || 'Error'); e.target.disabled = true;
  });
  modal.querySelector('[data-modal-chat]').addEventListener('click', () => { cerrar(); abrirChatCon(id); });
  modal.querySelector('[data-modal-reportar]').addEventListener('click', async () => {
    const motivo = prompt('¿Por qué reportas a esta persona?');
    if (!motivo) return;
    const descripcion = prompt('Describe lo ocurrido (opcional):') || '';
    await apiPost(`/usuarios/${id}/reportar`, { motivo, descripcion });
    alert('Reporte enviado. El equipo de moderación lo revisará.');
  });
}

/* ---------- Mis fotos de galería (hasta 10) en Ajustes ---------- */
async function cargarMisFotos() {
  const cont = document.getElementById('mis-fotos');
  if (!cont) return;
  const fotos = await apiGet('/fotos');
  const msg = document.getElementById('msg-fotos');
  cont.innerHTML = fotos.map((f) => `
    <div class="foto-item">
      <img src="${esc(f.ruta_archivo)}" alt="mi foto">
      ${f.es_principal ? '<span class="badge-principal">Principal</span>' : ''}
      <div class="acciones-tarjeta">
        ${f.es_principal ? '' : `<button class="btn-mini" data-principal="${f.id}">Hacer principal</button>`}
        <label class="btn-mini">Reemplazar<input type="file" accept="image/*" data-reemplazar="${f.id}" hidden></label>
        <button class="btn-mini peligro" data-borrar-foto="${f.id}">Eliminar</button>
      </div>
  </div>`).join('') + (fotos.length < 10 ? `
    <div class="foto-item foto-nueva">
      <label class="btn-primario" style="cursor:pointer;text-align:center;">➕ Agregar foto
        <input type="file" accept="image/*" id="input-nueva-foto" hidden>
      </label>
    <small>Puedes tener hasta 10 fotos (${fotos.length}/10).</small>
    </div>` : '');

  async function subir(archivo) {
    const fd = new FormData(); fd.append('foto', archivo);
    const r = await fetch(`${API}/fotos`, { method: 'POST', headers: headersAuth(), body: fd });
    const d = await r.json();
    if (!r.ok) { msg.textContent = d.error || 'No se pudo subir la foto'; return false; }
    await actualizarAvatarDesdePerfil();
    return true;
  }
  document.getElementById('input-nueva-foto')?.addEventListener('change', async (e) => {
    if (e.target.files[0] && await subir(e.target.files[0])) { msg.textContent = 'Foto subida.'; }
    cargarMisFotos();
  });
  cont.querySelectorAll('[data-reemplazar]').forEach((inp) => inp.addEventListener('change', async () => {
    if (!inp.files[0]) return;
    await apiDelete(`/fotos/${inp.dataset.reemplazar}`);   // se libera el cupo y se sube la nueva
    if (await subir(inp.files[0])) msg.textContent = 'Foto reemplazada.';
    await actualizarAvatarDesdePerfil();
    cargarMisFotos();
  }));
  cont.querySelectorAll('[data-borrar-foto]').forEach((b) => b.addEventListener('click', async () => {
    if (!confirm('¿Eliminar esta foto?')) return;
    await apiDelete(`/fotos/${b.dataset.borrarFoto}`); await actualizarAvatarDesdePerfil(); cargarMisFotos();
  }));
  cont.querySelectorAll('[data-principal]').forEach((b) => b.addEventListener('click', async () => {
    await apiPatch(`/fotos/${b.dataset.principal}/principal`); await actualizarAvatarDesdePerfil(); cargarMisFotos();
  }));
}

async function cargarMisPublicacionesPropias(){
  const cont=document.getElementById('mis-publicaciones-propias');
  if(!cont||cont.dataset.cargado!=='no')return;
  cont.dataset.cargado='si';
  const publicaciones=await apiGet('/mis-publicaciones');
  if(!Array.isArray(publicaciones)){cont.textContent='No se pudieron cargar tus publicaciones.';return;}
  cont.innerHTML=publicaciones.length?publicaciones.map(p=>`<article class="publicacion-propia">
    ${p.tipo==='video'?`<video controls preload="metadata" src="${esc(p.ruta_archivo)}"></video>`:`<img src="${esc(p.ruta_archivo)}" alt="Publicación" loading="lazy">`}
    <div><small>${new Date(p.creado_en).toLocaleString()}</small>${p.texto?`<p>${esc(p.texto)}</p>`:''}</div>
    <button type="button" class="btn-mini peligro" data-borrar-publicacion-propia="${esc(p.id)}">Eliminar</button></article>`).join(''):'<p>Aún no has publicado fotos o videos.</p>';
}

/* ---------- Ajustes ---------- */
async function renderAjustes(cont) {
  const perfil = await apiGet('/perfil/mio');
  cont.innerHTML = `
    <h2>⚙️ Ajustes</h2>
    <section class="mis-publicaciones-cuenta"><h3>📰 Mis publicaciones</h3><p>Tu mural permanece guardado en tu cuenta. Puedes borrar tus publicaciones aquí.</p><div id="mis-publicaciones-propias" data-cargado="no">Cargando publicaciones…</div></section>
    <form id="form-ajustes" style="max-width:420px;display:flex;flex-direction:column;gap:10px;">
      <label>Nombre
        <input name="nombre" value="${esc(perfil.nombre || '')}" maxlength="100" required>
      </label>
      <label>Cédula (privada, no la ve nadie más)
        <input name="cedula" value="${perfil.cedula || ''}" placeholder="Tu número de cédula">
      </label>
      <label>Sexo (no se puede cambiar)
        <select name="sexo" disabled>
          <option value="hombre" ${perfil.sexo === 'hombre' ? 'selected' : ''}>Hombre</option>
          <option value="mujer" ${perfil.sexo === 'mujer' ? 'selected' : ''}>Mujer</option>
          <option value="otro" ${perfil.sexo === 'otro' ? 'selected' : ''}>Otro</option>
        </select>
      </label>
      <label>Departamento
        <input name="departamento" value="${esc(perfil.departamento || '')}">
      </label>
      <label>Ciudad
        <input name="ciudad" value="${esc(perfil.ciudad || '')}">
      </label>
      <label>Municipio
        <input name="municipio" value="${esc(perfil.municipio || '')}">
      </label>
      <label>Barrio
        <input name="barrio" value="${esc(perfil.barrio || '')}">
      </label>
      <label>Corregimiento (opcional)
        <input name="corregimiento" value="${esc(perfil.corregimiento || '')}" maxlength="100">
      </label>
      <label>Descripción
        <textarea name="descripcion">${esc(perfil.descripcion || '')}</textarea>
      </label>
      <button type="submit" class="btn-primario" style="max-width:220px;">Guardar cambios</button>
    </form>
    <p id="msg-ajustes"></p>
    <hr style="margin:24px 0;">
    <h3>Apariencia</h3>
    <label class="check-ajuste"><input type="checkbox" id="chk-decoracion" ${localStorage.getItem('sin_decoracion') === '1' ? '' : 'checked'}> Mostrar las decoraciones de temporada (Navidad, Halloween…)</label>
    <hr style="margin:24px 0;">
    <h3>Fotos de galería (hasta 10)</h3>
    <div id="mis-fotos" class="mis-fotos">Cargando…</div>
    <p id="msg-fotos"></p>
    <hr style="margin:24px 0;">
    <h3>Seguridad</h3>
    <form id="form-cambiar-password" style="max-width:420px;display:flex;flex-direction:column;gap:10px;">
      <div class="campo-password">
        <input name="password_actual" type="password" placeholder="Contraseña actual" required>
        <button type="button" class="toggle-ojo">👁️</button>
      </div>
      <div class="campo-password">
        <input name="password_nueva" type="password" placeholder="Nueva contraseña" required minlength="8">
        <button type="button" class="toggle-ojo">👁️</button>
      </div>
      <button type="submit" class="btn-primario" style="max-width:220px;">Cambiar contraseña</button>
    </form>
    <p id="msg-password"></p>
    <hr style="margin:24px 0;">
    <h3>Usuarios bloqueados</h3>
    <div id="bloqueados-lista">Cargando…</div>
  `;

  document.getElementById('chk-decoracion').addEventListener('change', (e) => {
    localStorage.setItem('sin_decoracion', e.target.checked ? '0' : '1');
    if (window.recargarTemporada) window.recargarTemporada();
  });
  cargarMisFotos();

  document.getElementById('form-ajustes').addEventListener('submit', async (e) => {
    e.preventDefault();
    const cambios = formularioAJson(e.target);
    cambios.cedula = e.target.elements.cedula.value.trim();
    const { ok, data } = await apiPut('/perfil/mio', cambios);
    document.getElementById('msg-ajustes').textContent = ok ? 'Cambios guardados.' : (data.error || 'Error al guardar');
  });

  document.getElementById('form-cambiar-password').addEventListener('submit', async (e) => {
    e.preventDefault();
    const { ok, data } = await apiPut('/perfil/password', formularioAJson(e.target));
    document.getElementById('msg-password').textContent = ok ? 'Contraseña actualizada. Vuelve a iniciar sesión…' : (data.error || 'Error al cambiar');
    if (ok) {
      // Al cambiar la contraseña se cierra la sesion y hay que entrar de nuevo
      setTimeout(() => { clearToken(); location.reload(); }, 1500);
    }
  });
}


/* ============================================================
   EN VIVO, JUEGOS y GANAR DINERO
   ============================================================ */
let ICE = { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] };
// Servidores de conexion (STUN/TURN) configurados en el servidor
fetch('/api/ice-servers', { headers: { Authorization: `Bearer ${getToken() || ''}` } }).then((r) => (r.ok ? r.json() : null)).then((d) => { if (d && d.iceServers) ICE = { iceServers: d.iceServers }; }).catch(() => {});

// Mensaje claro cuando el navegador no deja usar la camara (casi siempre: la pagina no esta en https)
function avisoCamara(err) {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !window.isSecureContext) {
    return 'Tu navegador no deja usar la cámara/micrófono en esta dirección. Las llamadas y los en vivo solo funcionan en https:// (o en localhost). Pídele al administrador que publique la página con https.';
  }
  if (err && (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError')) return 'Debes permitir el acceso a la cámara y al micrófono en tu navegador (el candado junto a la dirección).';
  if (err && (err.name === 'NotFoundError' || err.name === 'DevicesNotFoundError')) return 'No encontramos cámara o micrófono en este dispositivo.';
  if (err && err.name === 'NotReadableError') return 'La cámara está siendo usada por otra aplicación. Ciérrala e inténtalo de nuevo.';
  return 'No pudimos usar la cámara/micrófono: ' + (err && err.message ? err.message : 'error desconocido');
}
const emitirAck = (evento, datos) => new Promise((res) => socket.emit(evento, datos || {}, res));
const seccionActiva = () => document.querySelector('.item-menu.activo')?.dataset.seccion;
function irASeccion(nombre) {
  document.querySelectorAll('.item-menu').forEach((b) => b.classList.toggle('activo', b.dataset.seccion === nombre));
  seleccionarSeccion(nombre);
}

/* ---------- Eventos globales de En vivo / Juegos / Saldo ---------- */
function registrarEventosExtra() {
  socket.on('saldo:actualizado', ({ saldo }) => { if (!window.__pruebaActiva) document.getElementById('saldo-monedas-panel').textContent = `🪙 ${saldo}`; });

  // Decoracion de temporada: cambia para todos al instante cuando el admin la elige
  socket.on('tema:cambio', ({ tema }) => { if (window.aplicarTemporada) window.aplicarTemporada(tema); });

  // En vivo
  socket.on('live:lista-cambio', () => { if (seccionActiva() === 'envivo' && !live.modo) refrescarListaLives(); });
  socket.on('live:espectador-nuevo', ({ viewerId, nombre }) => { if (live.modo === 'host') { ofrecerA(viewerId); eventoLive(`👋 ${nombre} entró`); } });
  socket.on('live:espectador-salio', ({ viewerId }) => { const pc = live.pcs.get(viewerId); if (pc) { pc.close(); live.pcs.delete(viewerId); } });
  socket.on('live:senial', manejarSenialLive);
  socket.on('live:conteo', (c) => { setTexto('live-espectadores', c.espectadores); setTexto('live-corazones', c.corazones); });
  socket.on('live:corazon', (c) => { setTexto('live-corazones', c.total); volarCorazon(); });
  socket.on('live:comentario-fijado', (c) => { const p = document.getElementById('live-fijado'); if (p) { p.textContent = `📌 ${c.nombre}: ${c.texto}`; p.hidden = false; } });
  socket.on('live:comentario-eliminado', ({ id }) => document.querySelector(`[data-comentario-id="${id}"]`)?.remove());
  socket.on('live:expulsado', ({ mensaje }) => { socket.emit('live:salir'); limpiarLive(); mostrarToast('Transmisión', mensaje || 'Ya no tienes acceso a este en vivo.'); if (seccionActiva() === 'envivo') renderEnVivo(document.getElementById('contenido-panel')); });
  socket.on('live:comentario', pintarComentarioLive);
  socket.on('live:regalo', (g) => { eventoLive(`${g.emoji} ${g.de} envió ${esc(g.nombre)}`, true); volarRegalo(g.emoji); if (live.modo === 'host') beep(); });
  socket.on('live:recompensa', (r) => mostrarToast('🪙 ¡Ganaste monedas!', `+${r.monedas} moneda por los corazones de tu transmisión`));
  socket.on('live:terminado', (d) => {
    const eraAnfitrion = live.modo === 'host';
    limpiarLive();
    mostrarToast('🔴 Transmisión terminada', d.motivo === 'admin' ? 'El administrador finalizó la transmisión.' : (eraAnfitrion ? 'Tu transmisión terminó.' : 'La persona terminó la transmisión.'));
    if (seccionActiva() === 'envivo') renderEnVivo(document.getElementById('contenido-panel'));
  });

  const liveCompartido = new URLSearchParams(location.search).get('live');
  if (liveCompartido) {
    history.replaceState({}, '', `${location.pathname}${location.hash}`);
    irASeccion('envivo');
    setTimeout(() => { if (!live.modo) verLive(liveCompartido); }, 0);
  }

  // Juegos
  socket.on('juego:invitacion', mostrarInvitacionJuego);
  socket.on('juego:invitacion-vencida', ({ id }) => { document.getElementById(`inv-${id}`)?.remove(); if (invitacionEnviada === id) { invitacionEnviada = null; if (seccionActiva() === 'juegos' && !juegoActual) renderJuegos(document.getElementById('contenido-panel')); } });
  socket.on('juego:rechazada', (d) => { invitacionEnviada = null; mostrarToast('🎮 Invitación', d.motivo === 'sin_monedas' ? 'Alguno de los dos no tenía monedas suficientes.' : `${esc(d.nombre || 'Tu amigo')} no quiso jugar ahora.`); if (seccionActiva() === 'juegos' && !juegoActual) renderJuegos(document.getElementById('contenido-panel')); });
  socket.on('juego:iniciada', () => { invitacionEnviada = null; resultadoJuego = null; irASeccion('juegos'); });
  socket.on('juego:estado', (v) => {
    juegoActual = v;
    if (!v.fin) resultadoJuego = null;
    if (seccionActiva() === 'juegos') pintarJuego(); else if (!v.fin && v.turno === v.yo && v.juego !== 'cartas') { document.getElementById('badge-juegos').textContent = '1'; }
  });
  socket.on('juego:ronda-fin', (f) => {
    resultadoJuego = f;
    if (seccionActiva() === 'juegos') pintarJuego();
    else mostrarToast('🎮 Ronda terminada', f.resultado === 'ganaste' ? `¡Punto para ti! Marcador ${f.marcador[0]}–${f.marcador[1]}` : f.resultado === 'perdiste' ? `Punto para ${juegoActual?.oponente?.nombre || 'tu rival'}. Marcador ${f.marcador[0]}–${f.marcador[1]}` : 'Empate, comienza otra ronda automáticamente.');
  });
  socket.on('juego:fin', (f) => {
    resultadoJuego = f;
    if (seccionActiva() === 'juegos') pintarJuego(); else { mostrarToast('🎮 Partida terminada', f.resultado === 'ganaste' ? `¡Ganaste${f.premio ? ' +' + f.premio + ' 🪙' : ''}!` : f.resultado === 'perdiste' ? 'Perdiste esta partida' : 'Empate'); }
  });
  socket.emit('juego:mi-partida');
}
const setTexto = (id, t) => { const el = document.getElementById(id); if (el) el.textContent = t; };

/* ============================ EN VIVO ============================ */
const live = { modo: null, stream: null, pcs: new Map(), pcViewer: null, remoteStream: null, hostId: null, info: null, titulo: '' };

function actualizarIndicadorLive() { setTexto('badge-envivo', live.modo ? '🔴' : ''); }

function limpiarLive() {
  live.pcs.forEach((pc) => pc.close()); live.pcs.clear();
  if (live.pcViewer) { live.pcViewer.close(); live.pcViewer = null; }
  if (live.stream) { live.stream.getTracks().forEach((t) => t.stop()); live.stream = null; }
  live.remoteStream = null; live.modo = null; live.hostId = null; live.info = null;
  actualizarIndicadorLive();
}

async function refrescarListaLives() {
  const caja = document.getElementById('lives-lista');
  if (!caja) return;
  const lista = await apiGet('/lives');
  caja.innerHTML = Array.isArray(lista) && lista.length ? lista.map((l) => `
    <div class="tarjeta-persona">
      <div class="avatar-circulo">${l.foto ? `<img src="${l.foto}" alt="">` : '🎤'}</div>
      <div class="tarjeta-persona-info"><strong>${esc(l.nombre)}</strong><small>${esc(l.titulo)} · 👁 ${l.espectadores} · ❤️ ${l.corazones}</small></div>
      <div class="acciones-tarjeta">${l.mia ? '<span class="estado-conexion en-linea">🔴 Eres tú</span>' : `<button class="btn-mini" data-ver-live="${l.host_id}">▶ Ver</button>`}</div>
    </div>`).join('') : '<div class="vacio">Nadie está transmitiendo ahora mismo. ¡Sé la primera persona en iniciar un en vivo!</div>';
  caja.querySelectorAll('[data-ver-live]').forEach((b) => b.addEventListener('click', () => verLive(b.dataset.verLive)));
}

async function renderEnVivo(cont) {
  if (live.modo === 'host') return pintarLiveHost(cont);
  if (live.modo === 'viewer') return pintarLiveViewer(cont);
  const cfg = await apiGet('/configuracion-publica');
  cont.innerHTML = `
    <h2>🔴 En vivo</h2>
    <div class="form-panel live-inicio">
      <input id="live-titulo" maxlength="100" placeholder="Título de tu transmisión (opcional)">
      <button class="btn-primario" id="btn-iniciar-live">🔴 Iniciar transmisión</button>
      <small class="nota-pago">Tu cámara y micrófono se activan al empezar. Pueden verte hasta ${cfg.lives_max_espectadores || 8} personas a la vez. Recibes 🌹 regalos (que se convierten en monedas) y ❤️ corazones.</small>
    </div>
    <h3>Transmisiones ahora</h3>
    <div id="lives-lista"><p>Cargando…</p></div>
    <section class="live-seguidores"><h3>Seguidores y personas que sigues</h3><div class="tabs-internas"><button class="tab-interna activa" data-live-tab="seguidores">Mis seguidores</button><button class="tab-interna" data-live-tab="siguiendo">Siguiendo</button></div><div id="live-seguidores-lista"><p>Cargando…</p></div></section>
    <section class="live-videos"><h3>Videos cortos</h3><p>Publica un video MP4 de hasta 60 segundos. Lo verán las personas que te siguen.</p>
      <form id="live-video-form" class="form-panel"><label>Video MP4<input id="live-video-archivo" type="file" accept="video/mp4" required></label><input id="live-video-descripcion" maxlength="240" placeholder="Descripción (opcional)"><button class="btn-primario" type="submit">Subir video</button><small id="live-video-msg"></small></form>
      <div id="live-videos-lista" class="live-videos-lista"><p>Cargando videos…</p></div></section>`;
  document.getElementById('btn-iniciar-live').addEventListener('click', iniciarLive);
  const cargarListaSeguidores = async (tab) => {
    cont.querySelectorAll('[data-live-tab]').forEach((b) => b.classList.toggle('activa', b.dataset.liveTab === tab));
    const personas = await apiGet(tab === 'seguidores' ? '/seguidores' : '/siguiendo');
    const caja = document.getElementById('live-seguidores-lista');
    caja.innerHTML = Array.isArray(personas) && personas.length ? personas.map((p) => tarjetaPersona(p, `<button class="btn-mini" data-ver-perfil="${p.id}">Ver perfil</button>`)).join('') : `<div class="vacio">${tab === 'seguidores' ? 'Aún no tienes seguidores.' : 'Aún no sigues a nadie.'}</div>`;
    cablearAccionesTarjetas(caja);
  };
  cont.querySelectorAll('[data-live-tab]').forEach((b) => b.addEventListener('click', () => cargarListaSeguidores(b.dataset.liveTab)));
  cargarListaSeguidores('seguidores');
  const archivoVideo = document.getElementById('live-video-archivo');
  document.getElementById('live-video-form').addEventListener('submit', async (e) => {
    e.preventDefault(); const file = archivoVideo.files[0]; const mensaje = document.getElementById('live-video-msg');
    if (!file || file.type !== 'video/mp4') { mensaje.textContent = 'Selecciona un video MP4.'; return; }
    const dur = await duracionVideo(file);
    if (!dur || dur > 60) { mensaje.textContent = 'El video debe durar hasta 60 segundos.'; return; }
    mensaje.textContent = 'Subiendo…'; const fd = new FormData(); fd.append('archivo', file); fd.append('descripcion', document.getElementById('live-video-descripcion').value);
    const resp = await fetch(`${API}/lives/videos`, { method:'POST', headers:headersAuth(), body:fd }); const out = await resp.json();
    if (!resp.ok) { mensaje.textContent = out.error || 'No se pudo subir el video.'; return; }
    mensaje.textContent = 'Video publicado.'; e.target.reset(); cargarVideosLive();
  });
  cargarVideosLive();
  refrescarListaLives();
}

async function cargarVideosLive() {
  const caja = document.getElementById('live-videos-lista'); if (!caja) return;
  const videos = await apiGet('/lives/videos'); if (!Array.isArray(videos)) { caja.textContent = videos.error || 'No se pudieron cargar los videos.'; return; }
  caja.innerHTML = videos.length ? videos.map((v) => `<article class="live-video-card"><header><strong>${esc(v.nombre)}</strong><small>${new Date(v.creado_en).toLocaleString('es-CO')}</small></header><video data-live-video-id="${v.id}" controls playsinline preload="metadata"></video><button class="btn-mini" data-play-live-video="${v.id}">▶ Reproducir</button>${v.descripcion ? `<p>${esc(v.descripcion)}</p>` : ''}${v.usuario_id !== miId ? `<button class="btn-mini peligro" data-reportar-live-video="${v.id}">🚩 Reportar video</button>` : ''}</article>`).join('') : '<div class="vacio">Aún no hay videos de las personas que sigues.</div>';
  caja.querySelectorAll('[data-play-live-video]').forEach((b) => b.addEventListener('click', async () => {
    const video = caja.querySelector(`[data-live-video-id="${b.dataset.playLiveVideo}"]`); b.disabled = true;
    if (!video.src) { const resp = await fetch(`${API}/lives/videos/${b.dataset.playLiveVideo}/archivo`, { headers:headersAuth() }); if (!resp.ok) { b.disabled = false; mostrarToast('Video', 'No se pudo cargar el video.'); return; } video.src = URL.createObjectURL(await resp.blob()); }
    b.disabled = false; video.play().catch(() => {});
  }));
  caja.querySelectorAll('[data-reportar-live-video]').forEach((b) => b.addEventListener('click', async () => { const motivo = prompt('¿Por qué reportas este video?'); if (!motivo) return; const r = await apiPost(`/lives/videos/${b.dataset.reportarLiveVideo}/reportar`, { motivo }); mostrarToast('Reporte', r.ok ? r.data.mensaje : r.data.error); }));
}

async function iniciarLive() {
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true }); }
  catch (e) { alert(avisoCamara(e)); return; }
  const r = await emitirAck('live:iniciar', { titulo: document.getElementById('live-titulo').value });
  if (r.error) { stream.getTracks().forEach((t) => t.stop()); alert(r.error); return; }
  live.modo = 'host'; live.hostId = miId; live.stream = stream; live.titulo = document.getElementById('live-titulo').value.trim() || 'Mi transmisión';
  live.info = { anfitrion: r.anfitrion, foto: r.foto };
  actualizarIndicadorLive();
  pintarLiveHost(document.getElementById('contenido-panel'));
}

function pintarLiveHost(cont) {
  cont.innerHTML = `
    <header class="live-cabecera">${live.info?.foto ? `<img class="live-avatar" src="${esc(live.info.foto)}" alt="Foto de perfil">` : '<span class="live-avatar live-avatar-vacio">👤</span>'}<div><strong>${esc(live.info?.anfitrion || live.nombre || 'Tu perfil')}</strong><span>${esc(live.titulo)}</span></div><b class="live-badge">EN VIVO</b></header>
    <div class="live-layout">
      <div class="video-contenedor live-video"><video id="live-video-local" autoplay muted playsinline></video><div class="corazones-flotantes" id="corazones-flotantes"></div><div class="live-fijado" id="live-fijado" hidden></div></div>
      <div class="live-lateral">
        <div class="live-contadores">👁 <span id="live-espectadores">0</span> espectadores · ❤️ <span id="live-corazones">0</span></div>
        <button class="btn-mini" id="btn-live-ver-espectadores">👥 Ver espectadores</button><div class="live-espectadores-lista" id="live-espectadores-lista" hidden></div>
        <div class="live-chat" id="live-eventos"></div>
        <form id="form-live-comentario" class="form-chat"><input name="texto" maxlength="200" placeholder="Escribe a tus espectadores…" autocomplete="off"><button type="submit">➤</button></form>
      </div>
    </div>
    <div class="live-acciones"><button class="btn-mini" id="btn-live-compartir">🔗 Compartir transmisión</button><button class="btn-mini peligro" id="btn-terminar-live">⏹ Terminar transmisión</button></div>`;
  document.getElementById('live-video-local').srcObject = live.stream;
  document.getElementById('btn-terminar-live').addEventListener('click', () => { if (confirm('¿Quieres finalizar esta transmisión?')) socket.emit('live:finalizar'); });
  document.getElementById('btn-live-compartir').addEventListener('click', compartirLive);
  document.getElementById('btn-live-ver-espectadores').addEventListener('click', async () => {
    const caja = document.getElementById('live-espectadores-lista'); caja.hidden = !caja.hidden;
    if (!caja.hidden) { const r = await emitirAck('live:ver-espectadores', {}); pintarEspectadoresLive(r); }
  });
  document.getElementById('live-fijado').hidden = !live.info?.comentarioFijado;
  if (live.info?.comentarioFijado) document.getElementById('live-fijado').textContent = `📌 ${live.info.comentarioFijado.nombre}: ${live.info.comentarioFijado.texto}`;
  cablearComentarioLive();
}

function cablearComentarioLive() {
  document.getElementById('form-live-comentario').addEventListener('submit', async (e) => {
    e.preventDefault();
    const t = e.target.elements.texto.value.trim(); if (!t) return;
    const r = await emitirAck('live:comentario', { texto: t });
    if (r.error) { mostrarToast('Comentario', r.error); return; }
    e.target.elements.texto.value = '';
  });
}

function pintarEspectadoresLive(r) {
  const caja = document.getElementById('live-espectadores-lista'); if (!caja) return;
  if (r.error) { caja.textContent = r.error; return; }
  caja.replaceChildren();
  if (!r.espectadores?.length) { caja.textContent = 'Aún no hay espectadores.'; return; }
  for (const u of r.espectadores) {
    const fila = document.createElement('div'); fila.className = 'live-espectador';
    const nombre = document.createElement('span'); nombre.textContent = `${u.nombre}${u.estado ? ` · ${u.estado}` : ''}`;
    const control = document.createElement('button'); control.className = 'btn-mini'; control.textContent = u.estado === 'silenciado' ? 'Activar comentarios' : 'Silenciar';
    control.addEventListener('click', async () => { const a = u.estado === 'silenciado' ? 'desilenciar' : 'silenciar'; const x = await emitirAck('live:usuario-control', { usuarioId: u.id, accion: a }); if (!x.error) { u.estado = a === 'silenciar' ? 'silenciado' : null; pintarEspectadoresLive(r); } });
    const bloquear = document.createElement('button'); bloquear.className = 'btn-mini peligro'; bloquear.textContent = 'Bloquear';
    bloquear.addEventListener('click', async () => { const x = await emitirAck('live:usuario-control', { usuarioId: u.id, accion: 'bloquear' }); if (!x.error) pintarEspectadoresLive({ espectadores: r.espectadores.filter((p) => p.id !== u.id) }); });
    fila.append(nombre, control, bloquear); caja.appendChild(fila);
  }
}

function compartirLive() {
  const url = new URL(location.href); url.searchParams.set('live', live.hostId || miId);
  if (navigator.share) navigator.share({ title: `En vivo: ${live.titulo}`, url: url.href }).catch(() => {});
  else navigator.clipboard?.writeText(url.href).then(() => mostrarToast('Enlace copiado', 'Comparte el enlace para invitar a otras personas.'));
}

function pintarComentarioLive(c) {
  const caja = document.getElementById('live-eventos'); if (!caja) return;
  const fila = document.createElement('div'); fila.className = 'live-comentario'; fila.dataset.comentarioId = c.id;
  const texto = document.createElement('span'); texto.textContent = `${c.esAnfitrion ? '🎤 ' : ''}${c.nombre}: ${c.texto}`; fila.appendChild(texto);
  if (live.modo === 'host' && !c.esAnfitrion) {
    for (const [accion, rotulo] of [['fijar','Fijar'],['eliminar','Eliminar']]) { const b = document.createElement('button'); b.className = 'live-mod-btn'; b.textContent = rotulo; b.addEventListener('click', () => emitirAck('live:comentario-control', { comentarioId: c.id, accion }).then((r) => r.error && mostrarToast('Moderación', r.error))); fila.appendChild(b); }
    const sil = document.createElement('button'); sil.className = 'live-mod-btn'; sil.textContent = 'Silenciar'; sil.addEventListener('click', () => emitirAck('live:usuario-control', { usuarioId: c.de, accion: 'silenciar' }).then((r) => r.error ? mostrarToast('Moderación', r.error) : mostrarToast('Usuario silenciado', c.nombre))); fila.appendChild(sil);
  }
  caja.appendChild(fila); caja.scrollTop = caja.scrollHeight;
}

async function ofrecerA(viewerId) {
  const pc = new RTCPeerConnection(ICE);
  live.pcs.set(viewerId, pc);
  live.stream.getTracks().forEach((t) => pc.addTrack(t, live.stream));
  pc.onicecandidate = (e) => { if (e.candidate) socket.emit('live:senial', { para: viewerId, datos: { tipo: 'candidate', candidate: e.candidate } }); };
  const offer = await pc.createOffer();
  await pc.setLocalDescription(offer);
  socket.emit('live:senial', { para: viewerId, datos: { tipo: 'offer', sdp: offer } });
}

function pcDelEspectador() {
  if (live.pcViewer) return live.pcViewer;
  const pc = new RTCPeerConnection(ICE);
  pc.ontrack = (e) => {
    live.remoteStream = e.streams[0];
    const v = document.getElementById('live-video-remoto');
    if (v) { v.srcObject = live.remoteStream; v.play().catch(() => {}); }
  };
  pc.onicecandidate = (e) => { if (e.candidate) socket.emit('live:senial', { para: live.hostId, datos: { tipo: 'candidate', candidate: e.candidate } }); };
  live.pcViewer = pc;
  return pc;
}

async function agregarCandidato(pc, candidate) {
  if (!pc.remoteDescription) { (pc._cola = pc._cola || []).push(candidate); return; }
  try { await pc.addIceCandidate(candidate); } catch (e) { /* candidato tardio */ }
}
async function vaciarCola(pc) { for (const c of pc._cola || []) { try { await pc.addIceCandidate(c); } catch (e) { /* ignorar */ } } pc._cola = []; }

async function manejarSenialLive({ de, datos }) {
  if (live.modo === 'host') {
    const pc = live.pcs.get(de); if (!pc) return;
    if (datos.tipo === 'answer') { await pc.setRemoteDescription(new RTCSessionDescription(datos.sdp)); await vaciarCola(pc); }
    else if (datos.tipo === 'candidate') await agregarCandidato(pc, datos.candidate);
  } else if (live.modo === 'viewer' && de === live.hostId) {
    const pc = pcDelEspectador();
    if (datos.tipo === 'offer') {
      await pc.setRemoteDescription(new RTCSessionDescription(datos.sdp));
      await vaciarCola(pc);
      const answer = await pc.createAnswer(); await pc.setLocalDescription(answer);
      socket.emit('live:senial', { para: de, datos: { tipo: 'answer', sdp: answer } });
    } else if (datos.tipo === 'candidate') await agregarCandidato(pc, datos.candidate);
  }
}

async function verLive(hostId) {
  const r = await emitirAck('live:unirse', { hostId });
  if (r.error) { alert(r.error); refrescarListaLives(); return; }
  live.modo = 'viewer'; live.hostId = hostId; live.info = r; live.titulo = r.titulo;
  actualizarIndicadorLive();
  pcDelEspectador();
  pintarLiveViewer(document.getElementById('contenido-panel'));
}

async function pintarLiveViewer(cont) {
  const regalos = await apiGet('/regalos');
  cont.innerHTML = `
    <header class="live-cabecera">${live.info.foto ? `<img class="live-avatar" src="${esc(live.info.foto)}" alt="Foto de perfil">` : '<span class="live-avatar live-avatar-vacio">👤</span>'}<div><strong>${esc(live.info.anfitrion)}</strong><span>${esc(live.titulo)}</span></div><b class="live-badge">EN VIVO</b></header>
    <div class="live-layout">
      <div class="video-contenedor live-video"><video id="live-video-remoto" autoplay playsinline></video><div class="corazones-flotantes" id="corazones-flotantes"></div><div class="live-fijado" id="live-fijado" ${live.info.comentarioFijado ? '' : 'hidden'}>${live.info.comentarioFijado ? `📌 ${esc(live.info.comentarioFijado.nombre)}: ${esc(live.info.comentarioFijado.texto)}` : ''}</div></div>
      <div class="live-lateral">
        <div class="live-contadores">👁 <span id="live-espectadores">${live.info.espectadores}</span> · ❤️ <span id="live-corazones">${live.info.corazones}</span></div>
        <div class="live-chat" id="live-eventos"></div>
        <form id="form-live-comentario" class="form-chat"><input name="texto" maxlength="200" placeholder="Escribe un comentario…" autocomplete="off"><button type="submit">➤</button></form>
      </div>
    </div>
    <div class="live-acciones">
      <button class="btn-primario btn-corazon" id="btn-live-corazon">❤️ Me gusta</button>
      <button class="btn-mini" id="btn-live-regalos">🎁 Enviar regalo</button>
      <button class="btn-mini" id="btn-live-compartir">🔗 Compartir</button>
      <button class="btn-mini" id="btn-live-perfil">👤 Ver perfil</button>
      <button class="btn-mini" id="btn-live-seguir">${live.info.siguiendo ? '✔ Siguiendo' : '➕ Seguir'} (${live.info.seguidores})</button>
      <button class="btn-mini peligro" id="btn-live-reportar">🚨 Reportar</button>
      <button class="btn-mini" id="btn-live-salir">Salir</button>
    </div>
    <div class="regalo-grid" id="panel-regalos" hidden>
      ${Array.isArray(regalos) ? regalos.map((g) => `<button class="regalo-btn" data-regalo="${esc(g.clave)}"><span class="regalo-emoji">${g.emoji}</span><strong>${esc(g.nombre)}</strong><small>🪙 ${g.costo_monedas}</small></button>`).join('') : ''}
    </div>`;
  const v = document.getElementById('live-video-remoto');
  if (live.remoteStream) { v.srcObject = live.remoteStream; v.play().catch(() => {}); }
  cablearComentarioLive();
  document.getElementById('btn-live-corazon').addEventListener('click', () => { socket.emit('live:corazon'); volarCorazon(); });
  document.getElementById('btn-live-compartir').addEventListener('click', compartirLive);
  document.getElementById('btn-live-perfil').addEventListener('click', () => verPerfil(live.hostId));
  document.getElementById('btn-live-regalos').addEventListener('click', () => { const p = document.getElementById('panel-regalos'); p.hidden = !p.hidden; });
  document.querySelectorAll('[data-regalo]').forEach((b) => b.addEventListener('click', async () => {
    const nombre = b.querySelector('strong')?.textContent || 'el regalo';
    if (!confirm(`¿Confirmas enviar ${nombre}?`)) return;
    const solicitudId = crypto.randomUUID();
    const r = await emitirAck('live:regalo', { clave: b.dataset.regalo, solicitudId });
    if (r.error) mostrarToast('🎁 Regalo', r.error); else { mostrarToast('🎁 Regalo enviado', `Enviaste ${nombre}.`); document.getElementById('panel-regalos').hidden = true; }
  }));
  document.getElementById('btn-live-seguir').addEventListener('click', async (e) => {
    const { ok, data } = live.info.siguiendo ? await apiDelete(`/usuarios/${live.hostId}/seguir`) : await apiPost(`/usuarios/${live.hostId}/seguir`);
    if (ok) { live.info.siguiendo = data.siguiendo; live.info.seguidores = data.seguidores; e.target.textContent = `${data.siguiendo ? '✔ Siguiendo' : '➕ Seguir'} (${data.seguidores})`; }
  });
  document.getElementById('btn-live-reportar').addEventListener('click', async () => {
    const motivo = prompt('¿Por qué reportas esta transmisión?'); if (!motivo) return;
    await apiPost(`/usuarios/${live.hostId}/reportar`, { motivo, descripcion: `Transmisión en vivo: ${esc(live.titulo)}` });
    alert('Reporte enviado. El equipo de moderación lo revisará.');
  });
  document.getElementById('btn-live-salir').addEventListener('click', () => {
    socket.emit('live:salir'); limpiarLive(); renderEnVivo(document.getElementById('contenido-panel'));
  });
}

function eventoLive(texto, destacado) {
  const caja = document.getElementById('live-eventos'); if (!caja) return;
  const p = document.createElement('p'); p.textContent = texto; if (destacado) p.className = 'evento-regalo';
  caja.appendChild(p); caja.scrollTop = caja.scrollHeight;
}
function volarCorazon() {
  const c = document.getElementById('corazones-flotantes'); if (!c) return;
  const h = document.createElement('span'); h.className = 'corazon-flota'; h.textContent = ['❤️', '💖', '💗', '💕'][Math.floor(Math.random() * 4)];
  h.style.left = `${10 + Math.random() * 75}%`; c.appendChild(h); setTimeout(() => h.remove(), 2200);
}
function volarRegalo(emoji) {
  const c = document.getElementById('corazones-flotantes'); if (!c) return;
  const h = document.createElement('span'); h.className = 'regalo-flota'; h.textContent = emoji; c.appendChild(h); setTimeout(() => h.remove(), 2800);
}

/* ============================ JUEGOS ============================ */
let juegoActual = null, resultadoJuego = null, invitacionEnviada = null, fichaElegida = null;

async function renderJuegos(cont) {
  setTexto('badge-juegos', '');
  if (juegoActual) return pintarJuego();
  const [cfg, amigos, perfil] = await Promise.all([apiGet('/juegos/config'), apiGet('/amigos'), apiGet('/perfil/mio')]);
  if (juegoActual) return pintarJuego();   // la partida pudo empezar mientras cargaba el lobby
  const lista = Array.isArray(amigos) ? amigos : [];
  cont.innerHTML = `
    <h2>🎮 Zona de juegos</h2>
    <p>Juega con tus amigos que estén conectados. Tu saldo: <strong>🪙 ${perfil.saldo_monedas}</strong></p>
    <div class="juego-cards" id="juego-cards">
      ${cfg.juegos.map((j, i) => `
        <label class="juego-card"><input type="radio" name="juego" value="${esc(j.clave)}" data-apuesta="${j.permite_apuesta}" ${i === 0 ? 'checked' : ''}>
          <span class="juego-emoji">${j.emoji}</span><strong>${esc(j.nombre)}</strong>
          <small>${j.permite_apuesta ? 'Se puede apostar monedas' : 'De suerte: solo por diversión'}</small></label>`).join('')}
    </div>
    <div class="form-panel" style="max-width:520px;">
      <label>Apuesta (monedas)
        <input type="number" id="juego-apuesta" min="0" max="${cfg.apuesta_maxima}" value="0" ${cfg.apuestas_habilitadas ? '' : 'disabled'}>
      </label>
      <small class="nota-pago" id="nota-apuesta">${cfg.apuestas_habilitadas ? `Cada jugador pone la apuesta (máximo ${cfg.apuesta_maxima} 🪙). El primero en ganar 3 rondas se lleva el pozo; si el encuentro termina empatado se devuelve la apuesta.` : 'Las apuestas están desactivadas por ahora: se juega por diversión.'}</small>
    </div>
    <h3>🤖 Jugar contra la máquina</h3>
    <div class="solitario">
      <label class="solitario-nivel">Nivel
        <select id="nivel-maquina">
          <option value="facil">Fácil</option>
          <option value="normal" selected>Normal</option>
          <option value="dificil">Difícil</option>
        </select>
      </label>
      <div class="acciones-tarjeta">
        ${cfg.juegos.map((j) => `<button class="btn-mini" data-solo="${j.clave}">${j.emoji} ${esc(j.nombre)}</button>`).join('')}
      </div>
      <small class="nota-pago">Para entretenerte cuando no hay amigos conectados. Sin apuestas ni monedas.</small>
    </div>
    <h3>Invita a un amigo</h3>
    ${invitacionEnviada ? `<div class="vacio">⏳ Invitación enviada… esperando respuesta. <button class="btn-mini" id="btn-cancelar-invitacion">Cancelar</button></div>` : ''}
    <div id="juego-amigos">
      ${lista.length ? lista.map((a) => `
        <div class="tarjeta-persona">
          <div class="avatar-circulo">👤</div>
          <div class="tarjeta-persona-info"><strong>${esc(a.nombre)}</strong>
            <span class="estado-conexion ${a.en_linea ? 'en-linea' : ''}" data-presencia="${a.id}">${a.en_linea ? '🟢 En línea' : '⚪ Desconectado'}</span></div>
          <div class="acciones-tarjeta"><button class="btn-mini" data-invitar="${a.id}" ${a.en_linea ? '' : 'disabled title="Tu amigo no está conectado"'}>🎮 Invitar</button></div>
        </div>`).join('') : '<div class="vacio">Aún no tienes amigos para jugar. Agrega a alguien desde Conocer.</div>'}
    </div>`;
  const apuestaInput = document.getElementById('juego-apuesta');
  const ajustarApuesta = () => {
    const sel = cont.querySelector('input[name="juego"]:checked');
    const permite = sel && sel.dataset.apuesta === 'true';
    if (!permite) { apuestaInput.value = 0; }
    apuestaInput.disabled = !permite || !cfg.apuestas_habilitadas;
  };
  cont.querySelectorAll('input[name="juego"]').forEach((r) => r.addEventListener('change', ajustarApuesta));
  ajustarApuesta();
  cont.querySelectorAll('[data-solo]').forEach((b) => b.addEventListener('click', async () => {
    const r = await emitirAck('juego:solitario', { juego: b.dataset.solo, dificultad: document.getElementById('nivel-maquina').value });
    if (r.error) alert(r.error);
  }));
  document.getElementById('btn-cancelar-invitacion')?.addEventListener('click', () => { socket.emit('juego:cancelar-invitacion', { id: invitacionEnviada }); invitacionEnviada = null; renderJuegos(cont); });
  cont.querySelectorAll('[data-invitar]').forEach((b) => b.addEventListener('click', async () => {
    const juego = cont.querySelector('input[name="juego"]:checked').value;
    const apuesta = Number(apuestaInput.value) || 0;
    const r = await emitirAck('juego:invitar', { otroId: b.dataset.invitar, juego, apuesta });
    if (r.error) { alert(r.error); return; }
    invitacionEnviada = r.id; renderJuegos(cont);
  }));
}

function mostrarInvitacionJuego(inv) {
  beep(); notificarSistema('🎮 Invitación a jugar', `${esc(inv.nombre)} te invita a jugar ${inv.nombre_juego}`);
  const m = document.createElement('div');
  m.className = 'modal-fondo'; m.id = `inv-${inv.id}`;
  m.innerHTML = `<div class="modal-caja centrado">
    <div class="check-exito">${inv.emoji}</div>
    <h2>${esc(inv.nombre)} te invita a jugar ${esc(inv.nombre_juego)}</h2>
    <p>El encuentro es a 3 puntos: cada ronda ganada suma uno y la siguiente empieza automáticamente. ${inv.apuesta > 0 ? `Apuesta: <strong>🪙 ${inv.apuesta}</strong> cada uno; quien llegue primero a 3 gana el pozo.` : 'Sin apuesta: solo por diversión.'}</p>
    <div class="acciones-tarjeta" style="justify-content:center;">
      <button class="btn-primario" data-aceptar style="margin:0;">Aceptar</button>
      <button class="btn-mini" data-rechazar>Rechazar</button></div></div>`;
  document.body.appendChild(m);
  const responder = async (aceptar) => {
    m.remove();
    const r = await emitirAck('juego:responder', { id: inv.id, aceptar });
    if (r.error) alert(r.error);
  };
  m.querySelector('[data-aceptar]').addEventListener('click', () => responder(true));
  m.querySelector('[data-rechazar]').addEventListener('click', () => responder(false));
}

function pintarJuego() {
  const cont = document.getElementById('contenido-panel');
  if (!juegoActual) return renderJuegos(cont);
  const v = juegoActual;
  const titulo = { triqui: '❌⭕ Triqui', domino: '🁫 Dominó', cartas: '🃏 Mayor carta' }[v.juego];
  const turnoTxt = v.fin ? '' : (v.juego === 'cartas' ? '' : (v.turno === v.yo ? '👉 Es tu turno' : `⏳ Turno de ${esc(v.oponente.nombre)}`));
  let tablero = '';
  if (v.juego === 'triqui') tablero = htmlTriqui(v);
  if (v.juego === 'domino') tablero = htmlDomino(v);
  if (v.juego === 'cartas') tablero = htmlCartas(v);
  const f = resultadoJuego;
  cont.innerHTML = `
    <h2>${titulo} — contra ${esc(v.oponente.nombre)}${v.solitario ? ` <small>(${{ facil: 'fácil', normal: 'normal', dificil: 'difícil' }[v.dificultad] || ''})</small>` : ''}</h2>
    <div class="marcador-encuentro"><span>🏆 Encuentro a 3 puntos</span><strong>Tú ${v.marcador?.[v.yo] ?? 0} – ${v.marcador?.[1-v.yo] ?? 0} ${esc(v.oponente.nombre)}</strong><small>Ronda ${v.numeroRonda || 1}</small></div>
    <p>${v.apuesta > 0 ? `Pozo: <strong>🪙 ${v.apuesta * 2}</strong> (apuesta ${v.apuesta} cada uno)` : 'Partida sin apuesta'} · <strong>${turnoTxt}</strong></p>
    ${f ? `<div class="resultado-juego ${f.resultado}">${f.siguiente ? (f.resultado === 'ganaste' ? `🏆 ¡Ronda ganada! Marcador ${f.marcador[0]}–${f.marcador[1]}. La siguiente comienza en unos segundos.` : f.resultado === 'perdiste' ? `😞 Ronda perdida. Marcador ${f.marcador[0]}–${f.marcador[1]}. La siguiente comienza en unos segundos.` : `🤝 Ronda empatada. Marcador ${f.marcador[0]}–${f.marcador[1]}. La siguiente comienza en unos segundos.`) : f.resultado === 'ganaste' ? `🏆 ¡Ganaste el encuentro ${f.marcador?.[v.yo] ?? ''}–${f.marcador?.[1-v.yo] ?? ''}!${f.premio ? ` +${f.premio} 🪙` : ''}` : f.resultado === 'perdiste' ? `😞 Perdiste el encuentro ${f.marcador?.[v.yo] ?? ''}–${f.marcador?.[1-v.yo] ?? ''}` : '🤝 Encuentro empatado' + (v.apuesta ? ': se devolvieron las apuestas' : '')}
        ${f.motivo === 'abandono' ? '<small> (por abandono)</small>' : ''}</div>` : ''}
    <div id="tablero-juego">${tablero}</div>
    <div style="margin-top:14px;">
      ${f && !f.siguiente ? '<button class="btn-primario" id="btn-volver-juegos" style="max-width:260px;">Volver a la zona de juegos</button>'
          : `<button class="btn-mini peligro" id="btn-abandonar">${v.apuesta > 0 ? '🏳️ Abandonar (pierdes la apuesta)' : (v.solitario ? '↩ Salir de la partida' : '🏳️ Abandonar')}</button>`}
    </div>`;
  document.getElementById('btn-volver-juegos')?.addEventListener('click', () => { juegoActual = null; resultadoJuego = null; fichaElegida = null; renderJuegos(cont); });
  document.getElementById('btn-abandonar')?.addEventListener('click', () => { if (!v.apuesta || confirm('¿Seguro que quieres abandonar? Perderás la apuesta.')) socket.emit('juego:abandonar', { partidaId: v.id }); });
  cablearJuego(v);
}

function htmlTriqui(v) {
  const sim = ['✕', '○'];
  return `<p>Tú juegas con <strong class="triqui-marca triqui-${v.yo}">${sim[v.yo]}</strong></p><div class="tablero-triqui">${v.tablero.map((c, i) => `
    <button class="celda-triqui ${c === null ? '' : `triqui-celda-${c}`} ${v.fin?.linea?.includes(i) ? 'ganadora' : ''}" data-celda="${i}" ${(c !== null || v.fin || v.turno !== v.yo) ? 'disabled' : ''}>${c === null ? '' : `<span class="triqui-marca triqui-${c}">${sim[c]}</span>`}</button>`).join('')}</div>`;
}
// Cada mitad de la ficha se dibuja con PUNTOS, como un domino de verdad (cuadricula de 3x3)
const PUNTOS_DOMINO = { 0: [], 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] };
const htmlMitad = (n) => `<span class="mitad">${Array.from({ length: 9 }, (_, i) => (PUNTOS_DOMINO[n].includes(i) ? '<i class="punto"></i>' : '<i></i>')).join('')}</span>`;
const htmlFicha = (f, extra = '') => `<span class="ficha ${extra}" title="${f[0]} - ${f[1]}" aria-label="ficha ${f[0]} y ${f[1]}">${htmlMitad(f[0])}<em class="division"></em>${htmlMitad(f[1])}</span>`;
function htmlDomino(v) {
  const mesa = v.tablero.length ? v.tablero.map((f) => htmlFicha(f)).join('') : '<em>La mesa está vacía: pon la primera ficha</em>';
  const miTurno = v.turno === v.yo && !v.fin;
  return `
    <p>Fichas de ${esc(v.oponente.nombre)}: <strong>${v.fichasOponente}</strong> · Pozo: <strong>${v.pozo}</strong></p>
    ${v.fin && v.manoOponente ? `<p>Fichas que le quedaban: ${v.manoOponente.map((f) => htmlFicha(f, 'chica')).join('') || '—'}</p>` : ''}
    <div class="domino-mesa">${mesa}</div>
    <h4>Tus fichas</h4>
    <div class="domino-mano">${v.miMano.map((f, i) => `<button class="ficha-btn ${fichaElegida === i ? 'elegida' : ''} ${v.reparto ? 'repartiendo' : ''}" style="--reparto:${i}" data-ficha="${i}" ${miTurno ? '' : 'disabled'}>${htmlFicha(f)}</button>`).join('')}</div>
    ${miTurno && fichaElegida !== null && v.extremos ? `<div class="acciones-tarjeta" style="margin-top:10px;">
        ${v.miMano[fichaElegida].includes(v.extremos[0]) ? '<button class="btn-mini" data-lado="izq">⬅ Jugar a la izquierda</button>' : ''}
        ${v.miMano[fichaElegida].includes(v.extremos[1]) ? '<button class="btn-mini" data-lado="der">Jugar a la derecha ➡</button>' : ''}</div>` : ''}
    <div class="acciones-tarjeta" style="margin-top:10px;">
      ${miTurno && !v.puedoJugar && v.pozo > 0 ? '<button class="btn-primario" data-robar style="margin:0;">🀫 Robar del pozo</button>' : ''}
      ${miTurno && !v.puedoJugar && v.pozo === 0 ? '<button class="btn-primario" data-pasar style="margin:0;">Pasar turno</button>' : ''}
    </div>
    ${miTurno && !v.puedoJugar && v.pozo > 0 ? '<small class="nota-pago">No tienes ficha que encaje: roba del pozo hasta poder jugar.</small>' : ''}`;
}
function htmlCartas(v) {
  return `
    <div class="marcador-cartas"><span>Tú: <strong>${v.puntos[v.yo]}</strong></span><span>${esc(v.oponente.nombre)}: <strong>${v.puntos[1 - v.yo]}</strong></span><span>Ronda ${Math.min(v.ronda, 99)}</span></div>
    ${v.fin ? '' : `<button class="btn-primario" data-voltear ${v.yaVolteeMiCarta ? 'disabled' : ''} style="max-width:260px;">${v.yaVolteeMiCarta ? 'Esperando a tu rival…' : '🃏 Voltear carta'}</button>
      <small class="nota-pago">${v.oponenteYaVolteo && !v.yaVolteeMiCarta ? 'Tu rival ya volteó su carta.' : ''}</small>`}
    <h4>Últimas rondas</h4>
    <div class="historial-cartas">${v.historial.length ? v.historial.slice().reverse().map((h) => {
      const mias = h.cartas[v.yo], suyas = h.cartas[1 - v.yo];
      const quien = h.ganador === null ? 'Empate' : (h.ganador === v.yo ? '✅ Ganaste' : '❌ Perdiste');
      return `<div class="ronda-cartas ${h.ronda===v.ronda-1?'cartas-revelando':''}"><span>Ronda ${h.ronda}</span><span class="carta">${mias}</span><span>vs</span><span class="carta">${suyas}</span><strong>${quien}</strong></div>`;
    }).join('') : '<small>Aún no hay rondas.</small>'}</div>`;
}

function cablearJuego(v) {
  const mover = async (mov) => { const r = await emitirAck('juego:mover', { partidaId: v.id, mov }); if (r.error) mostrarToast('🎮', r.error); };
  document.querySelectorAll('[data-celda]').forEach((b) => b.addEventListener('click', () => mover({ celda: Number(b.dataset.celda) })));
  document.querySelector('[data-voltear]')?.addEventListener('click', () => mover({ accion: 'voltear' }));
  document.querySelector('[data-robar]')?.addEventListener('click', () => mover({ accion: 'robar' }));
  document.querySelector('[data-pasar]')?.addEventListener('click', () => mover({ accion: 'pasar' }));
  document.querySelectorAll('[data-ficha]').forEach((b) => b.addEventListener('click', () => {
    const i = Number(b.dataset.ficha); const ficha = v.miMano[i];
    if (!v.extremos) { fichaElegida = null; mover({ accion: 'jugar', ficha, lado: 'der' }); return; }
    const izq = ficha.includes(v.extremos[0]), der = ficha.includes(v.extremos[1]);
    if (izq && der) { fichaElegida = i; pintarJuego(); }
    else if (izq || der) { fichaElegida = null; mover({ accion: 'jugar', ficha, lado: izq ? 'izq' : 'der' }); }
    else mostrarToast('🁫 Dominó', 'Esa ficha no encaja en ningún lado.');
  }));
  document.querySelectorAll('[data-lado]').forEach((b) => b.addEventListener('click', () => {
    const ficha = v.miMano[fichaElegida]; fichaElegida = null; mover({ accion: 'jugar', ficha, lado: b.dataset.lado });
  }));
}

/* ============================ GANAR DINERO ============================ */
async function renderGanar(cont) {
  const g = await apiGet('/ganancias');
  cont.innerHTML = `
    <h2>💰 Ganar dinero</h2>
    <p>Transmite en vivo y gana monedas con los ❤️ corazones y los 🎁 regalos que te envían.</p>
    <div class="admin-cards ganar-cards">
      <div class="tarjeta-dato"><span>Mi saldo</span><strong>🪙 ${g.saldo}</strong></div>
      <div class="tarjeta-dato"><span>Seguidores</span><strong>${g.seguidores}</strong></div>
      <div class="tarjeta-dato"><span>Ganadas por regalos</span><strong>🪙 ${g.monedas_por_regalos}</strong></div>
      <div class="tarjeta-dato"><span>Ganadas por corazones</span><strong>🪙 ${g.monedas_por_corazones}</strong></div>
      <div class="tarjeta-dato"><span>Ganadas jugando</span><strong>🪙 ${g.monedas_por_juegos}</strong></div>
      <div class="tarjeta-dato"><span>Transmisiones</span><strong>${g.transmisiones}</strong></div>
    </div>
    <p class="nota-pago">Hoy has recibido 🪙 ${g.ganado_hoy_regalos} en regalos (límite diario: 🪙 ${g.limite_diario}).</p>
    <h3>Regalos que has recibido</h3>
    ${g.regalos_recibidos.length ? `<table class="tabla-panel"><thead><tr><th>Regalo</th><th>Cantidad</th><th>Monedas</th></tr></thead><tbody>
      ${g.regalos_recibidos.map((r) => `<tr><td>${r.emoji} ${esc(r.nombre)}</td><td>${r.cantidad}</td><td>🪙 ${r.monedas}</td></tr>`).join('')}</tbody></table>`
      : '<div class="vacio">Todavía no has recibido regalos. ¡Inicia un en vivo!</div>'}
    <h3 style="margin-top:24px;">💵 Recompensas por seguidores</h3>
    <div class="vacio">🚧 Próximamente: según la cantidad de seguidores que tengas podrás recibir recompensas. Mientras tanto, ve sumando seguidores en tus transmisiones.</div>
    <div style="margin-top:16px;"><button class="btn-primario" id="btn-ir-envivo" style="max-width:260px;">🔴 Ir a transmitir</button></div>`;
  document.getElementById('btn-ir-envivo').addEventListener('click', () => irASeccion('envivo'));
}

/* ===================== Si ya hay sesion activa ===================== */
if (getToken()) entrarAlPanel();
