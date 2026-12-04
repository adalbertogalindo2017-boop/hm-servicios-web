/* ═══════════════════════════════════════════════════════════
   messages.js — Hilo de mensajes por solicitud de servicio
   ═══════════════════════════════════════════════════════════
   Un solo hilo por solicitud, visible para el cliente, el técnico
   asignado y cualquier administrador — da trazabilidad de lo que se
   acuerda entre las partes sobre esa solicitud en particular. */

const messagesModule = (() => {
  let currentRequestId = null;

  function escapeHtml(str) {
    const div = document.createElement('div');
    div.textContent = str == null ? '' : String(str);
    return div.innerHTML;
  }

  function formatTime(dateStr) {
    const date = new Date(dateStr.replace(' ', 'T') + 'Z');
    return date.toLocaleString('es-CO', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
  }

  function roleLabel(role) {
    return { client: 'Cliente', technician: 'Técnico', admin: 'Admin' }[role] || role;
  }

  function renderMessages(list) {
    const me = auth.getUser();
    if (!list.length) {
      return '<p class="empty-state">Aún no hay mensajes. Escribe el primero para coordinar los detalles del servicio.</p>';
    }
    return list.map((m) => `
      <div class="msg-bubble ${m.sender_id === me.id ? 'msg-bubble-mine' : ''}">
        <span class="msg-bubble-role">${roleLabel(m.sender_role)} · ${escapeHtml(m.sender_name)}</span>
        ${escapeHtml(m.body)}
        <span class="msg-bubble-time">${formatTime(m.created_at)}</span>
      </div>
    `).join('');
  }

  async function openThread(requestId) {
    currentRequestId = requestId;
    window.openModal(`
      <div class="msg-thread-modal">
        <h2><i class="fas fa-comments"></i> Mensajes — Solicitud #${requestId}</h2>
        <div class="msg-thread-list" id="msgThreadList"><p class="empty-state">Cargando...</p></div>
        <form class="msg-thread-form" id="msgThreadForm">
          <textarea id="msgThreadInput" placeholder="Escribe un mensaje..." required></textarea>
          <button type="submit" class="btn btn-primary btn-sm"><i class="fas fa-paper-plane"></i></button>
        </form>
      </div>
    `);
    await loadThread();

    document.getElementById('msgThreadForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const input = document.getElementById('msgThreadInput');
      const body = input.value.trim();
      if (!body) return;
      const btn = e.target.querySelector('button[type="submit"]');
      btn.disabled = true;
      try {
        await api.post(`/requests/${requestId}/messages`, { body });
        input.value = '';
        await loadThread();
      } catch (err) {
        window.toast(auth.describeApiError(err, 'No se pudo enviar el mensaje'), 'error');
      } finally {
        btn.disabled = false;
      }
    });
  }

  async function loadThread() {
    const list = document.getElementById('msgThreadList');
    if (!list || currentRequestId == null) return;
    try {
      const data = await api.get(`/requests/${currentRequestId}/messages`);
      list.innerHTML = renderMessages(data);
      list.scrollTop = list.scrollHeight;
    } catch (err) {
      list.innerHTML = `<p class="empty-state">${auth.describeApiError(err, 'No se pudieron cargar los mensajes')}</p>`;
    }
  }

  return { openThread };
})();
