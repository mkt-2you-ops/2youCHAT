require('dotenv').config();
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { v4: uuidv4 } = require('uuid');
const path = require('path');
const Datastore = require('@seald-io/nedb');

// ============================================================
// SETUP
// ============================================================
const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' } });

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

const JWT_SECRET = process.env.JWT_SECRET || '2you_chat_secret_key_2024';
const PORT = process.env.PORT || 3000;
const DB_DIR = path.join(__dirname, 'data');

// Criar pasta de dados se não existir
const fs = require('fs');
if (!fs.existsSync(DB_DIR)) fs.mkdirSync(DB_DIR);

// ============================================================
// BANCO DE DADOS (nedb - puro JS, sem compilação nativa)
// ============================================================
const db = {
  users:           new Datastore({ filename: path.join(DB_DIR, 'users.db'),    autoload: true }),
  channels:        new Datastore({ filename: path.join(DB_DIR, 'channels.db'), autoload: true }),
  members:         new Datastore({ filename: path.join(DB_DIR, 'members.db'),  autoload: true }),
  messages:        new Datastore({ filename: path.join(DB_DIR, 'messages.db'), autoload: true }),
  dms:             new Datastore({ filename: path.join(DB_DIR, 'dms.db'),       autoload: true }),
  reactions:       new Datastore({ filename: path.join(DB_DIR, 'reactions.db'),autoload: true }),
  crm:             new Datastore({ filename: path.join(DB_DIR, 'crm.db'),       autoload: true }),
};

// Índices para performance
db.users.ensureIndexAsync({ fieldName: 'email', unique: true });
db.users.ensureIndexAsync({ fieldName: 'username', unique: true });
db.channels.ensureIndexAsync({ fieldName: 'id', unique: true });
db.messages.ensureIndexAsync({ fieldName: 'channel_id' });
db.dms.ensureIndexAsync({ fieldName: 'from_user' });

// ============================================================
// DADOS INICIAIS
// ============================================================
const DEFAULT_CHANNELS = [
  { id: 'ch-geral',    name: 'geral',         description: '📢 Canal principal da empresa' },
  { id: 'ch-aleatorio',name: 'aleatório',     description: '🎉 Conversas informais' },
  { id: 'ch-anuncios', name: 'anúncios',      description: '📣 Avisos importantes' },
  { id: 'ch-ia',       name: 'ia-assistente', description: '🤖 Converse com a IA da empresa' },
];

async function initDefaultData() {
  for (const ch of DEFAULT_CHANNELS) {
    const exists = await db.channels.findOneAsync({ id: ch.id });
    if (!exists) {
      await db.channels.insertAsync({ ...ch, is_private: false, created_by: 'system', created_at: new Date() });
    }
  }
}

async function ensureSystemUser(username, email, color) {
  let user = await db.users.findOneAsync({ username });
  if (!user) {
    const id = uuidv4();
    await db.users.insertAsync({
      id, username, email, password: 'SYSTEM_USER',
      avatar_color: color || '#6b7280', status: 'online', role: 'bot', created_at: new Date()
    });
    user = await db.users.findOneAsync({ username });
  }
  return user;
}

// ============================================================
// HELPERS
// ============================================================
async function getUserById(id) {
  return db.users.findOneAsync({ id });
}

async function enrichMessages(messages) {
  // Adiciona username e avatar_color para cada mensagem
  const senderIds = [...new Set(messages.map(m => m.sender_id))];
  const senders = await db.users.findAsync({ id: { $in: senderIds } });
  const senderMap = Object.fromEntries(senders.map(u => [u.id, u]));

  return messages.map(m => ({
    ...m,
    username: senderMap[m.sender_id]?.username || 'desconhecido',
    avatar_color: senderMap[m.sender_id]?.avatar_color || '#7c3aed',
  }));
}

async function getMessagesWithReactions(channelId, limit = 100) {
  const messages = await db.messages
    .findAsync({ channel_id: channelId })
    .sort({ created_at: 1 })
    .limit(limit);

  const enriched = await enrichMessages(messages);

  // Adicionar reações
  const msgIds = enriched.map(m => m.id);
  const reactions = await db.reactions.findAsync({ message_id: { $in: msgIds } });

  return enriched.map(m => {
    const msgReactions = reactions.filter(r => r.message_id === m.id);
    // Agrupar por emoji
    const grouped = {};
    for (const r of msgReactions) {
      if (!grouped[r.emoji]) grouped[r.emoji] = { emoji: r.emoji, count: 0, users: [] };
      grouped[r.emoji].count++;
      grouped[r.emoji].users.push(r.user_id);
    }
    return { ...m, reactions: Object.values(grouped) };
  });
}

// ============================================================
// MIDDLEWARE AUTH
// ============================================================
function authMiddleware(req, res, next) {
  const token = req.headers.authorization?.split(' ')[1];
  if (!token) return res.status(401).json({ error: 'Token necessário' });
  try {
    req.user = jwt.verify(token, JWT_SECRET);
    next();
  } catch {
    res.status(401).json({ error: 'Token inválido' });
  }
}

// ============================================================
// OPENAI
// ============================================================
let openai = null;
if (process.env.OPENAI_API_KEY) {
  try {
    const { default: OpenAI } = require('openai');
    openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
    console.log('✅ OpenAI conectada');
  } catch (e) {
    console.log('⚠️  Erro ao iniciar OpenAI:', e.message);
  }
}

// ============================================================
// ROTAS — AUTH
// ============================================================
app.post('/api/auth/register', async (req, res) => {
  try {
    const { username, email, password } = req.body;
    if (!username || !email || !password)
      return res.status(400).json({ error: 'Todos os campos são obrigatórios' });
    if (password.length < 6)
      return res.status(400).json({ error: 'Senha deve ter pelo menos 6 caracteres' });

    const existingEmail = await db.users.findOneAsync({ email });
    if (existingEmail) return res.status(400).json({ error: 'Email já cadastrado' });
    const existingUser = await db.users.findOneAsync({ username });
    if (existingUser) return res.status(400).json({ error: 'Nome de usuário já existe' });

    const hashed = await bcrypt.hash(password, 10);
    const colors = ['#7c3aed', '#2563eb', '#059669', '#dc2626', '#d97706', '#db2777'];
    const avatar_color = colors[Math.floor(Math.random() * colors.length)];
    const id = uuidv4();

    await db.users.insertAsync({ id, username, email, password: hashed, avatar_color, status: 'offline', role: 'member', created_at: new Date() });

    // Adicionar aos canais padrão
    for (const ch of DEFAULT_CHANNELS) {
      const memberExists = await db.members.findOneAsync({ channel_id: ch.id, user_id: id });
      if (!memberExists) await db.members.insertAsync({ channel_id: ch.id, user_id: id, joined_at: new Date() });
    }

    const token = jwt.sign({ id, username, email }, JWT_SECRET, { expiresIn: '30d' });
    res.json({ token, user: { id, username, email, avatar_color } });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Erro interno' });
  }
});

app.post('/api/auth/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    const user = await db.users.findOneAsync({ email });
    if (!user || user.role === 'bot') return res.status(400).json({ error: 'Email ou senha inválidos' });

    const valid = await bcrypt.compare(password, user.password);
    if (!valid) return res.status(400).json({ error: 'Email ou senha inválidos' });

    // Garantir que o usuário está nos canais padrão
    for (const ch of DEFAULT_CHANNELS) {
      const memberExists = await db.members.findOneAsync({ channel_id: ch.id, user_id: user.id });
      if (!memberExists) await db.members.insertAsync({ channel_id: ch.id, user_id: user.id, joined_at: new Date() });
    }

    const token = jwt.sign({ id: user.id, username: user.username, email: user.email }, JWT_SECRET, { expiresIn: '30d' });
    res.json({ token, user: { id: user.id, username: user.username, email: user.email, avatar_color: user.avatar_color } });
  } catch (err) {
    res.status(500).json({ error: 'Erro interno' });
  }
});

// ============================================================
// ROTAS — CANAIS
// ============================================================
app.get('/api/channels', authMiddleware, async (req, res) => {
  try {
    const memberships = await db.members.findAsync({ user_id: req.user.id });
    const channelIds = memberships.map(m => m.channel_id);
    const channels = await db.channels.findAsync({ id: { $in: channelIds } }).sort({ created_at: 1 });

    // Contar membros de cada canal
    const enriched = await Promise.all(channels.map(async ch => {
      const memberCount = await db.members.countAsync({ channel_id: ch.id });
      const messageCount = await db.messages.countAsync({ channel_id: ch.id });
      return { ...ch, member_count: memberCount, message_count: messageCount };
    }));

    res.json(enriched);
  } catch (err) {
    res.status(500).json({ error: 'Erro interno' });
  }
});

app.post('/api/channels', authMiddleware, async (req, res) => {
  try {
    const { name, description, is_private } = req.body;
    if (!name) return res.status(400).json({ error: 'Nome obrigatório' });

    const cleanName = name.toLowerCase().replace(/\s+/g, '-').replace(/[^\w\u00c0-\u024f-]/g, '');
    const existing = await db.channels.findOneAsync({ name: cleanName });
    if (existing) return res.status(400).json({ error: 'Canal já existe' });

    const id = uuidv4();
    const channel = { id, name: cleanName, description: description || '', is_private: !!is_private, created_by: req.user.id, created_at: new Date() };
    await db.channels.insertAsync(channel);
    await db.members.insertAsync({ channel_id: id, user_id: req.user.id, joined_at: new Date() });

    res.json(channel);
  } catch (err) {
    res.status(500).json({ error: 'Erro interno' });
  }
});

app.post('/api/channels/:id/join', authMiddleware, async (req, res) => {
  const exists = await db.members.findOneAsync({ channel_id: req.params.id, user_id: req.user.id });
  if (!exists) await db.members.insertAsync({ channel_id: req.params.id, user_id: req.user.id, joined_at: new Date() });
  res.json({ ok: true });
});

app.get('/api/channels/:id/messages', authMiddleware, async (req, res) => {
  try {
    const messages = await getMessagesWithReactions(req.params.id);
    res.json(messages);
  } catch (err) {
    res.status(500).json({ error: 'Erro interno' });
  }
});

// ============================================================
// ROTAS — DMs
// ============================================================
app.get('/api/dm/:userId', authMiddleware, async (req, res) => {
  try {
    const messages = await db.dms
      .findAsync({
        $or: [
          { from_user: req.user.id, to_user: req.params.userId },
          { from_user: req.params.userId, to_user: req.user.id }
        ]
      })
      .sort({ created_at: 1 })
      .limit(100);

    const enriched = await enrichMessages(messages.map(m => ({ ...m, channel_id: 'dm' })));
    res.json(enriched);
  } catch (err) {
    res.status(500).json({ error: 'Erro interno' });
  }
});

// ============================================================
// ROTAS — USUÁRIOS
// ============================================================
app.get('/api/users', authMiddleware, async (req, res) => {
  try {
    const users = await db.users.findAsync({ id: { $ne: req.user.id }, role: { $ne: 'bot' } }).sort({ username: 1 });
    res.json(users.map(u => ({ id: u.id, username: u.username, email: u.email, avatar_color: u.avatar_color, status: u.status, role: u.role })));
  } catch (err) {
    res.status(500).json({ error: 'Erro interno' });
  }
});

app.get('/api/users/me', authMiddleware, async (req, res) => {
  const user = await getUserById(req.user.id);
  if (!user) return res.status(404).json({ error: 'Usuário não encontrado' });
  res.json({ id: user.id, username: user.username, email: user.email, avatar_color: user.avatar_color, status: user.status });
});

// ============================================================
// ROTAS — CRM
// ============================================================
app.get('/api/crm/contacts', authMiddleware, async (req, res) => {
  const contacts = await db.crm.findAsync({}).sort({ created_at: -1 });
  res.json(contacts);
});

app.post('/api/crm/contacts', authMiddleware, async (req, res) => {
  try {
    const { name, email, phone, company, status, notes } = req.body;
    if (!name) return res.status(400).json({ error: 'Nome obrigatório' });

    const contact = {
      id: uuidv4(), name, email: email || '', phone: phone || '',
      company: company || '', status: status || 'lead', notes: notes || '',
      created_by: req.user.id, created_at: new Date()
    };
    await db.crm.insertAsync(contact);
    res.json(contact);
  } catch (err) {
    res.status(500).json({ error: 'Erro interno' });
  }
});

app.put('/api/crm/contacts/:id', authMiddleware, async (req, res) => {
  const { name, email, phone, company, status, notes } = req.body;
  await db.crm.updateAsync({ id: req.params.id }, { $set: { name, email, phone, company, status, notes } });
  const updated = await db.crm.findOneAsync({ id: req.params.id });
  res.json(updated);
});

app.delete('/api/crm/contacts/:id', authMiddleware, async (req, res) => {
  await db.crm.removeAsync({ id: req.params.id });
  res.json({ ok: true });
});

// ============================================================
// ROTA — IA
// ============================================================
app.post('/api/ai/chat', authMiddleware, async (req, res) => {
  if (!openai) return res.status(503).json({ error: 'Configure OPENAI_API_KEY no arquivo .env e reinicie o servidor' });

  const { message, context } = req.body;
  try {
    const response = await openai.chat.completions.create({
      model: process.env.OPENAI_MODEL || 'gpt-4o-mini',
      messages: [
        { role: 'system', content: 'Você é o assistente de IA interno da empresa 2YOU. Seja conciso, útil e profissional. Responda sempre em português do Brasil. Use markdown quando relevante.' },
        ...(context || []),
        { role: 'user', content: message }
      ],
      max_tokens: 800
    });
    res.json({ reply: response.choices[0].message.content });
  } catch (err) {
    console.error('OpenAI error:', err.message);
    res.status(500).json({ error: 'Erro ao chamar a IA' });
  }
});

// ============================================================
// SOCKET.IO
// ============================================================
const connectedUsers = new Map();

io.use((socket, next) => {
  const token = socket.handshake.auth.token;
  if (!token) return next(new Error('Autenticação necessária'));
  try {
    socket.user = jwt.verify(token, JWT_SECRET);
    next();
  } catch {
    next(new Error('Token inválido'));
  }
});

io.on('connection', async (socket) => {
  const { id: userId, username } = socket.user;
  connectedUsers.set(socket.id, { userId, username });

  await db.users.updateAsync({ id: userId }, { $set: { status: 'online' } });
  io.emit('user_status', { userId, status: 'online' });

  // Entrar nos canais do usuário
  const memberships = await db.members.findAsync({ user_id: userId });
  for (const { channel_id } of memberships) {
    socket.join(`ch:${channel_id}`);
  }

  console.log(`✅ ${username} conectou`);

  // ── ENVIAR MENSAGEM NO CANAL ──
  socket.on('send_message', async ({ channelId, content }) => {
    if (!content?.trim()) return;
    const msg = { id: uuidv4(), channel_id: channelId, sender_id: userId, content: content.trim(), type: 'text', created_at: new Date() };
    await db.messages.insertAsync(msg);

    const [enriched] = await enrichMessages([msg]);
    io.to(`ch:${channelId}`).emit('new_message', { ...enriched, reactions: [] });

    if (content.toLowerCase().includes('@ai') || channelId === 'ch-ia') {
      triggerAIResponse(channelId, content, userId, username);
    }
    if (content.trim().startsWith('!crm')) {
      handleCRMBot(channelId, content.trim(), userId, username);
    }
    if (content.trim() === '!ajuda' || content.trim() === '!help') {
      sendBotMessage(channelId, getHelpMessage());
    }
  });

  // ── MENSAGEM DIRETA ──
  socket.on('send_dm', async ({ toUserId, content }) => {
    if (!content?.trim()) return;
    const dm = { id: uuidv4(), from_user: userId, to_user: toUserId, content: content.trim(), created_at: new Date() };
    await db.dms.insertAsync(dm);

    const [enriched] = await enrichMessages([{ ...dm, channel_id: 'dm' }]);

    // Enviar para destinatário
    for (const [sid, info] of connectedUsers.entries()) {
      if (info.userId === toUserId) io.to(sid).emit('new_dm', { ...enriched, dm_partner: userId });
    }
    socket.emit('new_dm', { ...enriched, dm_partner: toUserId });
  });

  // ── ENTRAR EM CANAL ──
  socket.on('join_channel', async (channelId) => {
    socket.join(`ch:${channelId}`);
    const exists = await db.members.findOneAsync({ channel_id: channelId, user_id: userId });
    if (!exists) await db.members.insertAsync({ channel_id: channelId, user_id: userId, joined_at: new Date() });
    io.to(`ch:${channelId}`).emit('user_joined_channel', { channelId, userId, username });
  });

  // ── REAÇÃO ──
  socket.on('add_reaction', async ({ messageId, emoji }) => {
    try {
      const existing = await db.reactions.findOneAsync({ message_id: messageId, user_id: userId, emoji });
      if (existing) {
        await db.reactions.removeAsync({ message_id: messageId, user_id: userId, emoji });
        io.emit('reaction_update', { messageId, emoji, userId, action: 'remove' });
      } else {
        await db.reactions.insertAsync({ message_id: messageId, user_id: userId, emoji, created_at: new Date() });
        io.emit('reaction_update', { messageId, emoji, userId, username, action: 'add' });
      }
    } catch (e) {}
  });

  // ── DIGITANDO ──
  socket.on('typing_start', ({ channelId, isDM, dmUserId }) => {
    if (isDM) {
      for (const [sid, info] of connectedUsers.entries()) {
        if (info.userId === dmUserId) io.to(sid).emit('user_typing', { username, isDM: true, fromUserId: userId });
      }
    } else {
      socket.to(`ch:${channelId}`).emit('user_typing', { username, channelId });
    }
  });

  // ── DESCONEXÃO ──
  socket.on('disconnect', async () => {
    connectedUsers.delete(socket.id);
    const stillConnected = [...connectedUsers.values()].some(u => u.userId === userId);
    if (!stillConnected) {
      await db.users.updateAsync({ id: userId }, { $set: { status: 'offline' } });
      io.emit('user_status', { userId, status: 'offline' });
    }
    console.log(`❌ ${username} desconectou`);
  });
});

// ============================================================
// BOTS
// ============================================================
async function triggerAIResponse(channelId, userMessage, userId, username) {
  if (!openai) {
    await sendBotMessage(channelId,
      '⚠️ A IA não está configurada.\n1. Copie `.env.example` para `.env`\n2. Adicione sua `OPENAI_API_KEY`\n3. Reinicie o servidor',
      '2you-ia', 'ia@2you.chat', '#a855f7', 'ai'
    );
    return;
  }

  try {
    const recent = await db.messages.findAsync({ channel_id: channelId }).sort({ created_at: -1 }).limit(8);
    const enriched = await enrichMessages(recent.reverse());
    const contextMsgs = enriched
      .filter(m => m.role !== 'bot')
      .map(m => ({ role: m.username === '2you-ia' ? 'assistant' : 'user', content: `[${m.username}]: ${m.content}` }));

    const response = await openai.chat.completions.create({
      model: process.env.OPENAI_MODEL || 'gpt-4o-mini',
      messages: [
        { role: 'system', content: `Você é a 2YOU IA, assistente inteligente do chat interno da empresa. Seja direto e profissional. Responda em português. Use markdown. Hoje é ${new Date().toLocaleDateString('pt-BR')}.` },
        ...contextMsgs,
        { role: 'user', content: userMessage }
      ],
      max_tokens: 800
    });

    await sendBotMessage(channelId, response.choices[0].message.content, '2you-ia', 'ia@2you.chat', '#a855f7', 'ai');
  } catch (err) {
    console.error('AI error:', err.message);
    await sendBotMessage(channelId, '❌ Erro ao chamar a IA. Tente novamente.', '2you-ia', 'ia@2you.chat', '#a855f7', 'ai');
  }
}

async function handleCRMBot(channelId, content, userId, username) {
  const parts = content.split(' ');
  const cmd = parts[1]?.toLowerCase();
  let response = '';

  if (cmd === 'add' || cmd === 'adicionar') {
    const name = parts.slice(2).join(' ');
    if (name) {
      await db.crm.insertAsync({ id: uuidv4(), name, created_by: userId, status: 'lead', email: '', phone: '', company: '', notes: '', created_at: new Date() });
      response = `✅ Contato **${name}** adicionado ao CRM!\n_Acesse o painel CRM para completar as informações._`;
    } else {
      response = '❌ Use: `!crm add Nome do Contato`';
    }
  } else if (cmd === 'list' || cmd === 'listar') {
    const contacts = await db.crm.findAsync({}).sort({ created_at: -1 }).limit(10);
    if (!contacts.length) {
      response = '📋 Nenhum contato ainda. Use `!crm add [nome]`';
    } else {
      const statusEmoji = { lead: '🔵', cliente: '🟢', inativo: '⚫', prospect: '🟡' };
      response = `📋 **Últimos ${contacts.length} contatos:**\n` +
        contacts.map(c => `${statusEmoji[c.status] || '⚪'} **${c.name}**${c.company ? ` — ${c.company}` : ''}`).join('\n');
    }
  } else if (cmd === 'stats') {
    const total = await db.crm.countAsync({});
    const leads = await db.crm.countAsync({ status: 'lead' });
    const clientes = await db.crm.countAsync({ status: 'cliente' });
    response = `📊 **CRM Stats:**\n• Total: ${total}\n• Leads: ${leads}\n• Clientes: ${clientes}`;
  } else {
    response = `🤖 **Comandos CRM:**\n• \`!crm add [nome]\`\n• \`!crm list\`\n• \`!crm stats\``;
  }

  if (response) await sendBotMessage(channelId, response, 'crm-bot', 'crm@2you.chat', '#059669', 'bot');
}

async function sendBotMessage(channelId, content, botUsername = 'bot', botEmail, botColor, type = 'bot') {
  const bot = await ensureSystemUser(botUsername, botEmail || `${botUsername}@2you.chat`, botColor || '#6b7280');
  const msg = { id: uuidv4(), channel_id: channelId, sender_id: bot.id, content, type, created_at: new Date() };
  await db.messages.insertAsync(msg);
  const [enriched] = await enrichMessages([msg]);
  io.to(`ch:${channelId}`).emit('new_message', { ...enriched, reactions: [] });
}

function getHelpMessage() {
  return `🚀 **Bem-vindo ao 2YOU Chat!**

**Comandos disponíveis:**
• \`@ai [pergunta]\` — Chamar a IA em qualquer canal
• \`!crm add [nome]\` — Adicionar contato ao CRM
• \`!crm list\` — Listar contatos do CRM
• \`!crm stats\` — Estatísticas do CRM
• \`!ajuda\` — Ver esta mensagem

**Atalhos:**
• \`Enter\` — Enviar mensagem
• \`Shift+Enter\` — Nova linha
• Clique 😊 nas mensagens para reagir com emoji

**Painéis disponíveis:**
• 💬 Chat — Canais e mensagens diretas
• 📋 CRM — Gestão de contatos e clientes
• 🤖 IA — Assistente inteligente isolado
• ⚙️ Configurações`;
}

// ============================================================
// INICIAR
// ============================================================
initDefaultData().then(() => {
  server.listen(PORT, () => {
    console.log('\n╔════════════════════════════════════════╗');
    console.log('║       2YOU Chat — Servidor Pronto      ║');
    console.log('╚════════════════════════════════════════╝');
    console.log(`\n🌐 Acesse: http://localhost:${PORT}`);
    console.log(`🗄️  Banco:  ./data/ (nedb)`);
    if (openai) {
      console.log(`🤖 IA:     OpenAI conectada (${process.env.OPENAI_MODEL || 'gpt-4o-mini'})`);
    } else {
      console.log(`💡 IA:     Configure OPENAI_API_KEY no .env para habilitar`);
    }
    console.log('\n✅ Pronto para usar!\n');
  });
}).catch(console.error);
