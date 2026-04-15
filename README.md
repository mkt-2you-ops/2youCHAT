# 2YOU Chat

**Plataforma de comunicação interna inteligente com IA, CRM integrado e bridge para Telegram/WhatsApp.**

Slack alternativo focado em empresas que precisam de comunicação, gestão de contatos e automação tudo em um lugar.

---

## 🚀 Quick Start

```bash
# Clone o repositório
git clone https://github.com/mkt-2you-ops/2youCHAT.git
cd 2youCHAT

# Instale as dependências
npm install

# Configure a IA (opcional mas recomendado)
cp .env.example .env
# Edite .env e adicione sua OPENAI_API_KEY

# Inicie o servidor
npm start
```

Acesse: **http://localhost:3000**

---

## ✨ Funcionalidades — Phase 1 MVP

### 📢 Canais em Tempo Real
- 4 canais padrão: #geral, #aleatório, #anúncios, #ia-assistente
- Criar novos canais (públicos ou privados)
- Mensagens sincronizadas via Socket.io
- Indicador de digitação em tempo real

### 👤 Mensagens Diretas
- Chat privado entre usuários
- Indicadores de presença (online/offline)
- Histórico completo

### 🤖 IA Integrada
- Use `@ai [pergunta]` em qualquer canal
- Painel IA dedicado na sidebar
- Contexto das últimas mensagens
- Suporta OpenAI GPT-4o-mini (configurável)

### 📋 CRM
- Painel completo de gestão de contatos
- Status: Lead / Prospect / Cliente / Inativo
- Comandos rápidos: `!crm add`, `!crm list`, `!crm stats`
- Mini-painel no chat

### 🎯 Outros
- Reações com emoji nas mensagens
- Markdown (negrito, código, listas)
- Pesquisa na sidebar
- Dark theme profissional
- Auth com JWT (30 dias)

---

## 🛠 Tech Stack

| Camada | Tecnologia |
|--------|-----------|
| **Frontend** | HTML5 + CSS3 + Vanilla JS |
| **Backend** | Node.js + Express + Socket.io |
| **Banco de Dados** | nedb (puro JS, sem compilação) |
| **Auth** | JWT + bcryptjs |
| **IA** | OpenAI API (opcional) |
| **Deploy** | Railway / Render / VPS |

---

## 📁 Estrutura do Projeto

```
2youCHAT/
├── server.js              # Backend principal
├── package.json           # Dependências
├── .env.example           # Template de variáveis
├── .gitignore
├── COMO-RODAR.txt        # Instruções detalhadas
│
├── public/                # Frontend
│   ├── index.html         # Interface principal
│   ├── app.js             # Lógica do cliente
│   └── styles.css         # Estilos (dark theme)
│
└── data/                  # Banco de dados (criado automaticamente)
    ├── users.db
    ├── channels.db
    ├── messages.db
    ├── dms.db
    ├── reactions.db
    ├── members.db
    └── crm.db
```

---

## 🔧 Configuração

### Variáveis de Ambiente (`.env`)

```env
# Servidor
PORT=3000

# Segurança
JWT_SECRET=sua_chave_secreta_aqui

# IA (OpenAI)
OPENAI_API_KEY=sk-...
OPENAI_MODEL=gpt-4o-mini

# Telegram Bridge (Phase 2)
# TELEGRAM_TOKEN=seu_token

# WhatsApp Bridge (Phase 2)
# TWILIO_ACCOUNT_SID=seu_sid
# TWILIO_AUTH_TOKEN=seu_token
```

---

## 📚 Comandos Disponíveis

### No Chat

| Comando | Descrição |
|---------|-----------|
| `@ai [pergunta]` | Chamar a IA |
| `!crm add [nome]` | Adicionar contato ao CRM |
| `!crm list` | Listar contatos |
| `!crm stats` | Estatísticas do CRM |
| `!ajuda` | Ver todos os comandos |

### No Terminal

```bash
npm start          # Inicia o servidor
npm run dev        # Inicia com nodemon (auto-reload)
```

---

## 🗺 Roadmap

### ✅ Phase 1 (MVP) — Pronto
- Chat em tempo real
- Canais + DMs
- IA nativa
- CRM básico

### 🔄 Phase 2 (2-3 semanas)
- [ ] Videochamadas (WebRTC / Daily.co)
- [ ] Automações e workflows
- [ ] Upload de arquivos/imagens
- [ ] Notifications push

### 🚀 Phase 3 (Month 2)
- [ ] Bridge Telegram
- [ ] Bridge WhatsApp
- [ ] Agentes de IA proativos
- [ ] Deploy em produção

### 📱 Phase 4 (Month 3+)
- [ ] App Mobile (React Native)
- [ ] Integrações (Zapier, Make, n8n)
- [ ] Analytics dashboard
- [ ] Enterprise features (SSO, audit logs)

---

## 🔐 Segurança

- Senhas com bcryptjs (hash + salt)
- JWT com expiração de 30 dias
- Socket.io com autenticação
- Banco de dados local (sem exposição em cloud)
- `.env` não é commitado (`.gitignore`)

**Para produção:**
- Use HTTPS (Let's Encrypt)
- Configure CORS corretamente
- Mude `JWT_SECRET` para algo aleatório
- Use variáveis de ambiente do servidor (não hardcode)

---

## 📖 Documentação

- **[COMO-RODAR.txt](./COMO-RODAR.txt)** — Instruções detalhadas para macOS
- **API Endpoints** — Ver `server.js` (linhas 100+)
- **Socket Events** — Ver `server.js` (linhas 350+)

---

## 🤝 Contribuindo

1. Fork o repositório
2. Crie uma branch para sua feature (`git checkout -b feature/sua-feature`)
3. Commit suas mudanças (`git commit -m 'Add: sua feature'`)
4. Push para a branch (`git push origin feature/sua-feature`)
5. Abra um Pull Request

---

## 📞 Suporte

- Arquivo `.env.example` para configuração
- Todos os comandos no chat (`!ajuda`)
- Logs do servidor no terminal

---

## 📄 Licença

MIT

---

**Built with ❤️ by 2YOU**

Desenvolvido por Claude AI para empresas que precisam de comunicação inteligente.
