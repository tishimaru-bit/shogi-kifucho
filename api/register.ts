// import { register } from '../server/routes.ts'
// import { clientIp, send, type VercelRequest, type VercelResponse } from '../server/vercel.ts'
import type { VercelRequest, VercelResponse } from '../server/vercel.ts'

// 画面からの利用者登録は停止中。利用者は scripts/create-user.ts で作る。
export default async function handler(_req: VercelRequest, res: VercelResponse) {
  res.status(404).json({ message: '見つかりません。' })
  // try {
  //   send(res, await register(req.method ?? 'GET', req.body, clientIp(req)))
  // } catch (err) {
  //   console.error(err)
  //   res.status(500).json({ message: 'サーバでエラーが発生しました。' })
  // }
}
