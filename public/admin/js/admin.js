const API = '/api';
const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function irA(id) {
  document.querySelectorAll('.admin-pantalla').forEach((p) => p.classList.remove('admin-activa'));
  document.getElementById(id).classList.add('admin-activa');
}

let adminInstallPrompt = null;
const adminShell = document.querySelector('.admin-shell');
document.getElementById('admin-menu-toggle')?.addEventListener('click', () => {
  const abierto = adminShell.classList.toggle('menu-abierto');
  const boton = document.getElementById('admin-menu-toggle');
  boton.setAttribute('aria-expanded', String(abierto)); boton.innerHTML = abierto ? '✕ Cerrar menú' : '☰ Menú';
});
adminShell?.addEventListener('click', (event) => {
  if (event.target === adminShell && adminShell.classList.contains('menu-abierto')) {
    adminShell.classList.remove('menu-abierto');
    document.getElementById('admin-menu-toggle')?.setAttribute('aria-expanded', 'false');
  }
});
document.querySelectorAll('.admin-item-menu').forEach((button) => button.addEventListener('click', () => {
  adminShell?.classList.remove('menu-abierto');
  document.getElementById('admin-menu-toggle')?.setAttribute('aria-expanded', 'false');
}));
if ('serviceWorker' in navigator) window.addEventListener('load', () => navigator.serviceWorker.register('/admin/service-worker.js', { scope:'/admin/' }).catch(() => {}));
window.addEventListener('beforeinstallprompt', (event) => { event.preventDefault(); adminInstallPrompt = event; });
window.addEventListener('appinstalled', () => {
  adminInstallPrompt = null;
  const button = document.querySelector('[data-admin-instalar]');
  if (button) { button.textContent = '✅ Aplicación instalada'; button.disabled = true; }
});
document.addEventListener('click', async (event) => {
  if (!event.target.closest('[data-admin-instalar]')) return;
  if (window.matchMedia('(display-mode: standalone)').matches) { alert('El panel de ENLAZADOS ya está instalado.'); return; }
  if (!adminInstallPrompt) { alert('Abre el menú ⋮ del navegador y selecciona «Instalar aplicación» o «Añadir a pantalla de inicio». En Safari, usa Compartir → Añadir a pantalla de inicio.'); return; }
  await adminInstallPrompt.prompt();
  await adminInstallPrompt.userChoice;
  adminInstallPrompt = null;
});

document.addEventListener('click', (e) => {
  const btn = e.target.closest('.admin-toggle-ojo');
  if (!btn) return;
  const input = btn.previousElementSibling;
  const mostrar = input.type === 'password';
  input.type = mostrar ? 'text' : 'password';
  btn.textContent = mostrar ? '🙈' : '👁️';
});

/* ===================== Login admin ===================== */
document.getElementById('admin-form-login').addEventListener('submit', async (e) => {
  e.preventDefault();
  const msg = document.getElementById('admin-msg-login');
  msg.textContent = '';
  const datos = Object.fromEntries(new FormData(e.target).entries());
  try {
    const resp = await fetch(`${API}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(datos) });
    const data = await resp.json();
    if (!resp.ok) throw new Error(data.error || 'Error al iniciar sesión');
    if (data.rol !== 'admin') throw new Error('Esta cuenta no tiene permisos de administrador.');
    localStorage.setItem('admin_token', data.token);
    if (data.debe_cambiar_password) { irA('admin-pantalla-cambio-obligatorio'); return; }
    await entrarAlPanelAdmin();
  } catch (err) {
    msg.textContent = err.message;
  }
});

document.getElementById('admin-form-cambio-obligatorio').addEventListener('submit', async (e) => {
  e.preventDefault();
  const msg = document.getElementById('admin-msg-cambio');
  const datos = Object.fromEntries(new FormData(e.target).entries());
  if (datos.password_nueva !== datos.confirmar_password_nueva) { msg.textContent = 'Las contraseñas nuevas no coinciden.'; return; }
  const { ok, data } = await adminPut('/admin/mi-password', datos);
  if (!ok) { msg.textContent = data.error || 'Error al cambiar la contraseña'; return; }
  if (data.token) localStorage.setItem('admin_token', data.token);   // la sesion anterior ya no sirve: se usa la nueva
  await entrarAlPanelAdmin();
});

function adminHeaders(json) {
  const h = { Authorization: `Bearer ${localStorage.getItem('admin_token')}` };
  if (json) h['Content-Type'] = 'application/json';
  return h;
}
async function adminGet(ruta) { return (await fetch(`${API}${ruta}`, { headers: adminHeaders() })).json(); }
async function adminPost(ruta, body) {
  const r = await fetch(`${API}${ruta}`, { method: 'POST', headers: adminHeaders(true), body: JSON.stringify(body || {}) });
  return { ok: r.ok, data: await r.json() };
}
async function adminPatch(ruta, body) {
  const r = await fetch(`${API}${ruta}`, { method: 'PATCH', headers: adminHeaders(true), body: JSON.stringify(body || {}) });
  return { ok: r.ok, data: await r.json() };
}
async function adminPut(ruta, body) {
  const r = await fetch(`${API}${ruta}`, { method: 'PUT', headers: adminHeaders(true), body: JSON.stringify(body || {}) });
  return { ok: r.ok, data: await r.json() };
}
async function adminDelete(ruta, body) {
  const r = await fetch(`${API}${ruta}`, { method: 'DELETE', headers: adminHeaders(true), body: body ? JSON.stringify(body) : undefined });
  return { ok: r.ok, data: await r.json() };
}

document.getElementById('admin-btn-cerrar-sesion').addEventListener('click', () => {
  localStorage.removeItem('admin_token');
  irA('admin-pantalla-login');
});

document.querySelectorAll('.admin-item-menu[data-seccion]').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.admin-item-menu').forEach((b) => b.classList.remove('activo'));
    btn.classList.add('activo');
    mostrarSeccionAdmin(btn.dataset.seccion);
  });
});

async function entrarAlPanelAdmin() {
  const dash = await adminGet('/admin/dashboard');
  if (dash.error) { localStorage.removeItem('admin_token'); irA('admin-pantalla-login'); return; }
  irA('admin-pantalla-panel');
  mostrarSeccionAdmin('dashboard');
}
if (localStorage.getItem('admin_token')) entrarAlPanelAdmin();

async function mostrarSeccionAdmin(seccion) {
  const cont = document.getElementById('admin-contenido');
  if (seccion === 'dashboard') return renderDashboard(cont);
  if (seccion === 'usuarios') return renderUsuarios(cont);
  if (seccion === 'pruebas') return renderPruebas(cont);
  if (seccion === 'promociones') return renderPromociones(cont);
  if (seccion === 'moderacion') return renderModeracion(cont);
  if (seccion === 'publicaciones') return renderPublicaciones(cont);
  if (seccion === 'envivo') return renderEnVivoAdmin(cont);
  if (seccion === 'reportes') return renderReportes(cont);
  if (seccion === 'monedas') return renderMonedas(cont);
  if (seccion === 'estadisticas') return renderEstadisticas(cont);
  if (seccion === 'actividad') return renderActividad(cont);
  if (seccion === 'temporada') return renderTemporada(cont);
  if (seccion === 'avisos') return renderAvisos(cont);
  if (seccion === 'configuracion') return renderConfiguracion(cont);
}

/* ---------- Dashboard ---------- */
async function renderDashboard(cont) {
  cont.innerHTML = '<h2>📊 Dashboard</h2><p>Cargando…</p>';
  const d = await adminGet('/admin/dashboard');
  const tarjetas = [
    ['Usuarios registrados', d.usuarios_registrados],
    ['Conectados (últimos 5 min)', d.usuarios_conectados_recientemente],
    ['Bloqueados / suspendidos', d.usuarios_bloqueados_o_suspendidos],
    ['Fotos pendientes', d.fotos_pendientes_moderacion],
    ['Reportes pendientes', d.reportes_pendientes],
    ['Solicitudes de monedas', d.solicitudes_monedas_pendientes],
    ['Compras por verificar', d.compras_monedas_pendientes],
  ];
  cont.innerHTML = `<h2>📊 Dashboard</h2><div class="admin-cards">${tarjetas.map(([l, v]) => `<div class="admin-card"><span>${l}</span><strong>${v ?? 0}</strong></div>`).join('')}</div>`;
}

/* ---------- Usuarios (incluye ELIMINAR) ---------- */
async function renderUsuarios(cont) {
  cont.innerHTML = `
    <h2>👤 Usuarios</h2>
    <div class="admin-form-inline">
      <input id="admin-busqueda-usuarios" placeholder="Buscar por nombre, correo, teléfono o usuario">
      <select id="admin-filtro-estado">
        <option value="">Todos los estados</option>
        <option value="activo">Activo</option>
        <option value="suspendido">Suspendido</option>
        <option value="bloqueado">Bloqueado</option>
      </select>
      <button class="admin-btn-mini" id="admin-btn-buscar-usuarios">Buscar</button>
    </div>
    <div id="admin-tabla-usuarios">Cargando…</div>
  `;

  async function cargar() {
    const busqueda = document.getElementById('admin-busqueda-usuarios').value;
    const estado = document.getElementById('admin-filtro-estado').value;
    const params = new URLSearchParams();
    if (busqueda) params.set('busqueda', busqueda);
    if (estado) params.set('estado', estado);
    const usuarios = await adminGet(`/admin/usuarios?${params}`);
    const destino = document.getElementById('admin-tabla-usuarios');
    if (!usuarios.length) { destino.innerHTML = '<div class="admin-vacio">Sin resultados.</div>'; return; }
    destino.innerHTML = `
      <table class="admin-tabla">
        <thead><tr><th>Nombre</th><th>Correo</th><th>Ciudad</th><th>Rol</th><th>Estado</th><th>Prueba gratuita</th><th>Acciones</th></tr></thead>
        <tbody>
          ${usuarios.map((u) => `
            <tr>
              <td>${esc(u.nombre)}</td>
              <td>${u.correo || u.telefono || u.nombre_usuario || '—'}</td>
              <td>${esc(u.ciudad || '—')}</td>
              <td>${esc(u.rol)}</td>
              <td>${esc(u.estado_cuenta)}</td>
              <td>${u.rol === 'usuario' ? (u.prueba_activa ? `🎁 ${u.dias_prueba_restantes} días · vence ${new Date(`${u.prueba_hasta}T12:00:00-05:00`).toLocaleDateString('es-CO')}` : `Vencida · ${u.prueba_hasta ? new Date(`${u.prueba_hasta}T12:00:00-05:00`).toLocaleDateString('es-CO') : '—'}`) : '—'}</td>
              <td>
                ${u.estado_cuenta !== 'activo' ? `<button class="admin-btn-mini exito" data-estado="activo" data-id="${u.id}">Activar</button>` : ''}
                ${u.estado_cuenta !== 'suspendido' ? `<button class="admin-btn-mini" data-estado="suspendido" data-id="${u.id}">Suspender</button>` : ''}
                ${u.estado_cuenta !== 'bloqueado' ? `<button class="admin-btn-mini" data-estado="bloqueado" data-id="${u.id}">Bloquear</button>` : ''}
                ${u.rol !== 'admin' ? `<button class="admin-btn-mini" data-reset-pass="${u.id}" data-nombre="${esc(u.nombre)}">🔑 Restablecer contraseña</button>` : ''}
                ${u.rol !== 'admin' ? `<button class="admin-btn-mini exito" data-regalar-mes="${u.id}" data-nombre="${esc(u.nombre)}">🎁 Regalar meses</button>` : ''}
                ${u.rol !== 'admin' ? `<button class="admin-btn-mini peligro" data-eliminar="${u.id}" data-nombre="${esc(u.nombre)}">🗑️ Eliminar</button>` : ''}
              </td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    `;
    destino.querySelectorAll('[data-estado]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const motivo = prompt('Motivo (opcional):') || '';
        await adminPatch(`/admin/usuarios/${btn.dataset.id}/estado`, { estado: btn.dataset.estado, motivo });
        cargar();
      });
    });
    destino.querySelectorAll('[data-reset-pass]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (!confirm(`¿Crear una contraseña temporal para ${btn.dataset.nombre}? La contraseña actual dejará de servir.`)) return;
        const { ok, data } = await adminPost(`/admin/usuarios/${btn.dataset.resetPass}/restablecer-password`, {});
        if (!ok) { alert(data.error || 'No se pudo restablecer'); return; }
        prompt(`Contraseña temporal de ${data.nombre} (cópiala y entrégasela; no se vuelve a mostrar). Al entrar tendrá que elegir una nueva:`, data.password_temporal);
      });
    });
    destino.querySelectorAll('[data-regalar-mes]').forEach((btn) => btn.addEventListener('click', async () => {
      const meses = Number(prompt(`¿Cuántos meses gratis regalar a ${btn.dataset.nombre}? (1–36)`));
      if (!Number.isInteger(meses) || meses < 1 || meses > 36) return;
      const motivo = prompt('Mensaje que recibirá el usuario:', `Te hemos regalado ${meses} mes(es) gratis en Enlazados. ¡Disfrútalos!`) || '';
      const result = await adminPost('/admin/promociones', { tipo: 'meses', cantidad: meses, usuario_id: btn.dataset.regalarMes, mensaje: motivo, idempotencia: crypto.randomUUID() });
      alert(result.ok ? result.data.mensaje : (result.data.error || 'No se pudo aplicar el regalo.'));
      if (result.ok) cargar();
    }));
    destino.querySelectorAll('[data-eliminar]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const confirmacion = prompt(`Esto ELIMINA PERMANENTEMENTE la cuenta de "${esc(btn.dataset.nombre)}" (perfil, fotos, amigos, mensajes, todo). Esta acción no se puede deshacer.\n\nEscribe ELIMINAR para confirmar:`);
        if (confirmacion !== 'ELIMINAR') return;
        const { ok, data } = await adminDelete(`/admin/usuarios/${btn.dataset.eliminar}`, { motivo: 'Eliminado desde el panel admin' });
        if (!ok) { alert(data.error || 'No se pudo eliminar'); return; }
        cargar();
      });
    });
  }
  document.getElementById('admin-btn-buscar-usuarios').addEventListener('click', cargar);
  cargar();
}

/* ---------- Moderacion de fotos ---------- */
async function renderModeracion(cont) {
  cont.innerHTML = `
    <h2>🖼️ Moderación de fotos</h2>
    <div class="admin-tabs">
      <button class="admin-tab activa" data-estado="pendiente">Pendientes</button>
      <button class="admin-tab" data-estado="aprobada">Aprobadas</button>
      <button class="admin-tab" data-estado="rechazada">Rechazadas</button>
    </div>
    <div id="admin-fotos-lista">Cargando…</div>
  `;
  async function cargar(estado) {
    cont.querySelectorAll('.admin-tab').forEach((b) => b.classList.toggle('activa', b.dataset.estado === estado));
    const fotos = await adminGet(`/admin/fotos?estado=${estado}`);
    const lista = document.getElementById('admin-fotos-lista');
    if (!fotos.length) { lista.innerHTML = '<div class="admin-vacio">No hay fotos en este estado.</div>'; return; }
    lista.innerHTML = `
      <table class="admin-tabla">
        <thead><tr><th>Foto</th><th>Usuario</th><th>Fecha</th><th>Acciones</th></tr></thead>
        <tbody>
          ${fotos.map((f) => `
            <tr>
              <td><img class="admin-foto-mini" src="${esc(f.ruta_archivo)}"></td>
              <td>${esc(f.nombre)}</td>
              <td>${new Date(f.creado_en).toLocaleDateString()}</td>
              <td>
                <button class="admin-btn-mini exito" data-decision="aprobada" data-id="${f.id}">Aprobar</button>
                <button class="admin-btn-mini peligro" data-decision="rechazada" data-id="${f.id}">Rechazar</button>
              </td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    `;
    lista.querySelectorAll('[data-decision]').forEach((btn) => {
      btn.addEventListener('click', async () => { await adminPatch(`/admin/fotos/${btn.dataset.id}`, { decision: btn.dataset.decision }); cargar(estado); });
    });
  }
  cont.querySelectorAll('.admin-tab').forEach((b) => b.addEventListener('click', () => cargar(b.dataset.estado)));
  cargar('pendiente');
}

/* ---------- Reportes ---------- */
async function renderReportes(cont) {
  cont.innerHTML = `
    <h2>🚨 Centro de reportes</h2>
    <div class="admin-tabs">
      <button class="admin-tab activa" data-estado="pendiente">Pendientes</button>
      <button class="admin-tab" data-estado="en_revision">En revisión</button>
      <button class="admin-tab" data-estado="resuelto">Resueltos</button>
      <button class="admin-tab" data-estado="descartado">Descartados</button>
    </div>
    <div id="admin-reportes-lista">Cargando…</div>
  `;
  async function cargar(estado) {
    cont.querySelectorAll('.admin-tab').forEach((b) => b.classList.toggle('activa', b.dataset.estado === estado));
    const reportes = await adminGet(`/admin/reportes?estado=${estado}`);
    const lista = document.getElementById('admin-reportes-lista');
    if (!reportes.length) { lista.innerHTML = '<div class="admin-vacio">No hay reportes en este estado.</div>'; return; }
    lista.innerHTML = `
      <table class="admin-tabla">
        <thead><tr><th>Reportante</th><th>Reportado</th><th>Motivo</th><th>Descripción</th><th>Fecha</th><th>Acciones</th></tr></thead>
        <tbody>
          ${reportes.map((r) => `
            <tr>
              <td>${esc(r.reportante_nombre || '—')}</td>
              <td>${esc(r.reportado_nombre || '—')}</td>
              <td>${esc(r.motivo)}</td>
              <td>${esc(r.descripcion || '—')}</td>
              <td>${new Date(r.creado_en).toLocaleDateString()}</td>
              <td>
                ${estado === 'pendiente' ? `<button class="admin-btn-mini" data-accion="revision" data-id="${r.id}">🔎 Revisar</button>` : ''}
                ${estado === 'en_revision' || estado === 'pendiente' ? `
                  <button class="admin-btn-mini" data-accion="mensaje" data-id="${r.id}">✉️ Escribir a quien reportó</button>
                  <button class="admin-btn-mini" data-accion="sin_accion" data-id="${r.id}">Sin acción</button>
                  <button class="admin-btn-mini" data-accion="advertir" data-id="${r.id}" data-usuario="${r.reportado_id || ''}">Advertir</button>
                  <button class="admin-btn-mini" data-accion="suspender" data-id="${r.id}" data-usuario="${r.reportado_id || ''}">Suspender</button>
                  <button class="admin-btn-mini peligro" data-accion="bloquear" data-id="${r.id}" data-usuario="${r.reportado_id || ''}">Bloquear</button>
                  <button class="admin-btn-mini peligro" data-accion="eliminar" data-id="${r.id}" data-usuario="${r.reportado_id || ''}">Eliminar</button>` : ''}
              </td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    `;
    lista.querySelectorAll('[data-accion]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const accion = btn.dataset.accion;
        const id = btn.dataset.id;
        const usuario = btn.dataset.usuario;
        if (accion === 'revision') {
          await adminPatch(`/admin/reportes/${id}`, { estado: 'en_revision', nota: 'El administrador comenzó la revisión' });
        } else if (accion === 'mensaje') {
          const texto = prompt('Mensaje para quien hizo el reporte (solo lo verá esa persona):', 'Tu reporte fue recibido y está siendo revisado.');
          if (!texto) return;
          const { ok, data } = await adminPost(`/admin/reportes/${id}/mensaje`, { mensaje: texto });
          alert(ok ? 'Mensaje enviado.' : (data.error || 'No se pudo enviar'));
          return;
        } else if (accion === 'sin_accion') {
          await adminPatch(`/admin/reportes/${id}`, { estado: 'descartado', nota: 'Resultado: no se tomó acción' });
        } else if (accion === 'advertir') {
          if (usuario) await adminPost('/admin/notificaciones', { usuario_id: usuario, mensaje: 'Advertencia del administrador: recibimos un reporte sobre tu comportamiento. Por favor respeta las reglas de la plataforma.' });
          await adminPatch(`/admin/reportes/${id}`, { estado: 'resuelto', nota: 'Resultado: se advirtió al usuario' });
        } else if (accion === 'suspender' || accion === 'bloquear') {
          if (usuario) await adminPatch(`/admin/usuarios/${usuario}/estado`, { estado: accion === 'suspender' ? 'suspendido' : 'bloqueado', motivo: 'Decisión sobre un reporte' });
          await adminPatch(`/admin/reportes/${id}`, { estado: 'resuelto', nota: `Resultado: usuario ${accion === 'suspender' ? 'suspendido' : 'bloqueado'}` });
        } else if (accion === 'eliminar') {
          if (!usuario || prompt('Esto ELIMINA la cuenta del usuario reportado. Escribe ELIMINAR para confirmar:') !== 'ELIMINAR') return;
          await adminPatch(`/admin/reportes/${id}`, { estado: 'resuelto', nota: 'Resultado: cuenta eliminada' });
          await adminDelete(`/admin/usuarios/${usuario}`, { motivo: 'Eliminado por un reporte' });
        }
        cargar(estado);
      });
    });
  }

  cont.querySelectorAll('.admin-tab').forEach((b) => b.addEventListener('click', () => cargar(b.dataset.estado)));
  cargar('pendiente');
}

/* ---------- Monedas (solicitadas vs compradas) ---------- */
async function renderMonedas(cont) {
  cont.innerHTML = `
    <h2>🪙 Monedas</h2>
    <div class="admin-tabs">
      <button class="admin-tab activa" data-vista="solicitadas">Monedas solicitadas</button>
      <button class="admin-tab" data-vista="compradas">Monedas compradas</button>
    </div>
    <div class="admin-tabs">
      <button class="admin-tab activa" data-estado="pendiente">Pendientes</button>
      <button class="admin-tab" data-estado="aprobada">Aprobadas</button>
      <button class="admin-tab" data-estado="rechazada">Rechazadas</button>
    </div>
    <div id="admin-monedas-lista">Cargando…</div>
  `;
  let vista = 'solicitadas';
  let estado = 'pendiente';
  const tabsVista = cont.querySelectorAll('[data-vista]');
  const tabsEstado = cont.querySelectorAll('[data-estado]');

  async function cargar() {
    tabsVista.forEach((b) => b.classList.toggle('activa', b.dataset.vista === vista));
    tabsEstado.forEach((b) => b.classList.toggle('activa', b.dataset.estado === estado));
    const lista = document.getElementById('admin-monedas-lista');
    if (vista === 'solicitadas') {
      const datos = await adminGet(`/admin/monedas/solicitudes?estado=${estado}`);
      if (!datos.length) { lista.innerHTML = '<div class="admin-vacio">No hay solicitudes en este estado.</div>'; return; }
      lista.innerHTML = `
        <table class="admin-tabla">
          <thead><tr><th>Usuario</th><th>Cantidad</th><th>Mensaje</th><th>Fecha</th><th>Acciones</th></tr></thead>
          <tbody>${datos.map((s) => `
            <tr><td>${esc(s.nombre)}</td><td>${s.cantidad_solicitada}</td><td>${esc(s.mensaje || '—')}</td>
            <td>${new Date(s.creado_en).toLocaleDateString()}</td>
            <td>${estado === 'pendiente' ? `
              <button class="admin-btn-mini exito" data-sol="aprobar" data-id="${s.id}">Aprobar</button>
              <button class="admin-btn-mini peligro" data-sol="rechazar" data-id="${s.id}">Rechazar</button>` : estado}</td></tr>`).join('')}
          </tbody>
        </table>`;
      lista.querySelectorAll('[data-sol]').forEach((btn) => btn.addEventListener('click', async () => {
        await adminPatch(`/admin/monedas/solicitudes/${btn.dataset.id}`, { decision: btn.dataset.sol });
        cargar();
      }));
    } else {
      const datos = await adminGet(`/admin/monedas/compras?estado=${estado}`);
      if (!datos.length) { lista.innerHTML = '<div class="admin-vacio">No hay compras en este estado.</div>'; return; }
      lista.innerHTML = `
        <table class="admin-tabla">
          <thead><tr><th>Usuario</th><th>Método</th><th>Cant. solicitada</th><th>Valor pagado (COP)</th><th>Comprobante</th><th>Cant. aprobada</th><th>Fecha</th><th>Acciones</th></tr></thead>
          <tbody>${datos.map((c) => `
            <tr><td>${esc(c.nombre)}</td><td>${esc(c.metodo)}</td><td>${c.cantidad_solicitada}</td>
            <td>${c.monto_declarado != null ? '$' + Number(c.monto_declarado).toLocaleString('es-CO') : '—'}</td>
            <td>${c.comprobante_ruta ? `<a href="#" data-ver-comprobante="${esc(c.comprobante_ruta.split('/').pop())}"><img class="admin-foto-mini" data-img-comprobante="${esc(c.comprobante_ruta.split('/').pop())}" alt="comprobante"></a>` : '—'}</td>
            <td>${estado === 'pendiente'
              ? `<input type="number" min="1" value="${c.cantidad_solicitada}" data-cant="${c.id}" style="width:70px;padding:5px;border:1px solid #e2defa;border-radius:6px;">`
              : (c.cantidad_aprobada ?? '—')}</td>
            <td>${new Date(c.creado_en).toLocaleString()}</td>
            <td>${estado === 'pendiente' ? `
              <button class="admin-btn-mini exito" data-compra="aprobar" data-id="${c.id}">Aprobar</button>
              <button class="admin-btn-mini peligro" data-compra="rechazar" data-id="${c.id}">Rechazar</button>` : estado}</td></tr>`).join('')}
          </tbody>
        </table>
        <p style="color:#6b6785;font-size:.82rem;margin-top:8px;">Si el dinero recibido no corresponde a lo solicitado, cambia la "Cant. aprobada" antes de aprobar: esa será la cantidad que se acredite.</p>`;
      // Los comprobantes son privados: se descargan con la sesion del admin y se muestran localmente
      lista.querySelectorAll('[data-img-comprobante]').forEach(async (img) => {
        try {
          const r = await fetch(`${API}/comprobantes/${img.dataset.imgComprobante}`, { headers: adminHeaders() });
          if (!r.ok) return;
          const url = URL.createObjectURL(await r.blob());
          img.src = url;
          img.closest('a').addEventListener('click', (e) => { e.preventDefault(); window.open(url, '_blank'); });
        } catch (e) { /* sin vista previa */ }
      });
      lista.querySelectorAll('[data-compra]').forEach((btn) => btn.addEventListener('click', async () => {
        const input = lista.querySelector(`[data-cant="${btn.dataset.id}"]`);
        await adminPatch(`/admin/monedas/compras/${btn.dataset.id}`, {
          decision: btn.dataset.compra, cantidad_aprobada: input ? Number(input.value) : undefined,
        });
        cargar();
      }));
    }
  }
  tabsVista.forEach((b) => b.addEventListener('click', () => { vista = b.dataset.vista; cargar(); }));
  tabsEstado.forEach((b) => b.addEventListener('click', () => { estado = b.dataset.estado; cargar(); }));
  cargar();
}

/* ---------- Estadisticas ---------- */
async function renderEstadisticas(cont) {
  cont.innerHTML = '<h2>📈 Estadísticas</h2><p>Cargando…</p>';
  const e = await adminGet('/admin/estadisticas');
  cont.innerHTML = `
    <h2>📈 Estadísticas</h2>
    <div class="admin-cards">
      <div class="admin-card"><span>Llamadas totales</span><strong>${e.total_llamadas}</strong></div>
      <div class="admin-card"><span>Mensajes totales</span><strong>${e.total_mensajes}</strong></div>
      <div class="admin-card"><span>Monedas entregadas en total</span><strong>${e.monedas_entregadas}</strong></div>
    </div>
    <h3>Monedas por origen</h3>
    <div class="admin-cards">
      <div class="admin-card"><span>Compradas</span><strong>${e.monedas_desglose.compradas}</strong></div>
      <div class="admin-card"><span>Solicitadas al admin</span><strong>${e.monedas_desglose.solicitadas}</strong></div>
      <div class="admin-card"><span>Gratis de bienvenida</span><strong>${e.monedas_desglose.gratis_de_bienvenida}</strong></div>
      <div class="admin-card"><span>Promociones</span><strong>${e.monedas_desglose.promociones}</strong></div>
      <div class="admin-card"><span>Recompensas</span><strong>${e.monedas_desglose.recompensas}</strong></div>
      <div class="admin-card"><span>Consumidas (chat/llamadas)</span><strong>${e.monedas_desglose.consumidas}</strong></div>
    </div>
    <h3>Registros por día (últimos 14 días)</h3>
    <table class="admin-tabla">
      <thead><tr><th>Día</th><th>Registros</th></tr></thead>
      <tbody>${e.registros_por_dia.length ? e.registros_por_dia.map((r) => `<tr><td>${r.dia}</td><td>${r.total}</td></tr>`).join('') : '<tr><td colspan="2">Sin registros en este período.</td></tr>'}</tbody>
    </table>
    <h3>Actividad, uso y recargas por usuario</h3>
    <table class="admin-tabla"><thead><tr><th>Usuario</th><th>Tiempo activo</th><th>Mensajes + llamadas</th><th>Recargas</th><th>Monedas recargadas</th></tr></thead>
      <tbody>${(e.usuarios_top || []).map(u => `<tr><td>${esc(u.nombre)}</td><td>${Math.floor(Number(u.tiempo_activo_segundos)/3600)} h ${Math.floor((Number(u.tiempo_activo_segundos)%3600)/60)} min</td><td>${u.uso_total} (${u.mensajes} mensajes, ${u.llamadas} llamadas)</td><td>${u.cantidad_recargas}</td><td>${u.monedas_recargadas}</td></tr>`).join('') || '<tr><td colspan="5">Sin datos de actividad.</td></tr>'}</tbody>
    </table>
    <h3>Usuarios con más recargas</h3>
    <table class="admin-tabla"><thead><tr><th>Usuario</th><th>Total de recargas</th><th>Monedas recargadas</th></tr></thead>
      <tbody>${(e.usuarios_mas_recargan || []).map(u=>`<tr><td>${esc(u.nombre)}</td><td>${u.cantidad_recargas}</td><td>${u.monedas_recargadas}</td></tr>`).join('')||'<tr><td colspan="3">Todavía no hay recargas aprobadas.</td></tr>'}</tbody></table>
  `;
}

async function renderPruebas(cont) {
  cont.innerHTML = '<h2>🎁 Periodos gratis</h2><p>Cargando…</p>';
  const lista = await adminGet('/admin/usuarios/prueba');
  cont.innerHTML = `<h2>🎁 Periodos gratis</h2><p>Fechas individuales, inicio y vencimiento. El periodo termina a las 00:00 de la fecha indicada.</p>
    <table class="admin-tabla"><thead><tr><th>Usuario</th><th>Registro</th><th>Inicio</th><th>Vence</th><th>Días restantes</th><th>Estado</th><th></th></tr></thead><tbody>
      ${lista.map(u=>`<tr><td>${esc(u.nombre)}</td><td>${new Date(u.creado_en).toLocaleDateString('es-CO')}</td><td>${u.prueba_desde || '—'}</td><td>${u.prueba_hasta || '—'}</td><td>${u.dias_restantes}</td><td>${u.activa?'Activa':'Vencida'}</td><td><button class="admin-btn-mini exito" data-prueba-regalar="${u.id}" data-nombre="${esc(u.nombre)}">Regalar meses</button></td></tr>`).join('')}
    </tbody></table>`;
  cont.querySelectorAll('[data-prueba-regalar]').forEach(btn=>btn.onclick=async()=>{
    const meses=Number(prompt(`Meses adicionales para ${btn.dataset.nombre} (1–36):`)); if(!Number.isInteger(meses)||meses<1||meses>36)return;
    btn.disabled=true;
    const r=await adminPost('/admin/promociones',{tipo:'meses',cantidad:meses,usuario_id:btn.dataset.pruebaRegalar,mensaje:`Te hemos regalado ${meses} mes(es) gratis en Enlazados. ¡Gracias por participar!`,idempotencia:crypto.randomUUID()});
    alert(r.ok?r.data.mensaje:(r.data.error||'No se pudo aplicar el regalo.')); if(r.ok)renderPruebas(cont);
  });
}

async function renderPromociones(cont) {
  cont.innerHTML=`<h2>🎉 Promociones</h2><p>Entrega monedas o meses adicionales a todos los usuarios activos o a una persona. Cada operación queda registrada para evitar duplicados.</p>
    <form id="form-promocion" class="admin-form-inline" style="align-items:flex-end;flex-wrap:wrap">
      <label>Beneficio<select name="tipo"><option value="monedas">Monedas gratis</option><option value="meses">Meses gratis</option></select></label>
      <label>Cantidad<input name="cantidad" type="number" min="1" max="100000" value="30" required></label>
      <label>Destinatario<select name="destinatario"><option value="">Todos los usuarios activos</option><option value="individual">Una persona</option></select></label>
      <label id="promo-busqueda-wrap" hidden>Buscar usuario<input id="promo-busqueda" placeholder="Escribe un nombre"></label>
      <label id="promo-usuario-wrap" hidden>Usuario<select name="usuario_id" id="promo-usuario"></select></label>
      <label style="min-width:min(100%,420px)">Mensaje<textarea name="mensaje" maxlength="500" placeholder="Mensaje que recibirán los usuarios" rows="3"></textarea></label>
      <label>Fecha de promoción (opcional)<input name="fecha_promocion" type="datetime-local"></label>
      <button class="admin-btn-primario" type="submit">Aplicar promoción</button>
    </form><p id="promo-resultado" class="admin-msg"></p>`;
  const form=cont.querySelector('#form-promocion');
  const recipient=form.elements.destinatario;
  const toggle=()=>{const individual=recipient.value==='individual';cont.querySelector('#promo-busqueda-wrap').hidden=!individual;cont.querySelector('#promo-usuario-wrap').hidden=!individual;};
  recipient.onchange=toggle;
  let buscarTimer;
  cont.querySelector('#promo-busqueda').oninput=()=>{clearTimeout(buscarTimer);buscarTimer=setTimeout(async()=>{
    const qs=new URLSearchParams({busqueda:cont.querySelector('#promo-busqueda').value}); const rows=await adminGet(`/admin/usuarios?${qs}`); const select=cont.querySelector('#promo-usuario');
    select.innerHTML=rows.filter(u=>u.rol==='usuario').map(u=>`<option value="${u.id}">${esc(u.nombre)}${u.correo?` · ${esc(u.correo)}`:''}</option>`).join('');
  },300);};
  form.onsubmit=async e=>{e.preventDefault();const fd=new FormData(form);const data={tipo:fd.get('tipo'),cantidad:Number(fd.get('cantidad')),mensaje:fd.get('mensaje'),fecha_promocion:fd.get('fecha_promocion')||undefined,idempotencia:crypto.randomUUID()};if(fd.get('destinatario')==='individual'){data.usuario_id=fd.get('usuario_id');if(!data.usuario_id){cont.querySelector('#promo-resultado').textContent='Busca y selecciona primero a la persona.';return;}}
    const submit=form.querySelector('[type="submit"]');submit.disabled=true;
    if(data.fecha_promocion)data.fecha_promocion=new Date(`${data.fecha_promocion}-05:00`).toISOString();
    const r=await adminPost('/admin/promociones',data);cont.querySelector('#promo-resultado').textContent=r.ok?r.data.mensaje:(r.data.error||'No se pudo aplicar la promoción.');submit.disabled=false;};
}

/* ---------- Actividad ---------- */
async function renderActividad(cont) {
  cont.innerHTML = '<h2>📋 Actividad</h2><p>Cargando…</p>';
  const acciones = await adminGet('/admin/actividad');
  cont.innerHTML = `
    <h2>📋 Actividad</h2>
    ${acciones.length ? `
      <table class="admin-tabla">
        <thead><tr><th>Fecha</th><th>Admin</th><th>Acción</th><th>Usuario afectado</th><th>Motivo</th></tr></thead>
        <tbody>${acciones.map((a) => `<tr><td>${new Date(a.creado_en).toLocaleString()}</td><td>${esc(a.admin_nombre || '—')}</td><td>${esc(a.accion)}</td><td>${esc(a.usuario_afectado_nombre || '—')}</td><td>${esc(a.motivo || '—')}</td></tr>`).join('')}</tbody>
      </table>
    ` : '<div class="admin-vacio">Aún no hay acciones registradas.</div>'}
  `;
}

/* ---------- Configuracion ---------- */
async function renderConfiguracion(cont) {
  cont.innerHTML = '<h2>⚙️ Configuración de la plataforma</h2><p>Cargando…</p>';
  const config = await adminGet('/admin/configuracion');
  cont.innerHTML = `
    <h2>⚙️ Configuración de la plataforma</h2>
    <table class="admin-tabla">
      <thead><tr><th>Parámetro</th><th>Descripción</th><th>Valor</th><th></th></tr></thead>
      <tbody>
        ${config.filter((c) => c.clave !== 'informacion_plataforma' && c.clave !== 'tema_temporada').map((c) => `
          <tr>
            <td><code>${esc(c.clave)}</code></td>
            <td>${esc(c.descripcion || '')}</td>
            <td><input data-clave="${esc(c.clave)}" value="${c.valor}" style="width:120px;padding:6px 8px;border-radius:6px;border:1px solid #e2defa;"></td>
            <td><button class="admin-btn-mini" data-guardar="${esc(c.clave)}">Guardar</button></td>
          </tr>
        `).join('')}
      </tbody>
    </table>
    <p id="admin-msg-config" style="margin-top:10px;color:#1e7d3c;"></p>
  `;
  cont.querySelectorAll('[data-guardar]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const clave = btn.dataset.guardar;
      const valor = cont.querySelector(`[data-clave="${clave}"]`).value;
      const { ok } = await adminPatch(`/admin/configuracion/${clave}`, { valor });
      document.getElementById('admin-msg-config').textContent = ok ? `"${clave}" actualizado.` : 'Error al guardar.';
    });
  });

  cont.insertAdjacentHTML('beforeend', `
    <h3 style="margin-top:28px;">Seguridad de tu cuenta de administrador</h3>
    <form id="admin-form-password" style="max-width:360px;display:flex;flex-direction:column;gap:10px;">
      <input name="password_actual" type="password" placeholder="Contraseña actual" required>
      <input name="password_nueva" type="password" placeholder="Nueva contraseña (mínimo 8 caracteres)" required minlength="8">
      <button type="submit" class="admin-btn-primario" style="max-width:220px;">Cambiar mi contraseña</button>
    </form>
    <p id="admin-msg-password" style="margin-top:8px;"></p>
  `);
  document.getElementById('admin-form-password').addEventListener('submit', async (e) => {
    e.preventDefault();
    const datos = Object.fromEntries(new FormData(e.target).entries());
    const { ok, data } = await adminPut('/admin/mi-password', datos);
    document.getElementById('admin-msg-password').textContent = ok ? 'Contraseña actualizada.' : (data.error || 'Error al cambiar la contraseña');
    if (ok) { if (data.token) localStorage.setItem('admin_token', data.token); e.target.reset(); }
  });
}

/* ---------- Avisos e informacion ---------- */
async function renderAvisos(cont) {
  const config = await adminGet('/admin/configuracion');
  const info = (config.find((c) => c.clave === 'informacion_plataforma') || {}).valor || '';
  cont.innerHTML = `
    <h2>📢 Avisos e información</h2>
    <h3>Enviar aviso a TODOS los usuarios (aparece en su campanita 🔔)</h3>
    <form id="admin-form-aviso" style="max-width:520px;display:flex;flex-direction:column;gap:10px;">
      <textarea name="mensaje" rows="3" placeholder="Ej: La plataforma estará en mantenimiento esta noche." required style="padding:10px;border:1px solid #e2defa;border-radius:8px;"></textarea>
      <button class="admin-btn-primario" type="submit" style="max-width:220px;">Enviar a todos</button>
    </form>
    <p id="admin-msg-aviso" style="color:#1e7d3c;"></p>
    <h3 style="margin-top:28px;">Texto de la sección "Información" que ven los usuarios</h3>
    <form id="admin-form-info" style="max-width:720px;display:flex;flex-direction:column;gap:10px;">
      <textarea name="valor" rows="14" style="padding:10px;border:1px solid #e2defa;border-radius:8px;">${info.replace(/</g, '&lt;')}</textarea>
      <button class="admin-btn-primario" type="submit" style="max-width:220px;">Guardar información</button>
    </form>
    <p id="admin-msg-info" style="color:#1e7d3c;"></p>
  `;
  document.getElementById('admin-form-aviso').addEventListener('submit', async (e) => {
    e.preventDefault();
    const datos = Object.fromEntries(new FormData(e.target).entries());
    const { ok, data } = await adminPost('/admin/notificaciones', datos);
    document.getElementById('admin-msg-aviso').textContent = ok ? data.mensaje : (data.error || 'Error');
    if (ok) e.target.reset();
  });
  document.getElementById('admin-form-info').addEventListener('submit', async (e) => {
    e.preventDefault();
    const datos = Object.fromEntries(new FormData(e.target).entries());
    const { ok } = await adminPatch('/admin/configuracion/informacion_plataforma', datos);
    document.getElementById('admin-msg-info').textContent = ok ? 'Información actualizada: ya la ven todos los usuarios.' : 'Error al guardar';
  });
}

/* ---------- Publicaciones del mural ---------- */
async function renderPublicaciones(cont) {
  cont.innerHTML = '<h2>📰 Publicaciones del mural</h2><p>Cargando…</p>';
  const lista = await adminGet('/admin/publicaciones');
  if (!Array.isArray(lista) || !lista.length) {
    cont.innerHTML = '<h2>📰 Publicaciones del mural</h2><div class="admin-vacio">Aún no hay publicaciones.</div>';
    return;
  }
  cont.innerHTML = `
    <h2>📰 Publicaciones del mural</h2>
    <p style="color:#6b6785;">Las publicaciones permanecen en el historial. Puedes eliminar las que incumplan las reglas.</p>
    <table class="admin-tabla">
      <thead><tr><th>Contenido</th><th>Autor</th><th>Texto</th><th>❤️</th><th>💬</th><th>Estado</th><th>Acción</th></tr></thead>
      <tbody>
        ${lista.map((p) => `
          <tr>
            <td>${p.tipo === 'video'
              ? `<video src="${esc(p.ruta_archivo)}" controls style="width:140px;border-radius:8px;"></video>`
              : `<a href="${esc(p.ruta_archivo)}" target="_blank"><img class="admin-foto-mini" src="${esc(p.ruta_archivo)}"></a>`}</td>
            <td>${esc(p.nombre)}</td>
            <td>${(p.texto || '—').replace(/</g, '&lt;')}</td>
            <td>${p.likes}</td><td>${p.comentarios}</td>
            <td>Permanente</td>
            <td><button class="admin-btn-mini peligro" data-eliminar-pub="${p.id}">🗑️ Eliminar</button></td>
          </tr>`).join('')}
      </tbody>
    </table>`;
  cont.querySelectorAll('[data-eliminar-pub]').forEach((b) => b.addEventListener('click', async () => {
    const motivo = prompt('Motivo (opcional). La persona recibirá un aviso:') ;
    if (motivo === null) return;
    await adminDelete(`/admin/publicaciones/${b.dataset.eliminarPub}`, { motivo });
    renderPublicaciones(cont);
  }));
}

/* ---------- En vivo, regalos y juegos ---------- */
async function renderEnVivoAdmin(cont) {
  cont.innerHTML = '<h2>🔴 En vivo y juegos</h2><p>Cargando…</p>';
  const [lives, regalos, partidas, videos] = await Promise.all([adminGet('/admin/lives'), adminGet('/admin/regalos'), adminGet('/admin/partidas'), adminGet('/admin/live-videos')]);
  const dur = (a, b) => { const m = Math.round((new Date(b) - new Date(a)) / 60000); return `${m} min`; };
  cont.innerHTML = `
    <h2>🔴 En vivo y juegos</h2>
    <h3>Transmisiones activas ahora</h3>
    ${lives.activos.length ? `<table class="admin-tabla"><thead><tr><th>Anfitrión</th><th>Título</th><th>👁</th><th>❤️</th><th>Desde</th><th>Acción</th></tr></thead><tbody>
      ${lives.activos.map((l) => `<tr><td>${esc(l.nombre)}</td><td>${(l.titulo || '').replace(/</g, '&lt;')}</td><td>${l.espectadores}</td><td>${l.corazones}</td><td>${new Date(l.iniciado_en).toLocaleTimeString()}</td>
        <td><button class="admin-btn-mini peligro" data-fin-live="${l.host_id}">⏹ Finalizar</button></td></tr>`).join('')}</tbody></table>`
      : '<div class="admin-vacio">No hay transmisiones activas.</div>'}
    <h3 style="margin-top:24px;">Catálogo de regalos</h3>
    <p style="color:#6b6785;font-size:.88rem;">El precio es lo que paga quien envía. Quien transmite recibe el porcentaje configurado (Configuración → <code>porcentaje_regalo_anfitrion</code>).</p>
    <table class="admin-tabla"><thead><tr><th>Regalo</th><th>Costo (monedas)</th><th>Activo</th><th></th></tr></thead><tbody>
      ${regalos.map((g) => `<tr><td>${g.emoji} ${esc(g.nombre)}</td>
        <td><input type="number" min="1" max="1000" value="${g.costo_monedas}" data-costo="${esc(g.clave)}" style="width:80px;padding:5px;border:1px solid #e2defa;border-radius:6px;"></td>
        <td><input type="checkbox" data-activo="${esc(g.clave)}" ${g.activo ? 'checked' : ''}></td>
        <td><button class="admin-btn-mini" data-guardar-regalo="${esc(g.clave)}">Guardar</button></td></tr>`).join('')}</tbody></table>
    <p id="admin-msg-regalos" style="color:#1e7d3c;"></p>
    <h3 style="margin-top:24px;">Videos cortos publicados</h3>
    ${videos.length ? `<table class="admin-tabla"><thead><tr><th>Usuario</th><th>Video</th><th>Descripción</th><th>Duración</th><th>Reportes</th><th>Acción</th></tr></thead><tbody>
      ${videos.map((v) => `<tr><td>${esc(v.nombre)}</td><td><video data-admin-live-video="${v.id}" controls playsinline preload="metadata" style="width:220px;max-height:150px;"></video><button class="admin-btn-mini" data-cargar-live-video="${v.id}">Cargar video</button></td><td>${esc(v.descripcion || '—')}</td><td>${Number(v.duracion_segundos).toFixed(1)} s</td><td>${v.reportes}${v.detalle_reportes?.length ? `<details><summary>Ver reportes</summary>${v.detalle_reportes.map((r) => `<p>${esc(r.reportante || 'Usuario')} · ${esc(r.motivo)} · ${esc(r.estado)}</p>`).join('')}</details>` : ''}</td><td><button class="admin-btn-mini peligro" data-borrar-live-video="${v.id}">Eliminar</button></td></tr>`).join('')}</tbody></table>` : '<div class="admin-vacio">No hay videos publicados.</div>'}
    <p style="color:#6b6785;font-size:.85rem;">Límites, corazones por moneda, apuesta máxima, comisión de juegos, etc. se cambian en <strong>Configuración</strong>.</p>
    <h3 style="margin-top:24px;">Últimas transmisiones</h3>
    ${lives.recientes.length ? `<table class="admin-tabla"><thead><tr><th>Anfitrión</th><th>Título</th><th>Duración</th><th>Máx. 👁</th><th>❤️</th><th>🪙 corazones</th><th>🪙 regalos</th></tr></thead><tbody>
      ${lives.recientes.map((l) => `<tr><td>${esc(l.nombre || '—')}</td><td>${(l.titulo || '').replace(/</g, '&lt;')}</td><td>${dur(l.iniciado_en, l.finalizado_en)}</td><td>${l.max_espectadores}</td><td>${l.corazones}</td><td>${l.monedas_corazones}</td><td>${l.monedas_regalos}</td></tr>`).join('')}</tbody></table>`
      : '<div class="admin-vacio">Aún no hay transmisiones.</div>'}
    <h3 style="margin-top:24px;">Últimas partidas</h3>
    ${partidas.length ? `<table class="admin-tabla"><thead><tr><th>Juego</th><th>Jugadores</th><th>Apuesta</th><th>Estado</th><th>Ganó</th><th>Fin</th><th>Fecha</th></tr></thead><tbody>
      ${partidas.map((p) => `<tr><td>${esc(p.juego)}</td><td>${esc(p.jugador1 || '—')} vs ${esc(p.jugador2 || '—')}</td><td>🪙 ${p.apuesta}</td><td>${p.estado}</td><td>${p.ganador || (p.estado === 'finalizada' ? 'Empate' : '—')}</td><td>${p.motivo_fin || '—'}</td><td>${new Date(p.creado_en).toLocaleString()}</td></tr>`).join('')}</tbody></table>`
      : '<div class="admin-vacio">Aún no se han jugado partidas.</div>'}`;
  cont.querySelectorAll('[data-fin-live]').forEach((b) => b.addEventListener('click', async () => {
    const motivo = prompt('Motivo (la persona recibirá un aviso):'); if (motivo === null) return;
    await adminPost(`/admin/lives/${b.dataset.finLive}/finalizar`, { motivo });
    renderEnVivoAdmin(cont);
  }));
  cont.querySelectorAll('[data-guardar-regalo]').forEach((b) => b.addEventListener('click', async () => {
    const c = b.dataset.guardarRegalo;
    const costo = Number(cont.querySelector(`[data-costo="${c}"]`).value);
    const activo = cont.querySelector(`[data-activo="${c}"]`).checked;
    const { ok, data } = await adminPatch(`/admin/regalos/${c}`, { costo_monedas: costo, activo });
    document.getElementById('admin-msg-regalos').textContent = ok ? 'Regalo actualizado: los usuarios ya ven el nuevo precio.' : (data.error || 'Error');
  }));
  cont.querySelectorAll('[data-borrar-live-video]').forEach((b) => b.addEventListener('click', async () => {
    if (!confirm('¿Eliminar este video?')) return;
    const { ok, data } = await adminDelete(`/admin/live-videos/${b.dataset.borrarLiveVideo}`);
    if (!ok) { alert(data.error || 'No se pudo eliminar el video.'); return; }
    renderEnVivoAdmin(cont);
  }));
  cont.querySelectorAll('[data-cargar-live-video]').forEach((b) => b.addEventListener('click', async () => {
    const video = cont.querySelector(`[data-admin-live-video="${b.dataset.cargarLiveVideo}"]`); b.disabled = true;
    const resp = await fetch(`${API}/admin/live-videos/${b.dataset.cargarLiveVideo}/archivo`, { headers:adminHeaders() });
    if (!resp.ok) { b.disabled = false; alert('No se pudo cargar el video.'); return; }
    video.src = URL.createObjectURL(await resp.blob()); b.disabled = false;
  }));
}

/* ---------- Temporada (decoracion especial para toda la plataforma) ---------- */
async function renderTemporada(cont) {
  const queryAnio = cont.dataset.temporadaAnio ? `?anio=${cont.dataset.temporadaAnio}` : '';
  const d = await adminGet(`/admin/temporadas${queryAnio}`);
  if (!d.temporadas) { cont.innerHTML = '<h2>🎨 Temporada</h2><div class="admin-vacio">No se pudo cargar.</div>'; return; }
  const opciones = [
    { clave: 'ninguno', nombre: 'Sin decoración', emoji: '🚫' },
    { clave: 'automatico', nombre: 'Automático (según la fecha)', emoji: '📅' },
    ...d.temporadas,
  ];
  const efectiva = d.temporadas.find((t) => t.clave === d.efectiva);
  cont.innerHTML = `
    <h2>🎨 Temporada</h2>
    <p style="color:#6b6785;max-width:760px;">Elige una celebración o usa <strong>Automático</strong>. El calendario aplica el tema en las fechas de Colombia. Las decoraciones de cada celebración se verán alrededor del contenido del usuario, también junto al mural.</p>
    <p>Ahora mismo: <strong>${efectiva ? `${efectiva.emoji} ${esc(efectiva.nombre)}` : 'sin decoración'}</strong>${d.seleccionada === 'automatico' ? ' <em>(calendario automático)</em>' : ''}</p>
    <div class="admin-temporadas">
      ${opciones.map((o) => `<button class="admin-temporada ${o.clave === d.seleccionada ? 'activa' : ''}" data-temporada="${o.clave}"><span>${o.emoji}</span><strong>${esc(o.nombre)}</strong></button>`).join('')}
    </div>
    <p id="admin-msg-temporada" style="color:#1e7d3c;margin-top:12px;"></p>
    <h3 style="margin-top:24px">📅 Fechas del calendario</h3>
    <p style="color:#6b6785;max-width:760px;">Las fechas fijas ya tienen un calendario anual. Ajusta aquí el rango de este año para eventos cuya programación puede cambiar, como Carnaval o la Feria de las Flores. Para rangos que cruzan diciembre y enero, usa el año siguiente en la fecha final.</p>
    <label>Año del calendario <select id="temporada-anio">${[d.anio-1,d.anio,d.anio+1].map(y=>`<option value="${y}" ${y===d.anio?'selected':''}>${y}</option>`).join('')}</select></label>
    <div class="tabla-temporadas-wrap"><table class="admin-tabla">
      <thead><tr><th>Celebración</th><th>Desde</th><th>Hasta</th><th>Acción</th></tr></thead>
      <tbody>${d.temporadas.map(t=>`<tr>
        <td>${t.emoji} ${esc(t.nombre)}${t.programacion?' <small>(según programación)</small>':''}</td>
        <td><input type="date" data-fecha-inicio="${esc(t.clave)}" value="${esc(t.inicio||'')}"></td>
        <td><input type="date" data-fecha-fin="${esc(t.clave)}" value="${esc(t.fin||'')}"></td>
        <td><button class="admin-btn-mini" data-guardar-fechas="${esc(t.clave)}" data-anio="${d.anio}">Guardar fechas</button></td>
      </tr>`).join('')}</tbody>
    </table></div>
    <h3 style="margin-top:24px">Crear temática</h3>
    <form id="form-nueva-temporada" style="display:flex;flex-wrap:wrap;gap:10px;align-items:center">
      <input name="nombre" placeholder="Nombre (Día de la Madre)" required maxlength="50">
      <input name="clave" placeholder="Clave (dia_madre)" maxlength="40">
      <input name="emoji" placeholder="Emoji" value="🌷" maxlength="8" style="width:90px">
      <label>Color <input name="color" type="color" value="#be185d"></label>
      <label>Acento <input name="acento" type="color" value="#f9a8d4"></label>
      <input name="decoracion" placeholder="Decoración" value="🌷" maxlength="8" style="width:100px">
      <button class="admin-btn-primario" type="submit">Crear temática</button>
    </form>
    <p id="admin-msg-nueva-temporada" style="color:#1e7d3c"></p>`;
  cont.querySelectorAll('[data-temporada]').forEach((b) => b.addEventListener('click', async () => {
    const { ok, data } = await adminPost('/admin/temporada', { tema: b.dataset.temporada });
    if (!ok) { document.getElementById('admin-msg-temporada').textContent = data.error || 'Error'; return; }
    await renderTemporada(cont);
    document.getElementById('admin-msg-temporada').textContent = '✅ Aplicado a todos los usuarios.';
  }));
  document.getElementById('temporada-anio').addEventListener('change', (e) => {
    cont.dataset.temporadaAnio = e.target.value;
    renderTemporada(cont);
  });
  cont.querySelectorAll('[data-guardar-fechas]').forEach((btn) => btn.addEventListener('click', async () => {
    const clave = btn.dataset.guardarFechas;
    const inicio = cont.querySelector(`[data-fecha-inicio="${clave}"]`).value;
    const fin = cont.querySelector(`[data-fecha-fin="${clave}"]`).value;
    const { ok, data } = await adminPatch(`/admin/temporadas/${encodeURIComponent(clave)}/fechas`, { inicio, fin, anio: btn.dataset.anio });
    const msg = document.getElementById('admin-msg-temporada');
    msg.textContent = ok ? `✅ Fechas guardadas para ${clave}.` : (data.error || 'No se pudieron guardar las fechas.');
    if (ok && d.seleccionada === 'automatico') await renderTemporada(cont);
  }));
  document.getElementById('form-nueva-temporada').addEventListener('submit', async (e) => {
    e.preventDefault();
    const datos = Object.fromEntries(new FormData(e.currentTarget).entries());
    const { ok, data } = await adminPost('/admin/temporadas', datos);
    if (!ok) { document.getElementById('admin-msg-nueva-temporada').textContent = data.error || 'No se pudo crear.'; return; }
    await renderTemporada(cont);
    document.getElementById('admin-msg-temporada').textContent = '✅ Temática creada. Ya puedes activarla.';
  });
}
