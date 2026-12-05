import { sql } from '../server/db.ts'
import { loadEnv } from '../server/env.ts'
import { hashPassword } from '../server/password.ts'

loadEnv()

const [emailArg, password] = process.argv.slice(2)
const email = emailArg?.trim().toLowerCase() ?? ''

if (!email.includes('@') || !password || password.length < 8 || password.length > 128) {
  console.error('使い方: npm run reset-password -- <email> <password>')
  console.error('パスワードは8文字以上128文字以下にしてください。')
  process.exit(1)
}

const passwordHash = await hashPassword(password)
const db = sql()
// 古いパスワードで作られたセッションが残らないよう、更新と同時に消す。
const rows = await db`
  WITH updated AS (
    UPDATE users SET password_hash = ${passwordHash} WHERE email = ${email} RETURNING id, email
  ),
  cleared AS (
    DELETE FROM sessions WHERE user_id IN (SELECT id FROM updated)
  ),
  attempts AS (
    DELETE FROM login_attempts WHERE email IN (SELECT email FROM updated)
  )
  SELECT id, email FROM updated
`
const user = rows[0] as { id: string; email: string } | undefined
if (!user) {
  console.error(`ユーザーが見つかりません: ${email}`)
  process.exit(1)
}
console.log(`パスワードを再設定しました: ${user.email} (${user.id})`)
