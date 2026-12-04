/* ═══════════════════════════════════════════════════════════
   notifications.js — Campanita de notificaciones (cliente/técnico/admin)
   ═══════════════════════════════════════════════════════════
   No hay WebSockets/SSE reales (el backend corre como función serverless
   en Vercel, que no sostiene conexiones abiertas entre request y request),
   así que el "tiempo real" se simula con polling: cada POLL_INTERVAL_MS se
   pregunta al backend por notificaciones nuevas. Con 8s de intervalo, para
   un usuario viendo la app se siente prácticamente inmediato. */

const notifications = (() => {
  const POLL_INTERVAL_MS = 8000;
  let items = [];
  let timer = null;
  let initialized = false;

  function iconFor(type) {
    const icons = {
      new_request: 'fa-clipboard-list',
      request_accepted: 'fa-check-circle',
      request_in_progress: 'fa-wrench',
      request_completed: 'fa-flag-checkered',
      request_pending: 'fa-undo',
      request_cancelled: 'fa-ban',
      new_message: 'fa-comment-dots',
      payment_received: 'fa-dollar-sign',
    };
    return icons[type] || 'fa-bell';
  }

  function escapeHtml(str) {
    const div = document.createElement('div');
    div.textContent = str == null ? '' : String(str);
    return div.innerHTML;
  }

  function timeAgo(dateStr) {
    // El backend guarda fechas en UTC sin sufijo "Z" ("YYYY-MM-DD HH:MM:SS");
    // sin agregarlo, new Date() las interpreta como hora LOCAL y el cálculo
    // de "hace X" queda desfasado por el offset de huso horario del usuario.
    const date = new Date(dateStr.replace(' ', 'T') + 'Z');
    const diffMs = Date.now() - date.getTime();
    const mins = Math.floor(diffMs / 60000);
    if (mins < 1) return 'ahora';
    if (mins < 60) return `hace ${mins} min`;
    const hours = Math.floor(mins / 60);
    if (hours < 24) return `hace ${hours}h`;
    return `hace ${Math.floor(hours / 24)}d`;
  }

  function render() {
    const badge = document.getElementById('notifBadge');
    const list = document.getElementById('notifDropdownList');
    if (!badge || !list) return;

    const unread = items.filter((n) => !n.is_read).length;
    badge.textContent = unread > 9 ? '9+' : String(unread);
    badge.style.display = unread > 0 ? 'inline-flex' : 'none';

    if (!items.length) {
      list.innerHTML = '<p class="empty-state">Sin notificaciones</p>';
      return;
    }

    list.innerHTML = items.map((n) => `
      <div class="notif-item ${n.is_read ? '' : 'notif-unread'}" data-id="${n.id}" data-request-id="${n.related_request_id || ''}">
        <i class="fas ${iconFor(n.type)}"></i>
        <div class="notif-item-body">
          <strong>${escapeHtml(n.title)}</strong>
          <p>${escapeHtml(n.message)}</p>
          <span class="notif-time">${timeAgo(n.created_at)}</span>
        </div>
      </div>
    `).join('');
  }

  async function refresh() {
    const wrapper = document.getElementById('notifBellWrapper');
    if (!auth.isLoggedIn()) {
      if (wrapper) wrapper.style.display = 'none';
      stopPolling();
      return;
    }
    if (wrapper) wrapper.style.display = '';

    try {
      // api.get() desenvuelve la respuesta y solo devuelve el arreglo de
      // notificaciones (ver api.js: handleResponse siempre retorna
      // únicamente "data", descartando cualquier campo hermano como
      // "unread_count"), así que el conteo de no leídas se calcula aquí
      // mismo a partir de is_read en vez de depender de ese campo.
      items = await api.get('/notifications');
      render();
    } catch {
      // Error de red/sesión al hacer polling: se ignora silenciosamente,
      // el próximo tick lo vuelve a intentar. No vale la pena mostrar un
      // toast de error por cada fallo intermitente de polling.
    }
    startPolling();
  }

  function startPolling() {
    if (timer) return;
    timer = setInterval(() => {
      if (!auth.isLoggedIn()) return stopPolling();
      refresh();
    }, POLL_INTERVAL_MS);
  }

  function stopPolling() {
    if (timer) { clearInterval(timer); timer = null; }
  }

  async function markRead(id) {
    try {
      await api.put(`/notifications/${id}/read`);
      const item = items.find((n) => n.id === Number(id));
      if (item) item.is_read = 1;
      render();
    } catch { /* no crítico */ }
  }

  async function markAllRead() {
    try {
      await api.put('/notifications/read-all');
      items.forEach((n) => { n.is_read = 1; });
      render();
    } catch { /* no crítico */ }
  }

  function toggleDropdown(forceClose) {
    const dropdown = document.getElementById('notifDropdown');
    if (!dropdown) return;
    const show = forceClose ? false : dropdown.style.display === 'none';
    dropdown.style.display = show ? '' : 'none';
  }

  function init() {
    if (initialized) return;
    initialized = true;

    document.addEventListener('click', (e) => {
      if (e.target.closest('#notifBellBtn')) {
        toggleDropdown();
        return;
      }
      const item = e.target.closest('.notif-item');
      if (item) {
        markRead(item.dataset.id);
        // No existe una vista de "detalle de solicitud" separada: se manda
        // al usuario a su propio panel (donde ve la tarjeta de esa
        // solicitud y puede abrir el hilo de mensajes desde ahí).
        const role = auth.getUserRole();
        if (role === 'admin') location.hash = '#admin-dashboard';
        else if (role === 'technician') location.hash = '#tech-dashboard';
        else location.hash = '#client-dashboard';
        toggleDropdown(true);
        return;
      }
      if (e.target.closest('#notifMarkAllBtn')) {
        markAllRead();
        return;
      }
      if (!e.target.closest('#notifBellWrapper')) {
        toggleDropdown(true);
      }
    });

    refresh();
  }

  return { init, refresh };
})();
