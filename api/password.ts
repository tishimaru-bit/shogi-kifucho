import { changePassword } from '../server/routes.ts'
import { clientIp, cookieOf, send, type VercelRequest, type VercelResponse } from '../server/vercel.ts'

export default async function handler(req: VercelRequest, res: VercelResponse) {
  try {
    send(res, await changePassword(req.method ?? 'GET', req.body, clientIp(req), cookieOf(req)))
  } catch (err) {
    console.error(err)
    res.status(500).json({ message: 'サーバでエラーが発生しました。' })
  }
}
