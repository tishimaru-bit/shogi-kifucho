import { getSharedKifu } from '../../server/routes.ts'
import { send, type VercelRequest, type VercelResponse } from '../../server/vercel.ts'

export default async function handler(req: VercelRequest, res: VercelResponse) {
  try {
    const token = String(req.query.token ?? '')
    send(res, await getSharedKifu(req.method ?? 'GET', token))
  } catch {
    // 例外文にトークンが含まれることがある
    console.error('閲覧URLの取得に失敗しました。')
    res.status(500).json({ message: 'サーバでエラーが発生しました。' })
  }
}
