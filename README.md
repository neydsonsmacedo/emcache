# EmCache

Assistente financeiro pessoal multimodal (**Otto**) com atendimento unificado via **Web** e **Telegram**, integração **Open Finance (Pluggy)**, conciliação inteligente de lançamentos, arquitetura **BYOK (Bring Your Own Key)** e **guardrails de IA em camadas**.

![Python](https://img.shields.io/badge/Python-3.12-3776AB?logo=python&logoColor=white)
![FastAPI](https://img.shields.io/badge/FastAPI-0.115+-009688?logo=fastapi&logoColor=white)
![React](https://img.shields.io/badge/React-18-61DAFB?logo=react&logoColor=black)
![TypeScript](https://img.shields.io/badge/TypeScript-5.6-3178C6?logo=typescript&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16-4169E1?logo=postgresql&logoColor=white)
![Docker](https://img.shields.io/badge/Docker-Compose-2496ED?logo=docker&logoColor=white)
![FastEmbed](https://img.shields.io/badge/Guardrails-FastEmbed%20ONNX-10B981)

---

## Principais Funcionalidades

- **Otto — Assistente Financeiro Multimodal (Web & Telegram):**
  Registra e consulta gastos a partir de **texto**, **áudio** (transcrição) e **foto de comprovante** (visão computacional) utilizando um core de agente agnóstico de canal (`backend/app/agent_service.py`, `backend/app/telegram_service.py`).
- **Open Finance & Conciliação Inteligente:**
  Conexão bancária via **Pluggy** (`/v2/transactions` com paginação por cursor), resolução automática de instituições financeiras (`backend/app/institution_resolver.py`) e motor de conciliação manual/automática por pontuação de valor, janela de data e similaridade de descrição (`backend/app/reconcile_service.py`).
- **Dashboard Analítico & Gestão de Transações:**
  Interface em React + Tailwind CSS + Recharts com visão por período, categoria, instituição e fluxo de caixa, além de CRUD completo de lançamentos manuais e revisão de conciliação.
- **LLM BYOK (Bring Your Own Key), Fallback & Observabilidade:**
  Cada usuário cadastra suas próprias chaves de API criptografadas em repouso com **Fernet**, validação **anti-SSRF** para `base_url` customizadas (`backend/app/llm_registry.py`), cadeia de fallback entre modelos (`ModelFallbackMiddleware`) e telemetria de latência, tokens e custo estimado (`backend/app/llm_metrics.py`).
- **Guardrails de IA em Camadas:**
  Defesa em profundidade combinando limites determinísticos, filtros regex, sidecar semântico local com **FastEmbed (ONNX)** rodando em memória reduzida com estratégia *fail-open*, proteção contra *indirect prompt injection* em mídias e sanitização de saída (`backend/app/guardrails.py`, `guardrails/app/main.py`).
- **Autenticação & Hardening de Produção:**
  Cadastro e login com e-mail, senha, **2FA por código OTP via SMTP**, recuperação de senha, cookies `HttpOnly`, CORS restrito e borda Nginx com TLS/HSTS.

---

## Arquitetura do Sistema

```mermaid
flowchart TB
    WebUser["Usuário Web (Browser)"] --> EdgeNginx["Nginx Edge (HTTPS / TLS / HSTS)"]
    TgUser["Usuário Telegram"] --> TgAPI["Telegram Bot API"]

    EdgeNginx --> Frontend["emcache_frontend (React 18 + Vite + Nginx :8080)"]
    Frontend -->|"/api/*"| Backend["emcache_backend (FastAPI + LangChain Agent :8000)"]
    TgAPI -->|"Webhook /api/telegram/webhook"| Backend

    Backend <-->|"POST /scan (HTTP interno)"| Guardrails["emcache_guardrails (FastEmbed ONNX Sidecar :8001)"]
    Backend <-->|"psycopg3 pool"| Postgres["emcache_db (PostgreSQL 16 :5432)"]
    Backend <-->|"Open Finance /v2"| Pluggy["Pluggy API"]
    Backend <-->|"Chat / Vision / Audio (BYOK)"| LLM["Provedores LLM do Usuário"]
    Backend -->|"2FA OTP & Recuperação"| SMTP["Servidor SMTP"]
```

---

## Guardrails de IA em Camadas

O pipeline do agente aplica controles antes, durante e após a execução do LLM:

| Camada | Mecanismo | O que protege / bloqueia |
| :--- | :--- | :--- |
| **1. Entrada** | Limite de caracteres (`GUARDRAIL_MAX_MESSAGE_CHARS`) | Bloqueia payloads excessivos antes do processamento |
| **2. Taxa e Cota** | Rate limit em janela deslizante + cota diária de runs e custo USD | Evita abuso por minuto e estouro de orçamento diário por usuário |
| **3. Filtro Determinístico** | Expressões regulares (`check_regex_injection`) | Bloqueia padrões conhecidos de SQL injection, vazamento de `.env`/chaves, *role hijack* e override de prompt |
| **4. Sidecar Semântico** | FastEmbed ONNX (`paraphrase-multilingual-MiniLM-L12-v2`) com similaridade cosseno e margem | Detecta *prompt injection* e tópicos fora do domínio financeiro (ex.: conselhos de investimento), com *fail-open* em indisponibilidade |
| **5. Mídia Não Confiável** | Isolamento via tags `<dados_extraidos_midia>` (`wrap_untrusted_media`) | Mitiga *indirect prompt injection* em textos extraídos de áudios e comprovantes |
| **6. Ferramentas (Tools)** | Limite de escritas por turno (`GUARDRAIL_MAX_WRITES_PER_TURN`) + validações de domínio | Impede rajadas de mutações em um único turno e valida valor, data, categoria e pagamento |
| **7. Saída** | Sanitização de segredos/UUIDs + token canário no system prompt | Mascara eventuais credenciais/chaves e bloqueia respostas caso haja vazamento do prompt de sistema |

---

## Stack Tecnológica

| Camada | Tecnologias |
| :--- | :--- |
| **Backend** | Python 3.12, FastAPI, Uvicorn, Pydantic Settings, LangChain, `httpx`, `psycopg` (pool assíncrono), `cryptography` (Fernet) |
| **Guardrails Sidecar** | FastAPI, FastEmbed (ONNX Runtime), NumPy, corpus semântico em JSON |
| **Frontend** | React 18, TypeScript, Vite, Tailwind CSS, React Router, Recharts, Lucide Icons, `react-markdown` |
| **Banco & Infra** | PostgreSQL 16, Docker Compose, Nginx, Let's Encrypt (Certbot), GitHub Actions (CI + Deploy SSH) |

---

## Estrutura do Projeto

```text
emcache/
├── .github/workflows/
│   ├── ci.yml                 # Testes do backend/guardrails, typecheck/build do frontend e validação Compose
│   └── deploy.yml             # Chama ci.yml e realiza deploy na VPS via SSH na branch main
├── backend/
│   ├── app/                   # API FastAPI, agente Otto, serviços financeiros, Open Finance, BYOK e guardrails
│   ├── tests/                 # Suíte de testes unitários do backend
│   ├── Dockerfile
│   └── requirements.txt
├── guardrails/
│   ├── app/                   # Sidecar semântico FastEmbed + corpus.json
│   ├── tests/                 # Testes unitários do scanner semântico
│   ├── Dockerfile
│   └── requirements.txt
├── frontend/
│   ├── src/                   # Páginas (Chat, Dashboard, Transações, Open Finance, Configurações, Login) e API client
│   ├── Dockerfile
│   ├── nginx.conf
│   └── package.json
├── db/
│   └── init.sql               # Schema inicial PostgreSQL (usuários, sessões, transações, Pluggy, LLM configs/métricas)
├── deploy/nginx/
│   └── emcache.com.br.conf    # Configuração de proxy reverso Nginx + TLS/HSTS
├── docker-compose.yml         # Orquestração dos 4 serviços (postgres, backend, guardrails, frontend)
├── .env.example               # Modelo de variáveis de ambiente
└── requirements.txt           # Dependências Python do backend (contexto raiz Docker)
```

---

## Como Executar Localmente

### Pré-requisitos

- **Docker** e **Docker Compose** (recomendado para subir todos os serviços integrados)
- Opcional para desenvolvimento fora de containers: **Python 3.12+** e **Node.js 20+**

### 1. Subindo com Docker Compose

1. Copie o arquivo de variáveis de ambiente:
   ```bash
   cp .env.example .env
   ```

2. Gere as chaves obrigatórias de segurança e criptografia e preencha no `.env`:
   ```bash
   python3 -c "import secrets; print('AUTH_SECRET_KEY=' + secrets.token_urlsafe(32))"
   python3 -c "from cryptography.fernet import Fernet; print('LLM_KEYS_ENCRYPTION_KEY=' + Fernet.generate_key().decode())"
   ```
   > Configure também suas variáveis de banco (`POSTGRES_PASSWORD`), Pluggy (`PLUGGY_CLIENT_ID`, `PLUGGY_CLIENT_SECRET`), SMTP (para envio de OTP 2FA) e Telegram, conforme necessário.

3. Suba toda a stack:
   ```bash
   docker compose up -d --build
   ```

4. Verifique os serviços:
   - **Frontend (via Nginx):** `http://localhost:8080`
   - **Backend Healthcheck:** `http://localhost:8000/health`
   - **Status dos containers:** `docker compose ps`

5. Após criar sua conta na interface web, acesse **Configurações** para cadastrar sua própria chave de API de provedor LLM (BYOK) para chat, visão e/ou transcrição.

### 2. Desenvolvimento Local (Backend + Frontend)

- **Backend:**
  ```bash
  python3 -m venv .venv
  source .venv/bin/activate
  pip install -r requirements.txt
  cd backend && uvicorn app.main:app --reload --port 8000
  ```
- **Frontend:**
  ```bash
  cd frontend
  npm ci
  npm run dev
  ```

---

## Testes e CI/CD

### Executando os testes localmente

- **Backend:**
  ```bash
  PYTHONPATH=backend pytest backend/tests -v
  # ou via unittest:
  python -m unittest discover -s backend/tests -v
  ```
- **Guardrails Sidecar** (com as dependências de `guardrails/requirements.txt` ou `numpy` + `fastapi` + `httpx` instaladas):
  ```bash
  PYTHONPATH=guardrails pytest guardrails/tests -v
  ```
- **Frontend (Typecheck e Build):**
  ```bash
  cd frontend
  npm run lint
  npm run build
  ```

### Pipeline CI/CD (`.github/workflows/`)

- **`ci.yml`**: executado em todo `push` e `pull_request` para `main`, além de ser reutilizado via `workflow_call`:
  - `backend-tests`: executa `pytest backend/tests -v` em Python 3.12.
  - `guardrails-tests`: executa `pytest guardrails/tests -v` com embedder determinístico leve.
  - `frontend-check`: executa `npm ci`, `npm run lint` (`tsc --noEmit`) e `npm run build` em Node 20.
  - `compose-validate`: valida `docker compose config --quiet`.
- **`deploy.yml`**: em `push` para `main`, aguarda o workflow `ci` passar antes de conectar na VPS via SSH (`appleboy/ssh-action@v1.0.3`) e executar `docker compose up -d --build --remove-orphans`.

#### Secrets necessários no GitHub Actions
- `VPS_HOST` — Endereço IP da VPS
- `VPS_PORT` — Porta SSH
- `VPS_USER` — Usuário SSH
- `VPS_SSH_KEY` — Chave SSH privada autorizada na VPS

---

## Demonstração / Capturas de Tela

> Seção preparada para incluir prints/GIFs com dados fictícios ao divulgar o projeto:
> - **Chat Multimodal (Otto):** envio de texto, áudio e comprovante
> - **Dashboard Analítico:** resumo mensal, categorias, instituições e fluxo de caixa
> - **Open Finance & Conciliação:** contas conectadas via Pluggy e matching de transações
> - **Configurações BYOK & Métricas:** provedores LLM por capacidade e consumo
