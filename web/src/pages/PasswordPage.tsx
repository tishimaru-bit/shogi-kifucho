import { Alert, Anchor, Button, Paper, PasswordInput, Stack, TextInput, Title } from '@mantine/core'
import { type FormEvent, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { refreshAuth } from '../hooks/useAuth'
import { api } from '../lib/api'

const changedNotice = 'パスワードを変更しました。新しいパスワードでログインしてください。'

export function PasswordPage() {
  const navigate = useNavigate()
  const [email, setEmail] = useState('')
  const [currentPassword, setCurrentPassword] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setSubmitting(true)
    setError(null)
    try {
      await api('/api/password', {
        method: 'POST',
        body: JSON.stringify({ email, currentPassword, password, confirm }),
      })
      await refreshAuth()
      navigate('/login', { replace: true, state: { notice: changedNotice } })
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Paper withBorder p="lg" maw={400} mx="auto" mt="xl">
      <form onSubmit={submit}>
        <Stack>
          <Title order={2}>パスワード変更</Title>
          <TextInput
            label="メールアドレス"
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.currentTarget.value)}
          />
          <PasswordInput
            label="現在のパスワード"
            required
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.currentTarget.value)}
          />
          <PasswordInput
            label="新しいパスワード"
            required
            value={password}
            onChange={(e) => setPassword(e.currentTarget.value)}
          />
          <PasswordInput
            label="新しいパスワード（確認）"
            required
            value={confirm}
            onChange={(e) => setConfirm(e.currentTarget.value)}
          />
          {error && <Alert color="red">{error}</Alert>}
          <Button type="submit" loading={submitting}>
            変更する
          </Button>
          <Anchor component={Link} to="/login" size="sm">
            ログインへ戻る
          </Anchor>
        </Stack>
      </form>
    </Paper>
  )
}
