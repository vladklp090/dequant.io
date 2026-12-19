import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { withTransaction } from './index.ts'

/**
 * Репозитории (DAL) dequantLabs.
 *
 * Все пользовательские методы принимают user_id только от вызывающего кода
 * (из проверенной сессии) и никогда не берут его из тела запроса.
 * Чужие идентификаторы профилей оборудования неотличимы от несуществующих:
 * выборка всегда идёт с `WHERE id = ? AND user_id = ?`.
 */

export type ModelKind = 'editorial' | 'online'

export interface ModelRecord {
  id: string
  kind: ModelKind
  slug: string
  name: string
  company: string | null
  data: unknown
  verifiedAt: string | null
  createdAt: string
  updatedAt: string
}

export interface ModelVariantRecord {
  id: string
  modelId: string
  name: string
  quantization: string | null
  format: string | null
  params: string | null
  sizeBytes: number | null
  data: unknown
  position: number
  createdAt: string
  updatedAt: string
}

export interface TagRecord {
  id: string
  label: string
  kind: string
  createdAt: string
}

export interface TagWithPosition extends TagRecord {
  position: number
}

export interface ServiceRecord {
  id: string
  modelId: string
  name: string
  kind: string
  data: unknown
  position: number
  createdAt: string
  updatedAt: string
}

export interface PlanRecord {
  id: string
  serviceId: string
  modelId: string
  name: string
  kind: 'subscription' | 'api'
  priceText: string | null
  monthlyPrice: number | null
  currency: string | null
  apiInput: number | null
  apiOutput: number | null
  apiNote: string | null
  data: unknown
  position: number
  createdAt: string
  updatedAt: string
}

export interface SourceRecord {
  id: number
  url: string
  label: string
  kind: string
  createdAt: string
  updatedAt: string
}

export type ModelSourceRelation = 'editorial' | 'online_snapshot' | 'online_model'

export interface ModelSourceRecord {
  id: number
  url: string
  label: string
  kind: string
  relation: ModelSourceRelation
  position: number
}

export interface ArticleSourceRecord {
  id: number
  url: string
  label: string
  kind: string
  position: number
}

export interface ArticleRecord {
  slug: string
  title: string
  shortTitle: string
  description: string
  category: string | null
  section: string | null
  updated: string | null
  readingTime: number | null
  data: unknown
  createdAt: string
  updatedAt: string
}

export interface UserRecord {
  id: string
  displayName: string
  email: string | null
  emailVerified: boolean
  avatarUrl: string | null
  createdAt: string
  updatedAt: string
  lastLoginAt: string | null
}

export interface IdentityRecord {
  id: number
  userId: string
  provider: string
  subject: string
  issuer: string | null
  email: string | null
  emailVerified: boolean
  createdAt: string
  lastLoginAt: string | null
}

export interface SessionRecord {
  tokenHash: string
  userId: string
  createdAt: string
  expiresAt: string
  lastSeenAt: string | null
  userAgent: string | null
}

export interface SessionWithUser {
  session: SessionRecord
  user: UserRecord
}

export interface HardwareProfileRecord {
  id: string
  userId: string
  name: string
  data: unknown
  createdAt: string
  updatedAt: string
}

export interface AuthStateRecord {
  state: string
  nonce: string
  pkceVerifier: string
  provider: string
  redirectTo: string
  createdAt: string
  expiresAt: string
}

export interface IdentityClaims {
  provider: string
  subject: string
  issuer: string | null
  email: string | null
  emailVerified: boolean
  displayName: string | null
  avatarUrl: string | null
}

export interface IdentityLoginResult {
  user: UserRecord
  identity: IdentityRecord
  created: boolean
}

export interface CatalogAudit {
  models: number
  editorialModels: number
  onlineModels: number
  distinctModelIds: number
  articles: number
  tags: number
  modelTags: number
  sources: number
  modelSources: number
  articleSources: number
  services: number
  plans: number
  variants: number
  duplicateSlugs: number
  modelsWithoutTags: number
  modelsWithoutSources: number
  foreignKeyViolations: number
  integrityOk: boolean
}

type Row = Record<string, unknown>

function text(value: unknown): string {
  return value === null || value === undefined ? '' : String(value)
}

function nullableText(value: unknown): string | null {
  return value === null || value === undefined ? null : String(value)
}

function nullableNumber(value: unknown): number | null {
  return value === null || value === undefined ? null : Number(value)
}

function bool(value: unknown): boolean {
  return Number(value) === 1
}

function json(value: unknown, fallback: unknown = null): unknown {
  if (typeof value !== 'string') return fallback
  try {
    return JSON.parse(value) as unknown
  } catch {
    return fallback
  }
}

function nowIso(): string {
  return new Date().toISOString()
}

function mapModel(row: Row): ModelRecord {
  return {
    id: text(row.id),
    kind: row.kind === 'online' ? 'online' : 'editorial',
    slug: text(row.slug),
    name: text(row.name),
    company: nullableText(row.company),
    data: json(row.data, {}),
    verifiedAt: nullableText(row.verified_at),
    createdAt: text(row.created_at),
    updatedAt: text(row.updated_at),
  }
}

function mapVariant(row: Row): ModelVariantRecord {
  return {
    id: text(row.id),
    modelId: text(row.model_id),
    name: text(row.name),
    quantization: nullableText(row.quantization),
    format: nullableText(row.format),
    params: nullableText(row.params),
    sizeBytes: nullableNumber(row.size_bytes),
    data: json(row.data, {}),
    position: Number(row.position ?? 0),
    createdAt: text(row.created_at),
    updatedAt: text(row.updated_at),
  }
}

function mapTag(row: Row): TagRecord {
  return {
    id: text(row.id),
    label: text(row.label),
    kind: text(row.kind),
    createdAt: text(row.created_at),
  }
}

function mapService(row: Row): ServiceRecord {
  return {
    id: text(row.id),
    modelId: text(row.model_id),
    name: text(row.name),
    kind: text(row.kind),
    data: json(row.data, {}),
    position: Number(row.position ?? 0),
    createdAt: text(row.created_at),
    updatedAt: text(row.updated_at),
  }
}

function mapPlan(row: Row): PlanRecord {
  return {
    id: text(row.id),
    serviceId: text(row.service_id),
    modelId: text(row.model_id),
    name: text(row.name),
    kind: row.kind === 'api' ? 'api' : 'subscription',
    priceText: nullableText(row.price_text),
    monthlyPrice: nullableNumber(row.monthly_price),
    currency: nullableText(row.currency),
    apiInput: nullableNumber(row.api_input),
    apiOutput: nullableNumber(row.api_output),
    apiNote: nullableText(row.api_note),
    data: json(row.data, {}),
    position: Number(row.position ?? 0),
    createdAt: text(row.created_at),
    updatedAt: text(row.updated_at),
  }
}

function mapSource(row: Row): SourceRecord {
  return {
    id: Number(row.id),
    url: text(row.url),
    label: text(row.label),
    kind: text(row.kind),
    createdAt: text(row.created_at),
    updatedAt: text(row.updated_at),
  }
}

function mapArticle(row: Row): ArticleRecord {
  return {
    slug: text(row.slug),
    title: text(row.title),
    shortTitle: text(row.short_title),
    description: text(row.description),
    category: nullableText(row.category),
    section: nullableText(row.section),
    updated: nullableText(row.updated),
    readingTime: nullableNumber(row.reading_time),
    data: json(row.data, {}),
    createdAt: text(row.created_at),
    updatedAt: text(row.updated_at),
  }
}

function mapUser(row: Row): UserRecord {
  return {
    id: text(row.id),
    displayName: text(row.display_name),
    email: nullableText(row.email),
    emailVerified: bool(row.email_verified),
    avatarUrl: nullableText(row.avatar_url),
    createdAt: text(row.created_at),
    updatedAt: text(row.updated_at),
    lastLoginAt: nullableText(row.last_login_at),
  }
}

function mapIdentity(row: Row): IdentityRecord {
  return {
    id: Number(row.id),
    userId: text(row.user_id),
    provider: text(row.provider),
    subject: text(row.subject),
    issuer: nullableText(row.issuer),
    email: nullableText(row.email),
    emailVerified: bool(row.email_verified),
    createdAt: text(row.created_at),
    lastLoginAt: nullableText(row.last_login_at),
  }
}

function mapSession(row: Row): SessionRecord {
  return {
    tokenHash: text(row.token_hash),
    userId: text(row.user_id),
    createdAt: text(row.created_at),
    expiresAt: text(row.expires_at),
    lastSeenAt: nullableText(row.last_seen_at),
    userAgent: nullableText(row.user_agent),
  }
}

function mapHardwareProfile(row: Row): HardwareProfileRecord {
  return {
    id: text(row.id),
    userId: text(row.user_id),
    name: text(row.name),
    data: json(row.data, {}),
    createdAt: text(row.created_at),
    updatedAt: text(row.updated_at),
  }
}

function mapAuthState(row: Row): AuthStateRecord {
  return {
    state: text(row.state),
    nonce: text(row.nonce),
    pkceVerifier: text(row.pkce_verifier),
    provider: text(row.provider),
    redirectTo: text(row.redirect_to),
    createdAt: text(row.created_at),
    expiresAt: text(row.expires_at),
  }
}

export interface CatalogRepository {
  countModels(kind?: ModelKind): number
  listModels(options?: { kind?: ModelKind; limit?: number; offset?: number }): ModelRecord[]
  getModel(id: string): ModelRecord | null
  getModelBySlug(slug: string): ModelRecord | null
  getModelsByIds(ids: string[]): ModelRecord[]
  listExistingModelIds(ids: string[]): string[]
  listModelVariants(modelId: string): ModelVariantRecord[]
  getModelVariant(id: string): ModelVariantRecord | null
  listTags(): TagRecord[]
  getTag(id: string): TagRecord | null
  getModelTags(modelId: string): TagWithPosition[]
  listModelsByTag(tagId: string): ModelRecord[]
  listSources(): SourceRecord[]
  getSource(id: number): SourceRecord | null
  getModelSources(modelId: string): ModelSourceRecord[]
  listServices(modelId?: string): ServiceRecord[]
  getService(id: string): ServiceRecord | null
  listPlans(modelId?: string): PlanRecord[]
  listPlansForService(serviceId: string): PlanRecord[]
  getPlan(id: string): PlanRecord | null
  listArticles(options?: { section?: string; category?: string }): ArticleRecord[]
  getArticle(slug: string): ArticleRecord | null
  getArticleSources(slug: string): ArticleSourceRecord[]
  audit(): CatalogAudit
}

export interface UserRepository {
  getUser(id: string): UserRecord | null
  getUserByEmail(email: string): UserRecord[]
  findIdentity(provider: string, subject: string): IdentityRecord | null
  getIdentity(id: number): IdentityRecord | null
  listIdentitiesForUser(userId: string): IdentityRecord[]
  countUsers(): number
  /** Находит пользователя по (provider, subject) или создаёт нового; email не объединяет аккаунты. */
  findOrCreateUserFromIdentity(claims: IdentityClaims, now?: string): IdentityLoginResult
}

export interface SessionRepository {
  createSession(input: { tokenHash: string; userId: string; expiresAt: string; createdAt?: string; userAgent?: string | null }): SessionRecord
  getSession(tokenHash: string): SessionRecord | null
  /** Возвращает сессию и пользователя; истёкшую сессию удаляет. */
  getSessionWithUser(tokenHash: string, now?: string): SessionWithUser | null
  deleteSession(tokenHash: string): boolean
  deleteSessionsForUser(userId: string): number
  deleteExpiredSessions(now?: string): number
  countSessions(userId: string): number
  listSessions(userId: string): SessionRecord[]
}

export interface FavoritesRepository {
  listFavoriteIds(userId: string): string[]
  replaceFavorites(userId: string, modelIds: string[], now?: string): string[]
  addFavorite(userId: string, modelId: string, now?: string): string[]
  removeFavorite(userId: string, modelId: string): string[]
  countFavorites(userId: string): number
}

export interface HardwareProfileRepository {
  listProfiles(userId: string): HardwareProfileRecord[]
  /** Профиль только владельца; чужой id возвращает null. */
  getProfile(userId: string, id: string): HardwareProfileRecord | null
  countProfiles(userId: string): number
  createProfile(input: { userId: string; name: string; data: unknown; now?: string }): HardwareProfileRecord
  updateProfile(userId: string, id: string, patch: { name?: string; data?: unknown }, now?: string): HardwareProfileRecord | null
  deleteProfile(userId: string, id: string): boolean
}

export interface AuthStateRepository {
  createAuthState(input: Omit<AuthStateRecord, 'createdAt'> & { createdAt?: string }): AuthStateRecord
  /** Атомарно читает и удаляет состояние (одноразовое); истёкшее возвращает как null. */
  consumeAuthState(state: string, now?: string): AuthStateRecord | null
  deleteExpiredAuthStates(now?: string): number
  countAuthStates(): number
}

export interface Repositories {
  db: DatabaseSync
  catalog: CatalogRepository
  users: UserRepository
  sessions: SessionRepository
  favorites: FavoritesRepository
  hardwareProfiles: HardwareProfileRepository
  authStates: AuthStateRepository
}

const MAX_SQL_VARIABLES = 100

export function createRepositories(db: DatabaseSync): Repositories {
  const catalog: CatalogRepository = {
    countModels(kind) {
      const row = kind
        ? db.prepare('SELECT COUNT(*) AS total FROM models WHERE kind = ?').get(kind) as Row | undefined
        : db.prepare('SELECT COUNT(*) AS total FROM models').get() as Row | undefined
      return Number(row?.total ?? 0)
    },
    listModels(options = {}) {
      const limit = Math.max(1, Math.min(1000, Math.floor(options.limit ?? 1000)))
      const offset = Math.max(0, Math.floor(options.offset ?? 0))
      const rows = options.kind
        ? db.prepare('SELECT * FROM models WHERE kind = ? ORDER BY name COLLATE NOCASE, id LIMIT ? OFFSET ?').all(options.kind, limit, offset)
        : db.prepare('SELECT * FROM models ORDER BY name COLLATE NOCASE, id LIMIT ? OFFSET ?').all(limit, offset)
      return (rows as Row[]).map(mapModel)
    },
    getModel(id) {
      const row = db.prepare('SELECT * FROM models WHERE id = ?').get(id) as Row | undefined
      return row ? mapModel(row) : null
    },
    getModelBySlug(slug) {
      const row = db.prepare('SELECT * FROM models WHERE slug = ?').get(slug) as Row | undefined
      return row ? mapModel(row) : null
    },
    getModelsByIds(ids) {
      const found = this.listExistingModelIds(ids)
      if (!found.length) return []
      return found.map(id => this.getModel(id)).filter((item): item is ModelRecord => item !== null)
    },
    listExistingModelIds(ids) {
      const unique = [...new Set(ids)]
      const existing: string[] = []
      for (let offset = 0; offset < unique.length; offset += MAX_SQL_VARIABLES) {
        const chunk = unique.slice(offset, offset + MAX_SQL_VARIABLES)
        const placeholders = chunk.map(() => '?').join(', ')
        const rows = db.prepare(`SELECT id FROM models WHERE id IN (${placeholders})`).all(...chunk) as Row[]
        existing.push(...rows.map(row => text(row.id)))
      }
      const found = new Set(existing)
      return unique.filter(id => found.has(id))
    },
    listModelVariants(modelId) {
      const rows = db.prepare('SELECT * FROM model_variants WHERE model_id = ? ORDER BY position, name').all(modelId) as Row[]
      return rows.map(mapVariant)
    },
    getModelVariant(id) {
      const row = db.prepare('SELECT * FROM model_variants WHERE id = ?').get(id) as Row | undefined
      return row ? mapVariant(row) : null
    },
    listTags() {
      const rows = db.prepare('SELECT * FROM tags ORDER BY kind, label, id').all() as Row[]
      return rows.map(mapTag)
    },
    getTag(id) {
      const row = db.prepare('SELECT * FROM tags WHERE id = ?').get(id) as Row | undefined
      return row ? mapTag(row) : null
    },
    getModelTags(modelId) {
      const rows = db.prepare(`
        SELECT t.*, mt.position AS position
        FROM model_tags mt JOIN tags t ON t.id = mt.tag_id
        WHERE mt.model_id = ? ORDER BY mt.position, t.id
      `).all(modelId) as Row[]
      return rows.map(row => ({ ...mapTag(row), position: Number(row.position ?? 0) }))
    },
    listModelsByTag(tagId) {
      const rows = db.prepare(`
        SELECT m.* FROM model_tags mt JOIN models m ON m.id = mt.model_id
        WHERE mt.tag_id = ? ORDER BY m.kind, m.name COLLATE NOCASE, m.id
      `).all(tagId) as Row[]
      return rows.map(mapModel)
    },
    listSources() {
      const rows = db.prepare('SELECT * FROM sources ORDER BY id').all() as Row[]
      return rows.map(mapSource)
    },
    getSource(id) {
      const row = db.prepare('SELECT * FROM sources WHERE id = ?').get(id) as Row | undefined
      return row ? mapSource(row) : null
    },
    getModelSources(modelId) {
      const rows = db.prepare(`
        SELECT s.*, ms.relation AS relation, ms.position AS position
        FROM model_sources ms JOIN sources s ON s.id = ms.source_id
        WHERE ms.model_id = ? ORDER BY ms.position, s.id
      `).all(modelId) as Row[]
      return rows.map(row => ({
        id: Number(row.id),
        url: text(row.url),
        label: text(row.label),
        kind: text(row.kind),
        relation: text(row.relation) as ModelSourceRelation,
        position: Number(row.position ?? 0),
      }))
    },
    listServices(modelId) {
      const rows = modelId
        ? db.prepare('SELECT * FROM services WHERE model_id = ? ORDER BY position, id').all(modelId) as Row[]
        : db.prepare('SELECT * FROM services ORDER BY model_id, position, id').all() as Row[]
      return rows.map(mapService)
    },
    getService(id) {
      const row = db.prepare('SELECT * FROM services WHERE id = ?').get(id) as Row | undefined
      return row ? mapService(row) : null
    },
    listPlans(modelId) {
      const rows = modelId
        ? db.prepare('SELECT * FROM plans WHERE model_id = ? ORDER BY position, id').all(modelId) as Row[]
        : db.prepare('SELECT * FROM plans ORDER BY model_id, position, id').all() as Row[]
      return rows.map(mapPlan)
    },
    listPlansForService(serviceId) {
      const rows = db.prepare('SELECT * FROM plans WHERE service_id = ? ORDER BY position, id').all(serviceId) as Row[]
      return rows.map(mapPlan)
    },
    getPlan(id) {
      const row = db.prepare('SELECT * FROM plans WHERE id = ?').get(id) as Row | undefined
      return row ? mapPlan(row) : null
    },
    listArticles(options = {}) {
      const conditions: string[] = []
      const params: string[] = []
      if (options.section) {
        conditions.push('section = ?')
        params.push(options.section)
      }
      if (options.category) {
        conditions.push('category = ?')
        params.push(options.category)
      }
      const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : ''
      const rows = db.prepare(`SELECT * FROM articles ${where} ORDER BY slug`).all(...params) as Row[]
      return rows.map(mapArticle)
    },
    getArticle(slug) {
      const row = db.prepare('SELECT * FROM articles WHERE slug = ?').get(slug) as Row | undefined
      return row ? mapArticle(row) : null
    },
    getArticleSources(slug) {
      const rows = db.prepare(`
        SELECT s.*, a.position AS position
        FROM article_sources a JOIN sources s ON s.id = a.source_id
        WHERE a.article_slug = ? ORDER BY a.position, s.id
      `).all(slug) as Row[]
      return rows.map(row => ({
        id: Number(row.id),
        url: text(row.url),
        label: text(row.label),
        kind: text(row.kind),
        position: Number(row.position ?? 0),
      }))
    },
    audit() {
      const count = (sql: string): number => Number((db.prepare(sql).get() as Row | undefined)?.total ?? 0)
      const models = count('SELECT COUNT(*) AS total FROM models')
      const editorialModels = count("SELECT COUNT(*) AS total FROM models WHERE kind = 'editorial'")
      const onlineModels = count("SELECT COUNT(*) AS total FROM models WHERE kind = 'online'")
      const distinctModelIds = count('SELECT COUNT(DISTINCT id) AS total FROM models')
      const duplicateSlugs = Number((db.prepare('SELECT COUNT(*) AS total FROM (SELECT slug FROM models GROUP BY slug HAVING COUNT(*) > 1)').get() as Row | undefined)?.total ?? 0)
      const modelsWithoutTags = count('SELECT COUNT(*) AS total FROM models m WHERE NOT EXISTS (SELECT 1 FROM model_tags mt WHERE mt.model_id = m.id)')
      const modelsWithoutSources = count('SELECT COUNT(*) AS total FROM models m WHERE NOT EXISTS (SELECT 1 FROM model_sources ms WHERE ms.model_id = m.id)')
      const foreignKeyViolations = (db.prepare('PRAGMA foreign_key_check').all() as Row[]).length
      const audit: CatalogAudit = {
        models,
        editorialModels,
        onlineModels,
        distinctModelIds,
        articles: count('SELECT COUNT(*) AS total FROM articles'),
        tags: count('SELECT COUNT(*) AS total FROM tags'),
        modelTags: count('SELECT COUNT(*) AS total FROM model_tags'),
        sources: count('SELECT COUNT(*) AS total FROM sources'),
        modelSources: count('SELECT COUNT(*) AS total FROM model_sources'),
        articleSources: count('SELECT COUNT(*) AS total FROM article_sources'),
        services: count('SELECT COUNT(*) AS total FROM services'),
        plans: count('SELECT COUNT(*) AS total FROM plans'),
        variants: count('SELECT COUNT(*) AS total FROM model_variants'),
        duplicateSlugs,
        modelsWithoutTags,
        modelsWithoutSources,
        foreignKeyViolations,
        integrityOk: false,
      }
      audit.integrityOk =
        audit.duplicateSlugs === 0 &&
        audit.modelsWithoutTags === 0 &&
        audit.modelsWithoutSources === 0 &&
        audit.foreignKeyViolations === 0 &&
        audit.distinctModelIds === audit.models
      return audit
    },
  }

  const users: UserRepository = {
    getUser(id) {
      const row = db.prepare('SELECT * FROM users WHERE id = ?').get(id) as Row | undefined
      return row ? mapUser(row) : null
    },
    getUserByEmail(email) {
      const rows = db.prepare('SELECT * FROM users WHERE lower(email) = lower(?) ORDER BY created_at, id').all(email) as Row[]
      return rows.map(mapUser)
    },
    findIdentity(provider, subject) {
      const row = db.prepare('SELECT * FROM external_identities WHERE provider = ? AND subject = ?').get(provider, subject) as Row | undefined
      return row ? mapIdentity(row) : null
    },
    getIdentity(id) {
      const row = db.prepare('SELECT * FROM external_identities WHERE id = ?').get(id) as Row | undefined
      return row ? mapIdentity(row) : null
    },
    listIdentitiesForUser(userId) {
      const rows = db.prepare('SELECT * FROM external_identities WHERE user_id = ? ORDER BY id').all(userId) as Row[]
      return rows.map(mapIdentity)
    },
    countUsers() {
      return Number((db.prepare('SELECT COUNT(*) AS total FROM users').get() as Row | undefined)?.total ?? 0)
    },
    findOrCreateUserFromIdentity(claims, now = nowIso()) {
      const provider = claims.provider
      const subject = claims.subject
      if (!provider || !subject) throw new Error('Для входа нужны provider и subject')
      return withTransaction(db, () => {
        const identityRow = db.prepare('SELECT * FROM external_identities WHERE provider = ? AND subject = ?').get(provider, subject) as Row | undefined
        if (identityRow) {
          const identity = mapIdentity(identityRow)
          const userRow = db.prepare('SELECT * FROM users WHERE id = ?').get(identity.userId) as Row | undefined
          if (!userRow) throw new Error('Внешняя идентичность ссылается на отсутствующего пользователя')
          const current = mapUser(userRow)
          const nextDisplayName = claims.displayName?.trim() || current.displayName
          const nextEmail = claims.email !== null ? claims.email : current.email
          const nextEmailVerified = claims.email !== null ? (claims.emailVerified ? 1 : 0) : (current.emailVerified ? 1 : 0)
          const nextAvatar = claims.avatarUrl ?? current.avatarUrl
          db.prepare(`
            UPDATE users SET display_name = ?, email = ?, email_verified = ?, avatar_url = ?, updated_at = ?, last_login_at = ?
            WHERE id = ?
          `).run(nextDisplayName, nextEmail, nextEmailVerified, nextAvatar, now, now, current.id)
          db.prepare(`
            UPDATE external_identities SET issuer = ?, email = ?, email_verified = ?, last_login_at = ?
            WHERE id = ?
          `).run(
            claims.issuer ?? identity.issuer,
            claims.email !== null ? claims.email : identity.email,
            claims.email !== null ? (claims.emailVerified ? 1 : 0) : (identity.emailVerified ? 1 : 0),
            now,
            identity.id,
          )
          const updatedUser = mapUser(db.prepare('SELECT * FROM users WHERE id = ?').get(current.id) as Row)
          const updatedIdentity = mapIdentity(db.prepare('SELECT * FROM external_identities WHERE id = ?').get(identity.id) as Row)
          return { user: updatedUser, identity: updatedIdentity, created: false }
        }

        // Автоматического объединения по email нет: новый (provider, subject) всегда
        // получает отдельного пользователя, даже если такой email уже встречался.
        const userId = randomUUID()
        const displayName = claims.displayName?.trim() || claims.email?.split('@')[0]?.trim() || 'Пользователь'
        const email = claims.email
        const emailVerified = email !== null && claims.emailVerified ? 1 : 0
        db.prepare(`
          INSERT INTO users (id, display_name, email, email_verified, avatar_url, created_at, updated_at, last_login_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `).run(userId, displayName, email, emailVerified, claims.avatarUrl, now, now, now)
        const insert = db.prepare(`
          INSERT INTO external_identities (user_id, provider, subject, issuer, email, email_verified, created_at, last_login_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `).run(userId, provider, subject, claims.issuer, email, emailVerified, now, now)
        const identityId = Number(insert.lastInsertRowid)
        const user = mapUser(db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as Row)
        const identity = mapIdentity(db.prepare('SELECT * FROM external_identities WHERE id = ?').get(identityId) as Row)
        return { user, identity, created: true }
      })
    },
  }

  const sessions: SessionRepository = {
    createSession(input) {
      const createdAt = input.createdAt ?? nowIso()
      db.prepare(`
        INSERT INTO sessions (token_hash, user_id, created_at, expires_at, last_seen_at, user_agent)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(input.tokenHash, input.userId, createdAt, input.expiresAt, createdAt, input.userAgent ?? null)
      const row = db.prepare('SELECT * FROM sessions WHERE token_hash = ?').get(input.tokenHash) as Row
      return mapSession(row)
    },
    getSession(tokenHash) {
      const row = db.prepare('SELECT * FROM sessions WHERE token_hash = ?').get(tokenHash) as Row | undefined
      return row ? mapSession(row) : null
    },
    getSessionWithUser(tokenHash, now = nowIso()) {
      const row = db.prepare('SELECT * FROM sessions WHERE token_hash = ?').get(tokenHash) as Row | undefined
      if (!row) return null
      const session = mapSession(row)
      if (Date.parse(session.expiresAt) <= Date.parse(now)) {
        db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash)
        return null
      }
      const userRow = db.prepare('SELECT * FROM users WHERE id = ?').get(session.userId) as Row | undefined
      if (!userRow) {
        db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash)
        return null
      }
      const lastSeen = session.lastSeenAt ? Date.parse(session.lastSeenAt) : 0
      if (!Number.isFinite(lastSeen) || Date.parse(now) - lastSeen > 5 * 60 * 1000) {
        db.prepare('UPDATE sessions SET last_seen_at = ? WHERE token_hash = ?').run(now, tokenHash)
        session.lastSeenAt = now
      }
      return { session, user: mapUser(userRow) }
    },
    deleteSession(tokenHash) {
      const result = db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash)
      return Number(result.changes) > 0
    },
    deleteSessionsForUser(userId) {
      return Number(db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId).changes)
    },
    deleteExpiredSessions(now = nowIso()) {
      return Number(db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(now).changes)
    },
    countSessions(userId) {
      return Number((db.prepare('SELECT COUNT(*) AS total FROM sessions WHERE user_id = ?').get(userId) as Row | undefined)?.total ?? 0)
    },
    listSessions(userId) {
      const rows = db.prepare('SELECT * FROM sessions WHERE user_id = ? ORDER BY created_at, token_hash').all(userId) as Row[]
      return rows.map(mapSession)
    },
  }

  const favorites: FavoritesRepository = {
    listFavoriteIds(userId) {
      const rows = db.prepare('SELECT model_id FROM favorites WHERE user_id = ? ORDER BY position, created_at, model_id').all(userId) as Row[]
      return rows.map(row => text(row.model_id))
    },
    replaceFavorites(userId, modelIds, now = nowIso()) {
      const unique = [...new Set(modelIds)]
      return withTransaction(db, () => {
        db.prepare('DELETE FROM favorites WHERE user_id = ?').run(userId)
        const insert = db.prepare('INSERT INTO favorites (user_id, model_id, created_at, position) VALUES (?, ?, ?, ?)')
        unique.forEach((modelId, position) => insert.run(userId, modelId, now, position))
        return unique
      })
    },
    addFavorite(userId, modelId, now = nowIso()) {
      return withTransaction(db, () => {
        const existing = db.prepare('SELECT 1 AS found FROM favorites WHERE user_id = ? AND model_id = ?').get(userId, modelId) as Row | undefined
        if (!existing) {
          const next = db.prepare('SELECT COALESCE(MAX(position), -1) + 1 AS next FROM favorites WHERE user_id = ?').get(userId) as Row | undefined
          db.prepare('INSERT INTO favorites (user_id, model_id, created_at, position) VALUES (?, ?, ?, ?)').run(userId, modelId, now, Number(next?.next ?? 0))
        }
        return this.listFavoriteIds(userId)
      })
    },
    removeFavorite(userId, modelId) {
      return withTransaction(db, () => {
        db.prepare('DELETE FROM favorites WHERE user_id = ? AND model_id = ?').run(userId, modelId)
        return this.listFavoriteIds(userId)
      })
    },
    countFavorites(userId) {
      return Number((db.prepare('SELECT COUNT(*) AS total FROM favorites WHERE user_id = ?').get(userId) as Row | undefined)?.total ?? 0)
    },
  }

  const hardwareProfiles: HardwareProfileRepository = {
    listProfiles(userId) {
      const rows = db.prepare('SELECT * FROM hardware_profiles WHERE user_id = ? ORDER BY updated_at DESC, created_at DESC, id').all(userId) as Row[]
      return rows.map(mapHardwareProfile)
    },
    getProfile(userId, id) {
      const row = db.prepare('SELECT * FROM hardware_profiles WHERE id = ? AND user_id = ?').get(id, userId) as Row | undefined
      return row ? mapHardwareProfile(row) : null
    },
    countProfiles(userId) {
      return Number((db.prepare('SELECT COUNT(*) AS total FROM hardware_profiles WHERE user_id = ?').get(userId) as Row | undefined)?.total ?? 0)
    },
    createProfile(input) {
      const now = input.now ?? nowIso()
      const id = randomUUID()
      db.prepare(`
        INSERT INTO hardware_profiles (id, user_id, name, data, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(id, input.userId, input.name, JSON.stringify(input.data ?? {}), now, now)
      const row = db.prepare('SELECT * FROM hardware_profiles WHERE id = ? AND user_id = ?').get(id, input.userId) as Row
      return mapHardwareProfile(row)
    },
    updateProfile(userId, id, patch, now = nowIso()) {
      return withTransaction(db, () => {
        const current = db.prepare('SELECT * FROM hardware_profiles WHERE id = ? AND user_id = ?').get(id, userId) as Row | undefined
        if (!current) return null
        const name = patch.name !== undefined ? patch.name : text(current.name)
        const data = patch.data !== undefined ? JSON.stringify(patch.data ?? {}) : text(current.data)
        db.prepare('UPDATE hardware_profiles SET name = ?, data = ?, updated_at = ? WHERE id = ? AND user_id = ?').run(name, data, now, id, userId)
        return mapHardwareProfile(db.prepare('SELECT * FROM hardware_profiles WHERE id = ? AND user_id = ?').get(id, userId) as Row)
      })
    },
    deleteProfile(userId, id) {
      const result = db.prepare('DELETE FROM hardware_profiles WHERE id = ? AND user_id = ?').run(id, userId)
      return Number(result.changes) > 0
    },
  }

  const authStates: AuthStateRepository = {
    createAuthState(input) {
      const createdAt = input.createdAt ?? nowIso()
      db.prepare(`
        INSERT INTO auth_states (state, nonce, pkce_verifier, provider, redirect_to, created_at, expires_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(input.state, input.nonce, input.pkceVerifier, input.provider, input.redirectTo, createdAt, input.expiresAt)
      return { ...input, createdAt }
    },
    consumeAuthState(state, now = nowIso()) {
      return withTransaction(db, () => {
        const row = db.prepare('SELECT * FROM auth_states WHERE state = ?').get(state) as Row | undefined
        if (!row) return null
        db.prepare('DELETE FROM auth_states WHERE state = ?').run(state)
        const record = mapAuthState(row)
        if (Date.parse(record.expiresAt) <= Date.parse(now)) return null
        return record
      })
    },
    deleteExpiredAuthStates(now = nowIso()) {
      return Number(db.prepare('DELETE FROM auth_states WHERE expires_at <= ?').run(now).changes)
    },
    countAuthStates() {
      return Number((db.prepare('SELECT COUNT(*) AS total FROM auth_states').get() as Row | undefined)?.total ?? 0)
    },
  }

  return { db, catalog, users, sessions, favorites, hardwareProfiles, authStates }
}
