-- 001_init.sql — базовая схема dequant.io (§7).
-- Каталог (модели, варианты, теги, сервисы, тарифы, источники, статьи)
-- и пользовательский контур (пользователи, внешние идентичности, сессии,
-- избранное, профили оборудования, OIDC-состояния).
--
-- Внешние ключи включаются на уровне соединения (openDatabase: PRAGMA foreign_keys = ON).
-- Даты хранятся строками ISO 8601 (UTC). JSON-поля проверяются json_valid().

-- ── Каталог ────────────────────────────────────────────────────────────────

CREATE TABLE models (
  -- 'editorial:<id>' для редакционных карточек, 'online:<lower-id>' для снимка Hugging Face.
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('editorial', 'online')),
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  company TEXT,
  -- Полная исходная запись источника (редакционная карточка или онлайн-модель).
  data TEXT NOT NULL CHECK (json_valid(data)),
  -- Дата проверки/актуальности данных в источнике (не дата записи в БД).
  verified_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX idx_models_kind ON models (kind);
CREATE INDEX idx_models_company ON models (company);
CREATE INDEX idx_models_name ON models (name);

CREATE TABLE model_variants (
  id TEXT PRIMARY KEY,
  model_id TEXT NOT NULL REFERENCES models (id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  quantization TEXT,
  format TEXT,
  params TEXT,
  size_bytes INTEGER,
  data TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(data)),
  position INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (model_id, name)
);

CREATE INDEX idx_model_variants_model ON model_variants (model_id);

CREATE TABLE tags (
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  kind TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX idx_tags_kind ON tags (kind);

CREATE TABLE model_tags (
  model_id TEXT NOT NULL REFERENCES models (id) ON DELETE CASCADE,
  tag_id TEXT NOT NULL REFERENCES tags (id) ON DELETE CASCADE,
  position INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (model_id, tag_id)
);

CREATE INDEX idx_model_tags_tag ON model_tags (tag_id);

CREATE TABLE services (
  id TEXT PRIMARY KEY,
  model_id TEXT NOT NULL REFERENCES models (id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  kind TEXT NOT NULL,
  data TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(data)),
  position INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX idx_services_model ON services (model_id);

CREATE TABLE plans (
  id TEXT PRIMARY KEY,
  service_id TEXT NOT NULL REFERENCES services (id) ON DELETE CASCADE,
  model_id TEXT NOT NULL REFERENCES models (id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('subscription', 'api')),
  price_text TEXT,
  monthly_price REAL,
  currency TEXT,
  api_input REAL,
  api_output REAL,
  api_note TEXT,
  data TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(data)),
  position INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX idx_plans_model ON plans (model_id);
CREATE INDEX idx_plans_service ON plans (service_id);

CREATE TABLE sources (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  url TEXT NOT NULL UNIQUE,
  label TEXT NOT NULL,
  -- 'model' | 'article' | 'online_snapshot' | 'online_model'
  kind TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX idx_sources_kind ON sources (kind);

CREATE TABLE model_sources (
  model_id TEXT NOT NULL REFERENCES models (id) ON DELETE CASCADE,
  source_id INTEGER NOT NULL REFERENCES sources (id) ON DELETE CASCADE,
  -- 'editorial' — ссылки из карточки; 'online_snapshot' — URL снимка HF;
  -- 'online_model' — страница модели на Hugging Face.
  relation TEXT NOT NULL DEFAULT 'editorial' CHECK (relation IN ('editorial', 'online_snapshot', 'online_model')),
  position INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (model_id, source_id, relation)
);

CREATE INDEX idx_model_sources_source ON model_sources (source_id);

CREATE TABLE articles (
  slug TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  short_title TEXT NOT NULL,
  description TEXT NOT NULL,
  category TEXT,
  -- Основной раздел базы знаний: start | how-ai-works | local | guides | development.
  section TEXT,
  -- Дата в формате источника (ДД.ММ.ГГГГ), как в src/data/articles.ts.
  updated TEXT,
  reading_time INTEGER,
  data TEXT NOT NULL CHECK (json_valid(data)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX idx_articles_section ON articles (section);
CREATE INDEX idx_articles_category ON articles (category);

CREATE TABLE article_sources (
  article_slug TEXT NOT NULL REFERENCES articles (slug) ON DELETE CASCADE,
  source_id INTEGER NOT NULL REFERENCES sources (id) ON DELETE CASCADE,
  position INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (article_slug, source_id)
);

CREATE INDEX idx_article_sources_source ON article_sources (source_id);

-- ── Пользовательский контур ────────────────────────────────────────────────

CREATE TABLE users (
  id TEXT PRIMARY KEY,
  display_name TEXT NOT NULL,
  -- Email не уникален: аккаунты не объединяются автоматически по email.
  email TEXT,
  email_verified INTEGER NOT NULL DEFAULT 0 CHECK (email_verified IN (0, 1)),
  avatar_url TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  last_login_at TEXT
);

CREATE INDEX idx_users_email ON users (email);

CREATE TABLE external_identities (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  subject TEXT NOT NULL,
  issuer TEXT,
  email TEXT,
  email_verified INTEGER NOT NULL DEFAULT 0 CHECK (email_verified IN (0, 1)),
  created_at TEXT NOT NULL,
  last_login_at TEXT,
  -- Внешняя учётная запись уникальна по паре (провайдер, subject/ID пользователя у провайдера).
  UNIQUE (provider, subject)
);

CREATE INDEX idx_external_identities_user ON external_identities (user_id);

CREATE TABLE sessions (
  -- В БД хранится только sha256-хэш opaque-токена из cookie.
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  last_seen_at TEXT,
  user_agent TEXT
);

CREATE INDEX idx_sessions_user ON sessions (user_id);
CREATE INDEX idx_sessions_expires ON sessions (expires_at);

CREATE TABLE favorites (
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  model_id TEXT NOT NULL REFERENCES models (id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, model_id)
);

CREATE INDEX idx_favorites_model ON favorites (model_id);

CREATE TABLE hardware_profiles (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  data TEXT NOT NULL CHECK (json_valid(data)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX idx_hardware_profiles_user ON hardware_profiles (user_id, updated_at);

CREATE TABLE auth_states (
  state TEXT PRIMARY KEY,
  nonce TEXT NOT NULL,
  pkce_verifier TEXT NOT NULL,
  provider TEXT NOT NULL,
  redirect_to TEXT NOT NULL DEFAULT '/',
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE INDEX idx_auth_states_expires ON auth_states (expires_at);
