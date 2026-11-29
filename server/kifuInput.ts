import { importKIF } from 'tsshogi'

const maxKifBytes = 1_048_576

export interface KifuInput {
  title: string
  sente: string
  gote: string
  event: string
  playedAt: string | null
  moveCount: number
  kif: string
}

export function parseKifuInput(body: unknown): { ok: true; value: KifuInput } | { ok: false; message: string } {
  if (!body || typeof body !== 'object') return { ok: false, message: '入力が正しくありません。' }
  const raw = body as Record<string, unknown>
  const title = typeof raw.title === 'string' ? raw.title.trim() : ''
  if (!title || title.length > 200) return { ok: false, message: 'タイトルは1〜200文字にしてください。' }
  const sente = textField(raw.sente, 100, '先手')
  if (typeof sente !== 'string') return sente
  const gote = textField(raw.gote, 100, '後手')
  if (typeof gote !== 'string') return gote
  const event = textField(raw.event, 200, '棋戦')
  if (typeof event !== 'string') return event
  const playedAt = playedAtOf(raw.played_at)
  if (typeof playedAt !== 'string' && playedAt !== null) return playedAt
  if (typeof raw.move_count !== 'number' || !Number.isInteger(raw.move_count) || raw.move_count < 0) {
    return { ok: false, message: '手数が正しくありません。' }
  }
  if (typeof raw.kif !== 'string' || Buffer.byteLength(raw.kif, 'utf8') > maxKifBytes) {
    return { ok: false, message: 'KIF は1MB以下のテキストにしてください。' }
  }
  // importKIF は未知の行を無視して空の棋譜を返す。構造の行か指し手が無い文字列は棋譜ではない。
  if (!kifReadable(raw.kif)) return { ok: false, message: 'KIF を読み取れません。' }
  return { ok: true, value: { title, sente, gote, event, playedAt, moveCount: raw.move_count, kif: raw.kif } }
}

function kifReadable(kif: string): boolean {
  const record = importKIF(kif)
  if (record instanceof Error) return false
  const structured = kif.split(/\r?\n/).some((line) => /^手合割[：:]/.test(line) || line.includes('手数----指手'))
  return structured || record.length >= 1
}

function textField(value: unknown, max: number, label: string): string | { ok: false; message: string } {
  if (typeof value !== 'string' || value.length > max) return { ok: false, message: `${label}は${max}文字以内にしてください。` }
  return value
}

function playedAtOf(value: unknown): string | null | { ok: false; message: string } {
  if (value == null || value === '') return null
  if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) {
    return { ok: false, message: '開始日時が正しくありません。' }
  }
  return new Date(value).toISOString()
}
