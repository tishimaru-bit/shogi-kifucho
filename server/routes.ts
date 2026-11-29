import { randomBytes } from 'node:crypto'
import { iso, isoOrNull, sql } from './db.ts'
import { hashPassword, verifyPassword } from './password.ts'
import { parseKifuInput } from './kifuInput.ts'
import { clearSessionCookie, createSession, readSession, sessionCookie } from './session.ts'

const perPage = 20
const maxPasswordLength = 128
const maxAttemptsPerEmail = 8
const maxAttemptsPerIp = 30
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const viewTokenPattern = /^[A-Za-z0-9_-]{43}$/
const unknownUserHash = hashPassword('kifu-manager-unknown-user')

export interface Result {
  status: number
  body: unknown
  setCookie?: string
}

interface KifuRow {
  id: string
  title: string
  sente: string
  gote: string
  event: string
  played_at: unknown
  move_count: number
  kif?: string
  owner: string
  created: unknown
  updated: unknown
}

export async function login(method: string, body: unknown, ip: string): Promise<Result> {
  if (method !== 'POST') return methodNotAllowed()
  const email = emailOf(body)
  const password = typeof (body as { password?: unknown } | null)?.password === 'string' ? (body as { password: string }).password : ''
  if (!email || !password) return { status: 400, body: { message: 'メールアドレスとパスワードを入力してください。' } }
  if (password.length > maxPasswordLength) return { status: 400, body: { message: 'パスワードは128文字以内にしてください。' } }

  const address = ip.trim().slice(0, 64) || 'unknown'
  const db = sql()
  const counts = await db`
    SELECT
      (SELECT count(*) FROM login_attempts WHERE email = ${email} AND created > now() - interval '15 minutes') AS by_email,
      (SELECT count(*) FROM login_attempts WHERE ip = ${address} AND created > now() - interval '15 minutes') AS by_ip
  `
  const byEmail = Number((counts[0] as { by_email: number }).by_email)
  const byIp = Number((counts[0] as { by_ip: number }).by_ip)
  if (byEmail >= maxAttemptsPerEmail || byIp >= maxAttemptsPerIp) {
    return { status: 429, body: { message: '試行回数が多すぎます。しばらくしてからもう一度お試しください。' } }
  }

  const rows = await db`SELECT id, password_hash FROM users WHERE email = ${email} LIMIT 1`
  const user = rows[0] as { id: string; password_hash: string } | undefined
  const hash = user?.password_hash ?? (await unknownUserHash)
  const matched = await verifyPassword(password, hash)
  if (!user || !matched) {
    await db`INSERT INTO login_attempts (email, ip) VALUES (${email}, ${address})`
    return { status: 401, body: { message: 'メールアドレスまたはパスワードが正しくありません。' } }
  }
  await db`DELETE FROM login_attempts WHERE email = ${email}`
  const created = await db`
    INSERT INTO sessions (user_id, expires)
    VALUES (${user.id}, now() + interval '14 days')
    RETURNING id
  `
  const sid = (created[0] as { id: string }).id
  return { status: 200, body: { id: user.id, email }, setCookie: sessionCookie(createSession(user.id, sid)) }
}

export async function register(method: string, body: unknown, ip: string): Promise<Result> {
  if (method !== 'POST') return methodNotAllowed()
  const email = emailOf(body)
  const password = stringField(body, 'password')
  const confirm = stringField(body, 'confirm')
  if (!email || !password || !confirm) return { status: 400, body: { message: 'メールアドレスとパスワードを入力してください。' } }
  if (!email.includes('@')) return { status: 400, body: { message: 'メールアドレスの形式が正しくありません。' } }
  if (password.length < 8 || password.length > maxPasswordLength) {
    return { status: 400, body: { message: 'パスワードは8文字以上128文字以下にしてください。' } }
  }
  if (password !== confirm) return { status: 400, body: { message: 'パスワードが一致しません。' } }

  const address = ip.trim().slice(0, 64) || 'unknown'
  const db = sql()
  const counts = await db`
    SELECT
      (SELECT count(*) FROM login_attempts WHERE email = ${email} AND created > now() - interval '15 minutes') AS by_email,
      (SELECT count(*) FROM login_attempts WHERE ip = ${address} AND created > now() - interval '15 minutes') AS by_ip
  `
  const byEmail = Number((counts[0] as { by_email: number }).by_email)
  const byIp = Number((counts[0] as { by_ip: number }).by_ip)
  if (byEmail >= maxAttemptsPerEmail || byIp >= maxAttemptsPerIp) {
    return { status: 429, body: { message: '試行回数が多すぎます。しばらくしてからもう一度お試しください。' } }
  }

  const existing = await db`SELECT id FROM users WHERE email = ${email} LIMIT 1`
  if (existing.length > 0) {
    await db`INSERT INTO login_attempts (email, ip) VALUES (${email}, ${address})`
    return { status: 400, body: { message: 'このメールアドレスは使えません。' } }
  }

  const passwordHash = await hashPassword(password)
  let user: { id: string; email: string }
  try {
    const rows = await db`
      INSERT INTO users (email, password_hash)
      VALUES (${email}, ${passwordHash})
      RETURNING id, email
    `
    user = rows[0] as { id: string; email: string }
  } catch (err) {
    const code = errorCode(err)
    if (code === '23505') {
      console.error('利用者登録が重複しました。', code)
      await db`INSERT INTO login_attempts (email, ip) VALUES (${email}, ${address})`
      return { status: 400, body: { message: 'このメールアドレスは使えません。' } }
    }
    console.error('利用者登録に失敗しました。', code)
    return { status: 500, body: { message: 'サーバでエラーが発生しました。' } }
  }

  await db`DELETE FROM login_attempts WHERE email = ${email}`
  const created = await db`
    INSERT INTO sessions (user_id, expires)
    VALUES (${user.id}, now() + interval '14 days')
    RETURNING id
  `
  const sid = (created[0] as { id: string }).id
  return { status: 200, body: { id: user.id, email: user.email }, setCookie: sessionCookie(createSession(user.id, sid)) }
}

export async function changePassword(method: string, body: unknown, ip: string, cookie: string | undefined): Promise<Result> {
  if (method !== 'POST') return methodNotAllowed()
  const email = emailOf(body)
  const currentPassword = stringField(body, 'currentPassword')
  const password = stringField(body, 'password')
  const confirm = stringField(body, 'confirm')
  if (!email || !currentPassword || !password || !confirm) {
    return { status: 400, body: { message: 'メールアドレスとパスワードを入力してください。' } }
  }
  if (currentPassword.length > maxPasswordLength) return { status: 400, body: { message: 'パスワードは128文字以内にしてください。' } }
  if (password.length < 8 || password.length > maxPasswordLength) {
    return { status: 400, body: { message: 'パスワードは8文字以上128文字以下にしてください。' } }
  }
  if (password !== confirm) return { status: 400, body: { message: '新しいパスワードが一致しません。' } }

  const address = ip.trim().slice(0, 64) || 'unknown'
  const db = sql()
  const counts = await db`
    SELECT
      (SELECT count(*) FROM login_attempts WHERE email = ${email} AND created > now() - interval '15 minutes') AS by_email,
      (SELECT count(*) FROM login_attempts WHERE ip = ${address} AND created > now() - interval '15 minutes') AS by_ip
  `
  const byEmail = Number((counts[0] as { by_email: number }).by_email)
  const byIp = Number((counts[0] as { by_ip: number }).by_ip)
  if (byEmail >= maxAttemptsPerEmail || byIp >= maxAttemptsPerIp) {
    return { status: 429, body: { message: '試行回数が多すぎます。しばらくしてからもう一度お試しください。' } }
  }

  const rows = await db`SELECT id, password_hash FROM users WHERE email = ${email} LIMIT 1`
  const user = rows[0] as { id: string; password_hash: string } | undefined
  const hash = user?.password_hash ?? (await unknownUserHash)
  const matched = await verifyPassword(currentPassword, hash)
  if (!user || !matched) {
    await db`INSERT INTO login_attempts (email, ip) VALUES (${email}, ${address})`
    return { status: 401, body: { message: 'メールアドレスまたはパスワードが正しくありません。' } }
  }
  if (password === currentPassword) {
    return { status: 400, body: { message: '現在のパスワードと違うパスワードにしてください。' } }
  }

  const passwordHash = await hashPassword(password)
  try {
    await db`
      WITH updated AS (
        UPDATE users SET password_hash = ${passwordHash} WHERE id = ${user.id} RETURNING id
      ),
      cleared AS (
        DELETE FROM sessions WHERE user_id IN (SELECT id FROM updated)
      )
      DELETE FROM login_attempts WHERE email = ${email}
    `
  } catch (err) {
    console.error('パスワード変更に失敗しました。', errorCode(err))
    return { status: 500, body: { message: 'サーバでエラーが発生しました。' } }
  }

  const session = readSession(cookie)
  return {
    status: 200,
    body: { message: 'パスワードを変更しました。新しいパスワードでログインしてください。' },
    setCookie: session?.sub === user.id ? clearSessionCookie() : undefined,
  }
}

export async function logout(method: string, cookie: string | undefined): Promise<Result> {
  if (method !== 'POST') return methodNotAllowed()
  const session = readSession(cookie)
  if (session && uuidPattern.test(session.sid)) await sql()`DELETE FROM sessions WHERE id = ${session.sid}`
  return { status: 200, body: {}, setCookie: clearSessionCookie() }
}

export async function me(method: string, cookie: string | undefined): Promise<Result> {
  if (method !== 'GET') return methodNotAllowed()
  const userId = await userIdOf(cookie)
  if (!userId) return { status: 200, body: { user: null } }
  const db = sql()
  const rows = await db`SELECT id, email FROM users WHERE id = ${userId} LIMIT 1`
  const user = rows[0] as { id: string; email: string } | undefined
  return { status: 200, body: { user: user ?? null } }
}

export async function listKifus(method: string, searchParams: URLSearchParams, cookie: string | undefined): Promise<Result> {
  if (method !== 'GET') return methodNotAllowed()
  const userId = await userIdOf(cookie)
  if (!userId) return unauthorized()
  const q = (searchParams.get('q') ?? '').trim()
  const page = Math.max(1, Number(searchParams.get('page')) || 1)
  const db = sql()
  const countRows = q
    ? await db`SELECT count(*) AS count FROM kifus WHERE owner = ${userId} AND (strpos(lower(title), lower(${q})) > 0 OR strpos(lower(sente), lower(${q})) > 0 OR strpos(lower(gote), lower(${q})) > 0)`
    : await db`SELECT count(*) AS count FROM kifus WHERE owner = ${userId}`
  const totalItems = Number((countRows[0] as { count: number }).count)
  const offset = (page - 1) * perPage
  const rows = q
    ? await db`SELECT id, title, sente, gote, event, played_at, move_count, owner, created, updated FROM kifus WHERE owner = ${userId} AND (strpos(lower(title), lower(${q})) > 0 OR strpos(lower(sente), lower(${q})) > 0 OR strpos(lower(gote), lower(${q})) > 0) ORDER BY updated DESC LIMIT ${perPage} OFFSET ${offset}`
    : await db`SELECT id, title, sente, gote, event, played_at, move_count, owner, created, updated FROM kifus WHERE owner = ${userId} ORDER BY updated DESC LIMIT ${perPage} OFFSET ${offset}`
  return {
    status: 200,
    body: {
      page,
      perPage,
      totalItems,
      totalPages: totalItems === 0 ? 0 : Math.ceil(totalItems / perPage),
      items: (rows as KifuRow[]).map((row) => kifuJson(row)),
    },
  }
}

export async function createKifu(method: string, body: unknown, cookie: string | undefined): Promise<Result> {
  if (method !== 'POST') return methodNotAllowed()
  const userId = await userIdOf(cookie)
  if (!userId) return unauthorized()
  const parsed = parseKifuInput(body)
  if (!parsed.ok) return { status: 400, body: { message: parsed.message } }
  const input = parsed.value
  const db = sql()
  const rows = await db`
    INSERT INTO kifus (title, sente, gote, event, played_at, move_count, kif, owner)
    VALUES (${input.title}, ${input.sente}, ${input.gote}, ${input.event}, ${input.playedAt}, ${input.moveCount}, ${input.kif}, ${userId})
    RETURNING id, title, sente, gote, event, played_at, move_count, kif, owner, created, updated
  `
  return { status: 201, body: kifuJson(rows[0] as KifuRow, true) }
}

export async function getKifu(method: string, id: string, cookie: string | undefined): Promise<Result> {
  if (method !== 'GET') return methodNotAllowed()
  if (!uuidPattern.test(id)) return notFound()
  const userId = await userIdOf(cookie)
  if (!userId) return unauthorized()
  const db = sql()
  const rows = await db`
    SELECT id, title, sente, gote, event, played_at, move_count, kif, owner, created, updated
    FROM kifus WHERE id = ${id} LIMIT 1
  `
  const row = rows[0] as KifuRow | undefined
  if (!row) return notFound()
  if (row.owner !== userId) return { status: 403, body: { message: '作成者だけが閲覧できます。' } }
  const links = await db`
    SELECT token, expires FROM kifu_view_links
    WHERE kifu_id = ${id} AND expires > now()
    LIMIT 1
  `
  const link = links[0] as { token: string; expires: unknown } | undefined
  return {
    status: 200,
    body: { ...kifuJson(row, true), viewLink: link ? { token: link.token, expires: iso(link.expires) } : null },
  }
}

export function isViewToken(value: string): boolean {
  return viewTokenPattern.test(value)
}

export function createViewToken(): string {
  return randomBytes(32).toString('base64url')
}

export async function issueViewLink(method: string, body: unknown, cookie: string | undefined): Promise<Result> {
  if (method !== 'POST') return methodNotAllowed()
  const record = body && typeof body === 'object' && !Array.isArray(body) ? (body as { kifuId?: unknown; confirm?: unknown }) : null
  const kifuId = typeof record?.kifuId === 'string' ? record.kifuId : ''
  if (!uuidPattern.test(kifuId)) return notFound()
  const userId = await userIdOf(cookie)
  if (!userId) return unauthorized()
  const db = sql()
  const current = await db`SELECT owner FROM kifus WHERE id = ${kifuId} LIMIT 1`
  const kifu = current[0] as { owner: string } | undefined
  if (!kifu) return notFound()
  if (kifu.owner !== userId) return { status: 403, body: { message: '作成者だけが発行できます。' } }
  if (record && 'confirm' in record && typeof record.confirm !== 'boolean') return { status: 400, body: { message: '入力が不正です。' } }
  const confirm = record?.confirm === true
  const active = await db`SELECT 1 AS ok FROM kifu_view_links WHERE kifu_id = ${kifuId} AND expires > now() LIMIT 1`
  if (active[0] && !confirm) {
    return { status: 400, body: { message: '有効な閲覧URLがあります。無効にして再発行するには確認が必要です。' } }
  }
  for (let attempt = 0; attempt < 2; attempt++) {
    const token = createViewToken()
    try {
      const saved = await db`
        INSERT INTO kifu_view_links (kifu_id, token, expires, issued)
        VALUES (${kifuId}, ${token}, now() + interval '24 hours', now())
        ON CONFLICT (kifu_id) DO UPDATE
        SET token = EXCLUDED.token, expires = EXCLUDED.expires, issued = now()
        WHERE kifu_view_links.expires <= now() OR ${confirm}
        RETURNING token, expires
      `
      const savedRow = saved[0] as { token: string; expires: unknown } | undefined
      if (!savedRow) return { status: 400, body: { message: '有効な閲覧URLがあります。無効にして再発行するには確認が必要です。' } }
      return { status: 201, body: { token: savedRow.token, expires: iso(savedRow.expires) } }
    } catch (err) {
      if (errorCode(err) === '23505' && attempt === 0) continue
      console.error('閲覧URLの保存に失敗しました。', errorCode(err))
      return { status: 500, body: { message: 'サーバでエラーが発生しました。' } }
    }
  }
  return { status: 500, body: { message: 'サーバでエラーが発生しました。' } }
}

export async function getSharedKifu(method: string, token: string): Promise<Result> {
  if (method !== 'GET') return methodNotAllowed()
  if (!isViewToken(token)) return cannotView()
  const rows = await sql()`
    SELECT title, sente, gote, event, played_at, move_count, kif, updated
    FROM kifus
    JOIN kifu_view_links ON kifu_view_links.kifu_id = kifus.id
    WHERE kifu_view_links.token = ${token} AND kifu_view_links.expires > now()
    LIMIT 1
  `
  const row = rows[0] as KifuRow | undefined
  if (!row) return cannotView()
  return {
    status: 200,
    body: {
      title: row.title,
      sente: row.sente,
      gote: row.gote,
      event: row.event,
      played_at: isoOrNull(row.played_at),
      move_count: row.move_count,
      kif: row.kif ?? '',
      updated: iso(row.updated),
    },
  }
}

export async function updateKifu(method: string, id: string, body: unknown, cookie: string | undefined): Promise<Result> {
  if (method !== 'PATCH') return methodNotAllowed()
  if (!uuidPattern.test(id)) return notFound()
  const userId = await userIdOf(cookie)
  if (!userId) return unauthorized()
  const parsed = parseKifuInput(body)
  if (!parsed.ok) return { status: 400, body: { message: parsed.message } }
  const db = sql()
  const current = await db`SELECT owner FROM kifus WHERE id = ${id} LIMIT 1`
  const row = current[0] as { owner: string } | undefined
  if (!row) return notFound()
  if (row.owner !== userId) return { status: 403, body: { message: '作成者だけが編集できます。' } }
  const input = parsed.value
  const rows = await db`
    UPDATE kifus
    SET title = ${input.title}, sente = ${input.sente}, gote = ${input.gote}, event = ${input.event},
        played_at = ${input.playedAt}, move_count = ${input.moveCount}, kif = ${input.kif}, updated = now()
    WHERE id = ${id} AND owner = ${userId}
    RETURNING id, title, sente, gote, event, played_at, move_count, kif, owner, created, updated
  `
  return { status: 200, body: kifuJson(rows[0] as KifuRow, true) }
}

export async function deleteKifu(method: string, id: string, cookie: string | undefined): Promise<Result> {
  if (method !== 'DELETE') return methodNotAllowed()
  if (!uuidPattern.test(id)) return notFound()
  const userId = await userIdOf(cookie)
  if (!userId) return unauthorized()
  const db = sql()
  const current = await db`SELECT owner FROM kifus WHERE id = ${id} LIMIT 1`
  const row = current[0] as { owner: string } | undefined
  if (!row) return notFound()
  if (row.owner !== userId) return { status: 403, body: { message: '作成者だけが削除できます。' } }
  await db`DELETE FROM kifus WHERE id = ${id} AND owner = ${userId}`
  return { status: 200, body: {} }
}

function kifuJson(row: KifuRow, withKif = false) {
  return {
    id: row.id,
    title: row.title,
    sente: row.sente,
    gote: row.gote,
    event: row.event,
    played_at: isoOrNull(row.played_at),
    move_count: row.move_count,
    ...(withKif ? { kif: row.kif ?? '' } : {}),
    owner: row.owner,
    created: iso(row.created),
    updated: iso(row.updated),
  }
}

async function userIdOf(cookie: string | undefined): Promise<string | null> {
  const session = readSession(cookie)
  if (!session || !uuidPattern.test(session.sid) || !uuidPattern.test(session.sub)) return null
  const db = sql()
  const rows = await db`
    SELECT user_id FROM sessions
    WHERE id = ${session.sid} AND user_id = ${session.sub} AND expires > now()
    LIMIT 1
  `
  return rows[0] ? session.sub : null
}

function emailOf(body: unknown): string {
  if (!body || typeof body !== 'object' || typeof (body as { email?: unknown }).email !== 'string') return ''
  return (body as { email: string }).email.trim().toLowerCase()
}

function stringField(body: unknown, key: string): string | null {
  if (!body || typeof body !== 'object') return null
  const value = (body as Record<string, unknown>)[key]
  return typeof value === 'string' ? value : null
}

function unauthorized(): Result {
  return { status: 401, body: { message: 'ログインが必要です。' } }
}

function notFound(): Result {
  return { status: 404, body: { message: '棋譜が見つかりません。' } }
}

function cannotView(): Result {
  return { status: 404, body: { message: '閲覧できません。' } }
}

function errorCode(err: unknown): string {
  if (!err || typeof err !== 'object' || !('code' in err)) return ''
  const code = (err as { code: unknown }).code
  return typeof code === 'string' ? code : ''
}

function methodNotAllowed(): Result {
  return { status: 405, body: { message: 'この操作はできません。' } }
}
