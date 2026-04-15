// ============================================================
// 2YOU Chat — Frontend App
// ============================================================

const API = '';
let socket = null;
let currentUser = null;
let currentChannel = null;
let currentDMUser = null;
let channels = [];
let users = [];
let dmConversations = new Map(); // userId -> last message
let unreadCounts = {};
let typingTimers = {};
let lastMessageSender = null;
let reactionTargetMessageId = null;
let aiChatHistory = [];

// ============================================================
// INIT
// ============================================================
document.addEventListener('DOMContentLoaded', () => {
  const token = localStorage.getItem('token');
  const user = localStorage.getItem('user');
  if (token && user) {
    currentUser = JSON.parse(user);
    initApp(token);
  }

  // Enter key for auth forms
  document.getElementById('login-password').addEventListener('keydown', e => { if (e.key === 'Enter') login(); });
  document.getElementById('login-email').addEventListener('keydown', e => { if (e.key === 'Enter') login(); });

  document.addEventListener('click', hidePickersOnOutsideClick);
});

// ============================================================
// AUTH
// ============================================================
function switchAuthTab(tab) {
  document.querySelectorAll('.auth-tab').forEach(t => t.classList.remove('active'));
  document.querySelectorAll('.auth-tab')[tab === 'login' ? 0 : 1].classList.add('active');
  document.getElementById('tab-login').classList.toggle('hidden', tab !== 'login');
  document.getElementById('tab-register').classList.toggle('hidden', tab !== 'register');
  document.getElementById('auth-error').style.display = 'none';
}

async function login() {
  const email = document.getElementById('login-email').value.trim();
  const password = document.getElementById('login-password').value;
  if (!email || !password) return showAuthError('Preencha todos os campos');

  const btn = document.getElementById('login-btn');
  btn.textContent = 'Entrando...';
  btn.disabled = true;

  try {
    const res = await fetch(`${API}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password })
    });
    const data = await res.json();
    if (!res.ok) return showAuthError(data.error);
    localStorage.setItem('token', data.token);
    localStorage.setItem('user', JSON.stringify(data.user));
    currentUser = data.user;
    initApp(data.token);
  } catch (e) {
    showAuthError('Erro de conexão. Verifique se o servidor está rodando.');
  } finally {
    btn.textContent = 'Entrar no workspace';
    btn.disabled = false;
  }
}

async function register() {
  const username = document.getElementById('reg-username').value.trim();
  const email = document.getElementById('reg-email').value.trim();
  const password = document.getElementById('reg-password').value;
  if (!username || !email || !password) return showAuthError('Preencha todos os campos');
  if (password.length < 6) return showAuthError('Senha deve ter pelo menos 6 caracteres');

  const btn = document.getElementById('register-btn');
  btn.textContent = 'Criando conta...';
  btn.disabled = true;

  try {
    const res = await fetch(`${API}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, email, password })
    });
    const data = await res.json();
    if (!res.ok) return showAuthError(data.error);
    localStorage.setItem('token', data.token);
    localStorage.setItem('user', JSON.stringify(data.user));
    currentUser = data.user;
    initApp(data.token);
  } catch (e) {
    showAuthError('Erro de conexão.');
  } finally {
    btn.textContent = 'Criar minha conta';
    btn.disabled = false;
  }
}

function showAuthError(msg) {
  const el = document.getElementById('auth-error');
  el.textContent = msg;
  el.style.display = 'block';
}

function logout() {
  if (socket) socket.disconnect();
  localStorage.removeItem('token');
  localStorage.removeItem('user');
  currentUser = null;
  document.getElementById('app').classList.add('hidden');
  document.getElementById('auth-screen').classList.remove('hidden');
  showToast('Até logo! 👋', 'info');
}

// ============================================================
// APP INIT
// ============================================================
async function initApp(token) {
  document.getElementById('auth-screen').classList.add('hidden');
  document.getElementById('app').classList.remove('hidden');

  // Update profile
  document.getElementById('profile-name').textContent = currentUser.username;
  const avatar = document.getElementById('profile-avatar');
  avatar.textContent = currentUser.username[0].toUpperCase();
  avatar.style.background = currentUser.avatar_color || '#7c3aed';

  // Connect socket
  connectSocket(token);

  // Load data
  await Promise.all([loadChannels(token), loadUsers(token)]);

  // Auto-join first channel
  if (channels.length > 0) openChannel(channels[0]);
}

function connectSocket(token) {
  socket = io({ auth: { token } });

  socket.on('connect', () => {
    console.log('✅ Socket conectado');
  });

  socket.on('connect_error', (err) => {
    console.error('Socket error:', err.message);
  });

  socket.on('new_message', (msg) => {
    if (currentChannel && msg.channel_id === currentChannel.id) {
      appendMessage(msg);
      scrollToBottom();
    } else {
      // Unread count
      unreadCounts[msg.channel_id] = (unreadCounts[msg.channel_id] || 0) + 1;
      updateChannelUnread(msg.channel_id);
    }
  });

  socket.on('new_dm', (dm) => {
    const partnerId = dm.from_user === currentUser.id ? dm.dm_partner : dm.from_user;
    dmConversations.set(partnerId, dm);
    renderDMs();

    if (currentDMUser && partnerId === currentDMUser.id) {
      appendDMMessage(dm);
      scrollToBottom();
    } else {
      showToast(`💬 DM de ${dm.username}: ${dm.content.substring(0, 40)}`, 'info');
    }
  });

  socket.on('user_status', ({ userId, status }) => {
    users = users.map(u => u.id === userId ? { ...u, status } : u);
    renderDMs();
    renderUsers();
  });

  socket.on('user_typing', ({ username, channelId, isDM, fromUserId }) => {
    if (isDM && currentDMUser?.id === fromUserId) {
      showTyping(`${username} está digitando...`);
    } else if (channelId && currentChannel?.id === channelId) {
      showTyping(`${username} está digitando...`);
    }
    if (typingTimers[username]) clearTimeout(typingTimers[username]);
    typingTimers[username] = setTimeout(() => hideTyping(), 2000);
  });

  socket.on('reaction_update', ({ messageId, emoji, userId, username, action }) => {
    updateReactionInDOM(messageId, emoji, userId, username, action);
  });

  socket.on('user_joined_channel', ({ channelId, username }) => {
    if (currentChannel?.id === channelId) {
      appendSystemMessage(`${username} entrou no canal`);
    }
  });
}

// ============================================================
// CHANNELS
// ============================================================
async function loadChannels(token) {
  const t = token || localStorage.getItem('token');
  const res = await fetch(`${API}/api/channels`, {
    headers: { 'Authorization': `Bearer ${t}` }
  });
  channels = await res.json();
  renderChannels();
}

function renderChannels() {
  const list = document.getElementById('channels-list');
  if (!channels.length) {
    list.innerHTML = '<div style="padding: 4px 24px; font-size:13px; color:var(--text-muted)">Nenhum canal</div>';
    return;
  }

  list.innerHTML = channels.map(ch => `
    <div class="channel-item ${currentChannel?.id === ch.id ? 'active' : ''}"
         id="ch-item-${ch.id}"
         onclick="openChannel(${JSON.stringify(ch).replace(/"/g, '&quot;')})">
      <span class="ch-icon">${ch.is_private ? '🔒' : '#'}</span>
      <span class="ch-name">${ch.name}</span>
      ${unreadCounts[ch.id] ? `<span class="unread-badge">${unreadCounts[ch.id]}</span>` : ''}
    </div>
  `).join('');
}

async function openChannel(ch) {
  currentChannel = ch;
  currentDMUser = null;
  lastMessageSender = null;

  // Update UI
  document.querySelectorAll('.channel-item').forEach(el => el.classList.remove('active'));
  const item = document.getElementById(`ch-item-${ch.id}`);
  if (item) item.classList.add('active');

  document.getElementById('ch-icon').textContent = ch.is_private ? '🔒' : '#';
  document.getElementById('ch-name').textContent = ch.name;
  document.getElementById('ch-desc').textContent = ch.description || '';
  document.getElementById('message-input').placeholder = `Mensagem em #${ch.name}`;

  // Clear unread
  delete unreadCounts[ch.id];
  renderChannels();

  // Join socket room
  socket.emit('join_channel', ch.id);

  // Load messages
  const msgs = await fetchMessages(ch.id);
  renderMessages(msgs, 'channel');

  // Member count
  document.getElementById('member-count').textContent = ch.member_count || '—';

  // Make sure chat view is active
  setView('chat');
}

async function fetchMessages(channelId) {
  const token = localStorage.getItem('token');
  const res = await fetch(`${API}/api/channels/${channelId}/messages`, {
    headers: { 'Authorization': `Bearer ${token}` }
  });
  return res.json();
}

function updateChannelUnread(channelId) {
  const item = document.getElementById(`ch-item-${channelId}`);
  if (item) {
    const badge = item.querySelector('.unread-badge');
    const count = unreadCounts[channelId];
    if (badge) badge.textContent = count;
    else item.innerHTML += `<span class="unread-badge">${count}</span>`;
  }
}

async function createChannel() {
  const name = document.getElementById('new-channel-name').value.trim();
  const desc = document.getElementById('new-channel-desc').value.trim();
  const isPrivate = document.getElementById('new-channel-private').checked;
  if (!name) return showToast('Nome do canal é obrigatório', 'error');

  const token = localStorage.getItem('token');
  const res = await fetch(`${API}/api/channels`, {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, description: desc, is_private: isPrivate })
  });
  const data = await res.json();
  if (!res.ok) return showToast(data.error, 'error');

  channels.push(data);
  renderChannels();
  closeModal();
  openChannel(data);
  showToast(`Canal #${data.name} criado!`, 'success');
}

// ============================================================
// USERS & DMS
// ============================================================
async function loadUsers(token) {
  const t = token || localStorage.getItem('token');
  const res = await fetch(`${API}/api/users`, {
    headers: { 'Authorization': `Bearer ${t}` }
  });
  users = await res.json();
  renderDMs();
}

function renderDMs() {
  const list = document.getElementById('dms-list');
  if (!users.length) {
    list.innerHTML = '<div style="padding: 4px 24px; font-size:13px; color:var(--text-muted)">Convide colegas</div>';
    return;
  }
  list.innerHTML = users.map(u => `
    <div class="user-item ${currentDMUser?.id === u.id ? 'active' : ''}"
         id="dm-item-${u.id}"
         onclick="openDM(${JSON.stringify(u).replace(/"/g, '&quot;')})">
      <div class="avatar" style="background:${u.avatar_color || '#7c3aed'}">${u.username[0].toUpperCase()}</div>
      <span style="flex:1; overflow:hidden; text-overflow:ellipsis; white-space:nowrap">${u.username}</span>
      <div class="status-dot ${u.status === 'online' ? 'online' : 'offline'}"></div>
    </div>
  `).join('');
}

function renderUsers() {
  renderDMs(); // same list
}

async function openDM(user) {
  currentDMUser = user;
  currentChannel = null;
  lastMessageSender = null;

  document.querySelectorAll('.user-item').forEach(el => el.classList.remove('active'));
  const item = document.getElementById(`dm-item-${user.id}`);
  if (item) item.classList.add('active');

  document.getElementById('ch-icon').textContent = '👤';
  document.getElementById('ch-name').textContent = user.username;
  document.getElementById('ch-desc').textContent = user.status === 'online' ? '● Online' : '○ Offline';
  document.getElementById('message-input').placeholder = `Mensagem para ${user.username}`;
  document.getElementById('member-count').textContent = '';

  const token = localStorage.getItem('token');
  const res = await fetch(`${API}/api/dm/${user.id}`, {
    headers: { 'Authorization': `Bearer ${token}` }
  });
  const msgs = await res.json();
  renderMessages(msgs, 'dm');

  setView('chat');
  closeModal();
}

// ============================================================
// MESSAGES
// ============================================================
function renderMessages(msgs, type) {
  const area = document.getElementById('messages-area');
  lastMessageSender = null;

  if (msgs.length === 0) {
    const name = type === 'dm' ? currentDMUser?.username : currentChannel?.name;
    area.innerHTML = `
      <div class="messages-start">
        <h2>${type === 'dm' ? '👤 ' + name : '# ' + name}</h2>
        <p>${type === 'dm' ? `Início da conversa com ${name}` : `Início do canal #${name}`}</p>
      </div>
    `;
    return;
  }

  const name = type === 'dm' ? currentDMUser?.username : currentChannel?.name;
  area.innerHTML = `
    <div class="messages-start">
      <h2>${type === 'dm' ? '👤 ' + name : '# ' + name}</h2>
      <p>${type === 'dm' ? `Início da conversa com ${name}` : `Início do canal #${name}`}</p>
    </div>
  `;

  let lastDate = null;
  for (const msg of msgs) {
    const msgDate = new Date(msg.created_at).toLocaleDateString('pt-BR');
    if (msgDate !== lastDate) {
      area.innerHTML += `<div class="date-divider">${msgDate}</div>`;
      lastDate = msgDate;
      lastMessageSender = null;
    }
    area.innerHTML += buildMessageHTML(msg);
    lastMessageSender = msg.sender_id;
  }

  scrollToBottom();
}

function appendMessage(msg) {
  const area = document.getElementById('messages-area');
  const isConsecutive = lastMessageSender === msg.sender_id;
  area.innerHTML += buildMessageHTML(msg, isConsecutive);
  lastMessageSender = msg.sender_id;
}

function appendDMMessage(msg) {
  appendMessage(msg);
}

function appendSystemMessage(text) {
  const area = document.getElementById('messages-area');
  area.innerHTML += `<div style="text-align:center; font-size:12px; color:var(--text-muted); padding:8px; font-style:italic">${text}</div>`;
  scrollToBottom();
}

function buildMessageHTML(msg, isConsecutive = false) {
  const time = new Date(msg.created_at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  const isAI = msg.type === 'ai';
  const isBot = msg.type === 'bot';
  const isMine = msg.sender_id === currentUser?.id;

  const avatarColor = msg.avatar_color || '#7c3aed';
  const initial = msg.username ? msg.username[0].toUpperCase() : '?';

  const nameClass = isAI ? 'ai' : isBot ? 'bot' : '';
  const badge = isAI ? '<span class="ai-badge">🤖 IA</span>' : isBot ? '<span class="bot-badge">🤖 BOT</span>' : '';

  const reactionsHTML = buildReactionsHTML(msg.reactions || [], msg.id);

  const formattedContent = formatMessageContent(msg.content);

  return `
    <div class="message ${isConsecutive ? 'consecutive' : ''}" id="msg-${msg.id}" data-id="${msg.id}">
      <div class="msg-avatar">
        <div class="avatar" style="background:${avatarColor}">${initial}</div>
      </div>
      <div class="msg-content">
        ${!isConsecutive ? `
          <div class="msg-header">
            <span class="msg-username ${nameClass}">${msg.username}${badge}</span>
            <span class="msg-time">${time}</span>
          </div>
        ` : ''}
        <div class="msg-text">${formattedContent}</div>
        ${reactionsHTML}
      </div>
      <div class="msg-actions">
        <button class="msg-action-btn" onclick="showReactionPicker(event, '${msg.id}')" data-tooltip="Reagir">😊</button>
        ${isMine ? `<button class="msg-action-btn" onclick="copyMessage('${msg.id}')" data-tooltip="Copiar">📋</button>` : ''}
      </div>
    </div>
  `;
}

function buildReactionsHTML(reactions, msgId) {
  if (!reactions || reactions.length === 0) return '<div class="msg-reactions" id="reactions-' + msgId + '"></div>';
  return `
    <div class="msg-reactions" id="reactions-${msgId}">
      ${reactions.map(r => `
        <button class="reaction-chip" onclick="addReaction('${msgId}', '${r.emoji}')">
          ${r.emoji} <span>${r.count}</span>
        </button>
      `).join('')}
    </div>
  `;
}

function formatMessageContent(content) {
  if (!content) return '';
  // Escape HTML
  let text = content
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

  // Markdown-like formatting
  // Code blocks
  text = text.replace(/```([\s\S]*?)```/g, '<pre><code>$1</code></pre>');
  // Inline code
  text = text.replace(/`([^`]+)`/g, '<code>$1</code>');
  // Bold
  text = text.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  // Italic
  text = text.replace(/\*([^*]+)\*/g, '<em>$1</em>');
  // Links
  text = text.replace(/(https?:\/\/[^\s]+)/g, '<a href="$1" target="_blank">$1</a>');
  // Line breaks
  text = text.replace(/\n/g, '<br>');

  return text;
}

// ============================================================
// SEND MESSAGE
// ============================================================
function sendMessage() {
  const input = document.getElementById('message-input');
  const content = input.value.trim();
  if (!content) return;

  if (currentChannel) {
    socket.emit('send_message', { channelId: currentChannel.id, content });
  } else if (currentDMUser) {
    socket.emit('send_dm', { toUserId: currentDMUser.id, content });
  }

  input.value = '';
  input.style.height = 'auto';
}

function handleInputKeydown(e) {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    sendMessage();
  }
}

function handleInputChange() {
  const input = document.getElementById('message-input');
  input.style.height = 'auto';
  input.style.height = Math.min(input.scrollHeight, 200) + 'px';

  // Typing indicator
  if (currentChannel) {
    socket.emit('typing_start', { channelId: currentChannel.id });
  } else if (currentDMUser) {
    socket.emit('typing_start', { isDM: true, dmUserId: currentDMUser.id });
  }
}

function showTyping(text) {
  const el = document.getElementById('typing-indicator');
  el.innerHTML = `
    <div class="typing-dots">
      <div class="typing-dot"></div>
      <div class="typing-dot"></div>
      <div class="typing-dot"></div>
    </div>
    ${text}
  `;
}

function hideTyping() {
  document.getElementById('typing-indicator').innerHTML = '';
}

// ============================================================
// REACTIONS
// ============================================================
let reactionPickerTarget = null;

function showReactionPicker(event, msgId) {
  event.stopPropagation();
  reactionPickerTarget = msgId;
  const picker = document.getElementById('reaction-picker');
  picker.classList.remove('hidden');
  const rect = event.target.getBoundingClientRect();
  picker.style.position = 'fixed';
  picker.style.top = (rect.top - picker.offsetHeight - 8) + 'px';
  picker.style.left = rect.left + 'px';
}

function addReactionFromPicker(emoji) {
  if (reactionPickerTarget) {
    addReaction(reactionPickerTarget, emoji);
    document.getElementById('reaction-picker').classList.add('hidden');
    reactionPickerTarget = null;
  }
}

function addReaction(msgId, emoji) {
  socket.emit('add_reaction', { messageId: msgId, emoji });
}

function updateReactionInDOM(messageId, emoji, userId, username, action) {
  const container = document.getElementById(`reactions-${messageId}`);
  if (!container) return;

  const existing = container.querySelector(`[data-emoji="${emoji}"]`);
  if (action === 'add') {
    if (existing) {
      const count = parseInt(existing.querySelector('span').textContent) + 1;
      existing.querySelector('span').textContent = count;
    } else {
      const chip = document.createElement('button');
      chip.className = 'reaction-chip' + (userId === currentUser.id ? ' mine' : '');
      chip.dataset.emoji = emoji;
      chip.onclick = () => addReaction(messageId, emoji);
      chip.innerHTML = `${emoji} <span>1</span>`;
      container.appendChild(chip);
    }
  } else if (action === 'remove') {
    if (existing) {
      const count = parseInt(existing.querySelector('span').textContent) - 1;
      if (count <= 0) existing.remove();
      else existing.querySelector('span').textContent = count;
    }
  }
}

function copyMessage(msgId) {
  const el = document.getElementById(`msg-${msgId}`);
  if (el) {
    const text = el.querySelector('.msg-text').textContent;
    navigator.clipboard.writeText(text).then(() => showToast('Copiado!', 'success'));
  }
}

// ============================================================
// AI CHAT (standalone view)
// ============================================================
async function sendAIMessage() {
  const input = document.getElementById('ai-input');
  const content = input.value.trim();
  if (!content) return;

  input.value = '';

  // Add user message
  appendAIMessage({ role: 'user', content, username: currentUser.username });
  aiChatHistory.push({ role: 'user', content });

  // Loading
  const loadingId = 'ai-loading-' + Date.now();
  const aiArea = document.getElementById('ai-messages');
  aiArea.innerHTML += `
    <div id="${loadingId}" style="display:flex; align-items:center; gap:8px; color:var(--ai-color); font-size:14px; padding:8px">
      <div class="typing-dots">
        <div class="typing-dot"></div>
        <div class="typing-dot"></div>
        <div class="typing-dot"></div>
      </div>
      2YOU IA está pensando...
    </div>
  `;
  aiArea.scrollTop = aiArea.scrollHeight;

  try {
    const token = localStorage.getItem('token');
    const res = await fetch(`${API}/api/ai/chat`, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: content, context: aiChatHistory.slice(-10) })
    });
    const data = await res.json();

    document.getElementById(loadingId)?.remove();

    if (res.ok) {
      appendAIMessage({ role: 'assistant', content: data.reply, username: '2you-ia' });
      aiChatHistory.push({ role: 'assistant', content: data.reply });
    } else {
      appendAIMessage({ role: 'assistant', content: `❌ ${data.error}`, username: '2you-ia', isError: true });
    }
  } catch (e) {
    document.getElementById(loadingId)?.remove();
    appendAIMessage({ role: 'assistant', content: '❌ Erro de conexão com a IA.', username: '2you-ia', isError: true });
  }
  aiArea.scrollTop = aiArea.scrollHeight;
}

function appendAIMessage({ role, content, username, isError }) {
  const area = document.getElementById('ai-messages');
  const isUser = role === 'user';
  const time = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

  area.innerHTML += `
    <div style="display:flex; gap:12px; ${isUser ? 'flex-direction:row-reverse' : ''}">
      <div class="avatar" style="background:${isUser ? (currentUser.avatar_color || '#7c3aed') : '#a855f7'}; flex-shrink:0; align-self:flex-start; margin-top:2px">
        ${isUser ? currentUser.username[0].toUpperCase() : '🤖'}
      </div>
      <div style="max-width:75%; ${isUser ? 'align-items:flex-end' : 'align-items:flex-start'}; display:flex; flex-direction:column; gap:4px;">
        <div style="font-size:12px; color:var(--text-muted); ${isUser ? 'text-align:right' : ''}">
          ${username} · ${time}
        </div>
        <div style="
          background:${isUser ? 'var(--accent)' : 'var(--bg-card)'};
          border:1px solid ${isUser ? 'transparent' : 'var(--border)'};
          border-radius:${isUser ? '12px 12px 4px 12px' : '4px 12px 12px 12px'};
          padding:10px 14px;
          font-size:14px;
          line-height:1.6;
          color:${isError ? 'var(--red)' : 'var(--text-primary)'};
          white-space:pre-wrap;
          word-break:break-word;
        ">${formatMessageContent(content)}</div>
      </div>
    </div>
  `;
}

function handleAIKeydown(e) {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    sendAIMessage();
  }
}

function clearAIChat() {
  document.getElementById('ai-messages').innerHTML = '';
  aiChatHistory = [];
  showToast('Chat de IA limpo', 'info');
}

// ============================================================
// CRM VIEW
// ============================================================
let allContacts = [];
let filteredContacts = [];

async function loadCRM() {
  const token = localStorage.getItem('token');
  const res = await fetch(`${API}/api/crm/contacts`, {
    headers: { 'Authorization': `Bearer ${token}` }
  });
  allContacts = await res.json();
  filteredContacts = allContacts;
  renderCRMStats();
  renderContacts();
}

function renderCRMStats() {
  document.getElementById('crm-total').textContent = allContacts.length;
  document.getElementById('crm-leads').textContent = allContacts.filter(c => c.status === 'lead').length;
  document.getElementById('crm-clientes').textContent = allContacts.filter(c => c.status === 'cliente').length;
}

function renderContacts(list = filteredContacts) {
  const container = document.getElementById('crm-contacts-list');
  if (!list.length) {
    container.innerHTML = `
      <div class="empty-state">
        <div class="es-icon">📋</div>
        <h3>Nenhum contato</h3>
        <p>Adicione seu primeiro contato ou use <strong>!crm add [nome]</strong> em qualquer canal</p>
        <button class="btn btn-primary btn-sm" style="margin-top:16px" onclick="showAddContact()">+ Adicionar contato</button>
      </div>
    `;
    return;
  }

  const statusLabel = { lead: '🔵 Lead', prospect: '🟡 Prospect', cliente: '🟢 Cliente', inativo: '⚫ Inativo' };
  const statusClass = { lead: 'status-lead', prospect: 'status-prospect', cliente: 'status-cliente', inativo: 'status-inativo' };

  container.innerHTML = list.map(c => `
    <div class="contact-card" onclick="openContactDetail('${c.id}')">
      <div style="display:flex; align-items:center; justify-content:space-between; margin-bottom:6px">
        <div class="contact-name">${c.name}</div>
        <span class="status-badge ${statusClass[c.status] || ''}">${statusLabel[c.status] || c.status}</span>
      </div>
      ${c.company ? `<div class="contact-meta">🏢 ${c.company}</div>` : ''}
      ${c.email ? `<div class="contact-meta">✉️ ${c.email}</div>` : ''}
      ${c.phone ? `<div class="contact-meta">📞 ${c.phone}</div>` : ''}
      ${c.notes ? `<div class="contact-meta" style="margin-top:6px; color:var(--text-muted); font-size:12px; border-top:1px solid var(--border); padding-top:6px">${c.notes.substring(0, 80)}${c.notes.length > 80 ? '...' : ''}</div>` : ''}
    </div>
  `).join('');
}

function filterContacts(query) {
  if (!query) {
    filteredContacts = allContacts;
  } else {
    const q = query.toLowerCase();
    filteredContacts = allContacts.filter(c =>
      c.name.toLowerCase().includes(q) ||
      c.company?.toLowerCase().includes(q) ||
      c.email?.toLowerCase().includes(q)
    );
  }
  renderContacts();
}

function openContactDetail(contactId) {
  const c = allContacts.find(c => c.id === contactId);
  if (!c) return;

  const statusLabel = { lead: '🔵 Lead', prospect: '🟡 Prospect', cliente: '🟢 Cliente', inativo: '⚫ Inativo' };

  const panel = document.getElementById('right-panel');
  document.getElementById('panel-title').textContent = c.name;
  document.getElementById('panel-content').innerHTML = `
    <div style="display:flex; flex-direction:column; gap:12px">
      <div style="text-align:center; padding:16px">
        <div class="avatar avatar-lg" style="background:var(--accent); margin:0 auto 12px; width:52px; height:52px; font-size:22px">
          ${c.name[0].toUpperCase()}
        </div>
        <h3 style="font-size:18px; font-weight:700">${c.name}</h3>
        ${c.company ? `<p style="color:var(--text-secondary); margin-top:4px">${c.company}</p>` : ''}
        <span class="status-badge ${c.status === 'cliente' ? 'status-cliente' : 'status-lead'}" style="margin-top:8px; display:inline-block">
          ${statusLabel[c.status] || c.status}
        </span>
      </div>

      ${c.email ? `<div class="contact-card" style="cursor:default"><div class="contact-meta" style="font-size:11px; color:var(--text-muted); margin-bottom:2px">EMAIL</div><div>${c.email}</div></div>` : ''}
      ${c.phone ? `<div class="contact-card" style="cursor:default"><div class="contact-meta" style="font-size:11px; color:var(--text-muted); margin-bottom:2px">TELEFONE</div><div>${c.phone}</div></div>` : ''}
      ${c.notes ? `<div class="contact-card" style="cursor:default"><div class="contact-meta" style="font-size:11px; color:var(--text-muted); margin-bottom:2px">NOTAS</div><div style="font-size:13px; line-height:1.6">${c.notes}</div></div>` : ''}

      <div style="display:flex; gap:8px; margin-top:8px">
        <button class="btn btn-ghost btn-sm" style="flex:1" onclick="editContact('${c.id}')">✏️ Editar</button>
        <button class="btn btn-danger btn-sm" onclick="deleteContact('${c.id}')">🗑</button>
      </div>
    </div>
  `;
  panel.classList.remove('hidden');
}

async function saveContact() {
  const token = localStorage.getItem('token');
  const contact = {
    name: document.getElementById('contact-name').value.trim(),
    email: document.getElementById('contact-email').value.trim(),
    phone: document.getElementById('contact-phone').value.trim(),
    company: document.getElementById('contact-company').value.trim(),
    status: document.getElementById('contact-status').value,
    notes: document.getElementById('contact-notes').value.trim(),
  };
  if (!contact.name) return showToast('Nome é obrigatório', 'error');

  const res = await fetch(`${API}/api/crm/contacts`, {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(contact)
  });
  const data = await res.json();
  if (!res.ok) return showToast(data.error, 'error');

  allContacts.unshift(data);
  filteredContacts = allContacts;
  renderCRMStats();
  renderContacts();
  closeModal();
  showToast(`Contato ${data.name} salvo!`, 'success');
}

async function deleteContact(contactId) {
  if (!confirm('Tem certeza que deseja excluir este contato?')) return;
  const token = localStorage.getItem('token');
  await fetch(`${API}/api/crm/contacts/${contactId}`, {
    method: 'DELETE',
    headers: { 'Authorization': `Bearer ${token}` }
  });
  allContacts = allContacts.filter(c => c.id !== contactId);
  filteredContacts = allContacts;
  renderCRMStats();
  renderContacts();
  closeRightPanel();
  showToast('Contato removido', 'info');
}

// ============================================================
// VIEWS
// ============================================================
function setView(viewName) {
  // Hide all views
  document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));

  // Show requested view
  const view = document.getElementById(`view-${viewName}`);
  if (view) view.classList.add('active');

  // Update workspace strip
  document.querySelectorAll('.ws-icon').forEach(btn => btn.classList.remove('active'));
  const btn = document.getElementById(`ws-${viewName}`);
  if (btn) btn.classList.add('active');

  // Load data for view
  if (viewName === 'crm') loadCRM();
}

// ============================================================
// MODALS
// ============================================================
function showCreateChannel() {
  document.getElementById('new-channel-name').value = '';
  document.getElementById('new-channel-desc').value = '';
  document.getElementById('new-channel-private').checked = false;
  showModal('modal-create-channel');
}

function showAddContact() {
  ['contact-name', 'contact-email', 'contact-phone', 'contact-company', 'contact-notes'].forEach(id => {
    document.getElementById(id).value = '';
  });
  document.getElementById('contact-status').value = 'lead';
  showModal('modal-add-contact');
}

function showDMPicker() {
  const list = document.getElementById('dm-users-list');
  list.innerHTML = users.map(u => `
    <div class="user-item" style="border-radius:8px; margin:0" onclick="openDM(${JSON.stringify(u).replace(/"/g, '&quot;')})">
      <div class="avatar" style="background:${u.avatar_color || '#7c3aed'}">${u.username[0].toUpperCase()}</div>
      <span>${u.username}</span>
      <div class="status-dot ${u.status === 'online' ? 'online' : 'offline'}"></div>
    </div>
  `).join('');
  showModal('modal-dm-picker');
}

function filterDMSearch(query) {
  const list = document.getElementById('dm-users-list');
  const filtered = query ? users.filter(u => u.username.toLowerCase().includes(query.toLowerCase())) : users;
  list.innerHTML = filtered.map(u => `
    <div class="user-item" style="border-radius:8px; margin:0" onclick="openDM(${JSON.stringify(u).replace(/"/g, '&quot;')})">
      <div class="avatar" style="background:${u.avatar_color || '#7c3aed'}">${u.username[0].toUpperCase()}</div>
      <span>${u.username}</span>
      <div class="status-dot ${u.status === 'online' ? 'online' : 'offline'}"></div>
    </div>
  `).join('');
}

function showVideoCall() {
  showModal('modal-video');
}

function showModal(id) {
  document.getElementById('modal-overlay').classList.remove('hidden');
  document.querySelectorAll('.modal').forEach(m => m.classList.add('hidden'));
  document.getElementById(id).classList.remove('hidden');
}

function closeModal() {
  document.getElementById('modal-overlay').classList.add('hidden');
  document.querySelectorAll('.modal').forEach(m => m.classList.add('hidden'));
}

function closeModalOnOverlay(e) {
  if (e.target === document.getElementById('modal-overlay')) closeModal();
}

// ============================================================
// RIGHT PANEL
// ============================================================
function toggleRightPanel(type) {
  const panel = document.getElementById('right-panel');
  if (!panel.classList.contains('hidden')) {
    closeRightPanel();
    return;
  }

  if (type === 'crm-mini') {
    document.getElementById('panel-title').textContent = 'CRM Rápido';
    loadCRMMini();
    panel.classList.remove('hidden');
  }
}

async function loadCRMMini() {
  const token = localStorage.getItem('token');
  const res = await fetch(`${API}/api/crm/contacts`, {
    headers: { 'Authorization': `Bearer ${token}` }
  });
  const contacts = await res.json();
  const content = document.getElementById('panel-content');

  const statusEmoji = { lead: '🔵', prospect: '🟡', cliente: '🟢', inativo: '⚫' };

  content.innerHTML = `
    <div class="crm-stats" style="margin-bottom:16px">
      <div class="crm-stat"><div class="crm-stat-number">${contacts.length}</div><div class="crm-stat-label">Total</div></div>
      <div class="crm-stat"><div class="crm-stat-number">${contacts.filter(c=>c.status==='lead').length}</div><div class="crm-stat-label">Leads</div></div>
      <div class="crm-stat"><div class="crm-stat-number">${contacts.filter(c=>c.status==='cliente').length}</div><div class="crm-stat-label">Clientes</div></div>
    </div>
    <button class="btn btn-primary btn-full btn-sm" onclick="setView('crm')" style="margin-bottom:12px">Abrir CRM completo →</button>
    <div style="font-size:12px; font-weight:600; color:var(--text-secondary); text-transform:uppercase; margin-bottom:8px">Recentes</div>
    ${contacts.slice(0, 8).map(c => `
      <div class="contact-card" onclick="setView('crm')">
        <div style="display:flex; align-items:center; gap:8px">
          <div class="avatar" style="background:var(--accent)">${c.name[0].toUpperCase()}</div>
          <div>
            <div class="contact-name">${c.name}</div>
            ${c.company ? `<div class="contact-meta">${c.company}</div>` : ''}
          </div>
          <span style="margin-left:auto">${statusEmoji[c.status] || '⚪'}</span>
        </div>
      </div>
    `).join('')}
    ${contacts.length === 0 ? '<div class="empty-state" style="padding:20px"><div class="es-icon" style="font-size:32px">📋</div><p>Sem contatos ainda</p></div>' : ''}
  `;
}

function closeRightPanel() {
  document.getElementById('right-panel').classList.add('hidden');
}

// ============================================================
// EMOJI
// ============================================================
function showEmojiPicker(event) {
  event.stopPropagation();
  const picker = document.getElementById('emoji-picker');
  picker.classList.toggle('hidden');
  if (!picker.classList.contains('hidden')) {
    const rect = event.target.getBoundingClientRect();
    picker.style.position = 'fixed';
    picker.style.bottom = (window.innerHeight - rect.top + 8) + 'px';
    picker.style.left = rect.left + 'px';
  }
}

function insertEmoji(emoji) {
  const input = document.getElementById('message-input');
  const pos = input.selectionStart;
  input.value = input.value.slice(0, pos) + emoji + input.value.slice(pos);
  input.focus();
  document.getElementById('emoji-picker').classList.add('hidden');
}

function hidePickersOnOutsideClick(e) {
  if (!e.target.closest('#emoji-picker') && !e.target.closest('.toolbar-btn')) {
    document.getElementById('emoji-picker').classList.add('hidden');
  }
  if (!e.target.closest('#reaction-picker') && !e.target.closest('.msg-action-btn')) {
    document.getElementById('reaction-picker').classList.add('hidden');
  }
}

function insertAtMention() {
  const input = document.getElementById('message-input');
  input.value += '@';
  input.focus();
}

function insertAIMention() {
  const input = document.getElementById('message-input');
  input.value += '@ai ';
  input.focus();
}

function showCRMCommands() {
  const input = document.getElementById('message-input');
  input.value = '!crm ';
  input.focus();
}

// ============================================================
// MISC UI
// ============================================================
function toggleSection(section) {
  const el = document.getElementById(`section-${section}`);
  const content = el.querySelector('.channel-item, .user-item');
  // Simple toggle visibility
}

function filterSidebar(query) {
  if (!query) {
    renderChannels();
    renderDMs();
    return;
  }
  const q = query.toLowerCase();
  // Filter channels
  const list = document.getElementById('channels-list');
  const filtered = channels.filter(ch => ch.name.includes(q));
  list.innerHTML = filtered.map(ch => `
    <div class="channel-item" onclick="openChannel(${JSON.stringify(ch).replace(/"/g, '&quot;')})">
      <span class="ch-icon">#</span>
      <span class="ch-name">${ch.name}</span>
    </div>
  `).join('');
}

function scrollToBottom() {
  const area = document.getElementById('messages-area');
  area.scrollTop = area.scrollHeight;
}

function showToast(message, type = 'info') {
  const container = document.getElementById('toast-container');
  const toast = document.createElement('div');
  toast.className = `toast ${type}`;
  toast.textContent = message;
  container.appendChild(toast);
  setTimeout(() => toast.remove(), 3500);
}

function toggleMute() {
  showToast('Notificações silenciadas (demonstração)', 'info');
}

function showUserMenu() {
  // Could open a dropdown with settings, status change, etc.
}

function editContact(contactId) {
  const c = allContacts.find(c => c.id === contactId);
  if (!c) return;
  showAddContact();
  document.getElementById('contact-name').value = c.name;
  document.getElementById('contact-email').value = c.email;
  document.getElementById('contact-phone').value = c.phone;
  document.getElementById('contact-company').value = c.company;
  document.getElementById('contact-status').value = c.status;
  document.getElementById('contact-notes').value = c.notes;
}
