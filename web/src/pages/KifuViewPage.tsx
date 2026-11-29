import { ActionIcon, Alert, Anchor, Button, Grid, Group, Loader, Menu, Modal, Paper, SegmentedControl, Stack, Text, TextInput, Title } from '@mantine/core'
import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { MoveList } from '../components/MoveList'
import { PlyControls } from '../components/PlyControls'
import { ShogiBoard } from '../components/ShogiBoard'
import { useAuth } from '../hooks/useAuth'
import { deleteKifu, issueViewLink, useKifu, useSharedKifu } from '../hooks/useKifus'
import { useKifuPlayback } from '../hooks/useKifuPlayback'
import { useKifuPlayer } from '../hooks/useKifuPlayer'
import { useRefreshInterval, type RefreshInterval } from '../hooks/useRefreshInterval'
import { downloadKif } from '../lib/kifFile'
import type { Side } from '../lib/kifu'
import type { KifuRecord, SharedKifu, ViewLink } from '../lib/api'

export function KifuViewPage() {
  const { id = '' } = useParams()
  const [interval, setInterval] = useRefreshInterval()
  const { data, isPending, error } = useKifu(id, interval)

  return (
    <>
      <Anchor component={Link} to="/" size="sm">
        ← 棋譜一覧
      </Anchor>
      {isPending && <Loader mt="md" />}
      {error && (
        <Alert color="red" title="棋譜を取得できません" mt="md">
          {error.message}
        </Alert>
      )}
      {data && <KifuViewer record={data.record} kifText={data.kifText} interval={interval} onInterval={setInterval} />}
    </>
  )
}

export function SharedKifuViewPage() {
  const { token = '' } = useParams()
  const [interval, setInterval] = useRefreshInterval()
  const { data, isPending, isError, error } = useSharedKifu(token, interval)

  return (
    <>
      {isPending && <Loader mt="md" />}
      {isError && (
        <Alert color="red" title="棋譜を取得できません" mt="md">
          {error.message}
        </Alert>
      )}
      {data && !isError && (
        <KifuViewer record={sharedRecord(data)} kifText={data.kif} interval={interval} onInterval={setInterval} shared />
      )}
    </>
  )
}

function sharedRecord(data: SharedKifu): KifuRecord {
  return {
    id: '',
    title: data.title,
    sente: data.sente,
    gote: data.gote,
    event: data.event,
    played_at: data.played_at,
    move_count: data.move_count,
    kif: data.kif,
    owner: '',
    created: data.updated,
    updated: data.updated,
  }
}

function KifuViewer({
  record,
  kifText,
  interval,
  onInterval,
  shared = false,
}: {
  record: KifuRecord
  kifText: string
  interval: RefreshInterval
  onInterval: (interval: RefreshInterval) => void
  shared?: boolean
}) {
  const player = useKifuPlayer(kifText)
  const playback = useKifuPlayback(player.ply, player.length, player.goto)
  const auth = useAuth()
  const user = auth.status === 'ready' ? auth.user : null
  const [orientation, setOrientation] = useState<Side>('sente')
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [reissueOpen, setReissueOpen] = useState(false)
  const [issued, setIssued] = useState<ViewLink | null>(null)
  const [issuing, setIssuing] = useState(false)
  const [issueError, setIssueError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const copyTimer = useRef<number | null>(null)
  const urlInput = useRef<HTMLInputElement>(null)
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  const link = issued ?? record.viewLink ?? null
  const shareUrl = link ? `${window.location.origin}/v/${link.token}` : ''
  const navigate = useNavigate()
  const queryClient = useQueryClient()

  const remove = async () => {
    setDeleting(true)
    setDeleteError(null)
    try {
      await deleteKifu(record.id)
      await queryClient.invalidateQueries({ queryKey: ['kifus'] })
      navigate('/')
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : String(err))
      setDeleting(false)
    }
  }

  const issue = async (confirm: boolean) => {
    setIssuing(true)
    setIssueError(null)
    try {
      const created = await issueViewLink(record.id, confirm)
      setIssued(created)
      setReissueOpen(false)
      clearCopyTimer()
      setCopied(false)
      await queryClient.invalidateQueries({ queryKey: ['kifu', record.id] })
    } catch (err) {
      const message = err instanceof Error ? err.message : '発行できませんでした。'
      if (!confirm && message.includes('有効な閲覧URLがあります')) setReissueOpen(true)
      else setIssueError(message)
    } finally {
      setIssuing(false)
    }
  }

  const clearCopyTimer = () => {
    if (copyTimer.current === null) return
    window.clearTimeout(copyTimer.current)
    copyTimer.current = null
  }

  const markCopied = () => {
    setIssueError(null)
    setCopied(true)
    clearCopyTimer()
    copyTimer.current = window.setTimeout(() => {
      setCopied(false)
      copyTimer.current = null
    }, 5000)
  }

  const copyUrl = () => {
    const failed = () => {
      selectUrl(urlInput.current)
      setIssueError('コピーできませんでした。URLを選択してコピーしてください。')
    }
    const write = navigator.clipboard?.writeText.bind(navigator.clipboard)
    // iPhone の Safari は clipboard.writeText を拒否する。拒否を待ってから選ぶと、タップの許可が切れている。
    if (isIos() || !write) {
      if (copyTextNow(shareUrl)) markCopied()
      else if (write) void write(shareUrl).then(markCopied, failed)
      else failed()
      return
    }
    void write(shareUrl).then(markCopied, () => {
      if (copyTextNow(shareUrl)) markCopied()
      else failed()
    })
  }

  useEffect(() => clearCopyTimer, [])

  return (
    <>
      <Group justify="space-between" mt="xs">
        <Title order={2}>{record.title}</Title>
        <Group gap="sm">
          <Group gap={6} wrap="nowrap">
            <Text size="xs" c="dimmed">
              再取得
            </Text>
            <SegmentedControl
              size="xs"
              aria-label="再取得"
              value={interval}
              onChange={(value) => onInterval(value as RefreshInterval)}
              data={[
                { label: '10秒', value: '10s' },
                { label: '30秒', value: '30s' },
                { label: 'しない', value: 'off' },
              ]}
            />
          </Group>
          {!shared && (
            <Menu position="bottom-end">
            <Menu.Target>
              <ActionIcon variant="default" size="input-sm" aria-label="ダウンロード" title="ダウンロード">
                <DownloadIcon />
              </ActionIcon>
            </Menu.Target>
            <Menu.Dropdown>
              <Menu.Item onClick={() => downloadKif(kifText, record.title, 'sjis')}>KIF（Shift_JIS, .kif）</Menu.Item>
              <Menu.Item onClick={() => downloadKif(kifText, record.title, 'utf8')}>KIF（UTF-8, .kifu）</Menu.Item>
            </Menu.Dropdown>
            </Menu>
          )}
          {!shared && user?.id === record.owner && (
            <>
              <Button variant="light" color="red" onClick={() => setConfirmOpen(true)}>
                削除
              </Button>
              <Button component={Link} to={`/kifus/${record.id}/edit`} variant="light">
                編集
              </Button>
              {!link && (
                <Button onClick={() => void issue(false)} loading={issuing}>
                  閲覧URLを発行
                </Button>
              )}
            </>
          )}
        </Group>
      </Group>
      <Modal opened={confirmOpen} onClose={() => setConfirmOpen(false)} title="棋譜の削除" centered>
        <Stack>
          <Text>この棋譜を削除します。元に戻せません。</Text>
          {deleteError && <Alert color="red">{deleteError}</Alert>}
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setConfirmOpen(false)} disabled={deleting}>
              キャンセル
            </Button>
            <Button color="red" onClick={() => void remove()} loading={deleting}>
              削除する
            </Button>
          </Group>
        </Stack>
      </Modal>
      {!shared && user?.id === record.owner && (link || issueError) && (
        <Stack gap="xs" mt="sm">
          {link ? (
            <>
              <Text size="sm">閲覧URLの期限: {new Date(link.expires).toLocaleString('ja-JP')}</Text>
              <Group align="flex-end">
                <TextInput ref={urlInput} label="閲覧URL" value={shareUrl} readOnly style={{ flex: 1 }} />
                <Button variant="default" onClick={copyUrl}>
                  {copied ? 'コピーしました' : 'コピー'}
                </Button>
                <Button variant="light" onClick={() => setReissueOpen(true)} loading={issuing}>
                  再発行
                </Button>
              </Group>
            </>
          ) : null}
          {issueError && <Alert color="red">{issueError}</Alert>}
        </Stack>
      )}
      <Modal opened={reissueOpen} onClose={() => setReissueOpen(false)} title="閲覧URLの再発行" centered>
        <Stack>
          <Text>いまの閲覧URLはすぐに使えなくなります。再発行してよいですか。</Text>
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setReissueOpen(false)} disabled={issuing}>
              キャンセル
            </Button>
            <Button onClick={() => void issue(true)} loading={issuing}>
              再発行する
            </Button>
          </Group>
        </Stack>
      </Modal>
      <Group gap="lg" mb="md">
        {record.event && <Text>{record.event}</Text>}
        <Text c="dimmed">更新: {new Date(record.updated).toLocaleString('ja-JP')}</Text>
      </Group>
      {player.error && (
        <Alert color="red" title="KIF を読み込めません">
          {player.error.message}
        </Alert>
      )}
      {player.board && (
        <Grid gap="xl">
          <Grid.Col span={{ base: 12, md: 7 }}>
            <Stack gap="md">
              <ShogiBoard
                state={player.board}
                orientation={orientation}
                senteName={record.sente || '先手'}
                goteName={record.gote || '後手'}
              />
              <PlyControls
                ply={player.ply}
                length={player.length}
                current={player.currentNode?.displayText}
                onChange={playback.seek}
                onFlip={() => setOrientation((o) => (o === 'sente' ? 'gote' : 'sente'))}
                playback={{ playing: playback.playing, onToggle: playback.toggle }}
              />
            </Stack>
          </Grid.Col>
          <Grid.Col span={{ base: 12, md: 5 }}>
            <Stack gap="md">
              <Paper withBorder>
                <MoveList moves={player.moves} ply={player.ply} onSelect={playback.seek} />
              </Paper>
              {player.currentNode?.comment && (
                <Paper withBorder p="sm">
                  <Text size="sm" style={{ whiteSpace: 'pre-wrap' }}>
                    {player.currentNode.comment}
                  </Text>
                </Paper>
              )}
            </Stack>
          </Grid.Col>
        </Grid>
      )}
    </>
  )
}

function isIos(): boolean {
  return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent))
}

function copyTextNow(text: string): boolean {
  const area = document.createElement('textarea')
  area.value = text
  area.setAttribute('readonly', '')
  area.style.fontSize = '16px'
  area.style.border = '0'
  area.style.padding = '0'
  area.style.margin = '0'
  area.style.position = 'absolute'
  area.style.left = '-9999px'
  area.style.top = `${window.pageYOffset || document.documentElement.scrollTop}px`
  document.body.appendChild(area)
  const selection = document.getSelection()
  const saved = selection && selection.rangeCount > 0 ? selection.getRangeAt(0) : null
  area.focus()
  area.select()
  area.setSelectionRange(0, area.value.length)
  let ok = false
  try {
    ok = document.execCommand('copy')
  } catch {
    ok = false
  }
  document.body.removeChild(area)
  if (saved && selection) {
    selection.removeAllRanges()
    selection.addRange(saved)
  }
  return ok
}

function selectUrl(input: HTMLInputElement | null) {
  if (!input) return
  const readOnly = input.readOnly
  try {
    input.readOnly = false
    input.focus()
    input.setSelectionRange(0, input.value.length)
  } catch {
    input.focus()
  }
  input.readOnly = readOnly
}

function DownloadIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 4v11" />
      <path d="m7 11 5 5 5-5" />
      <path d="M5 20h14" />
    </svg>
  )
}
