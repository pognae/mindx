import cors from 'cors'
import express from 'express'
import bcrypt from 'bcrypt'
import { randomUUID } from 'node:crypto'
import { migrate, openDb } from './db'
import { readAuthUser, signUser } from './auth'

const app = express()
app.use(cors())
app.use(express.json({ limit: '2mb' }))

const db = openDb()
migrate(db)

app.get('/api/health', (_req, res) => res.json({ ok: true }))

app.post('/api/auth/register', async (req, res) => {
  const email = String(req.body?.email ?? '').trim().toLowerCase()
  const password = String(req.body?.password ?? '')
  if (!email || !password) return res.status(400).json({ error: 'email/password required' })

  const existing = db.prepare('select id from users where email = ?').get(email) as { id: string } | undefined
  if (existing) return res.status(409).json({ error: 'email already registered' })

  const id = randomUUID()
  const passwordHash = await bcrypt.hash(password, 12)
  const now = new Date().toISOString()
  db.prepare('insert into users(id, email, password_hash, created_at) values(?, ?, ?, ?)').run(id, email, passwordHash, now)

  const token = signUser({ userId: id, email })
  return res.json({ token, user: { id, email } })
})

app.post('/api/auth/login', async (req, res) => {
  const email = String(req.body?.email ?? '').trim().toLowerCase()
  const password = String(req.body?.password ?? '')
  if (!email || !password) return res.status(400).json({ error: 'email/password required' })

  const row = db.prepare('select id, password_hash as passwordHash from users where email = ?').get(email) as
    | { id: string; passwordHash: string }
    | undefined
  if (!row) return res.status(401).json({ error: 'invalid credentials' })

  const ok = await bcrypt.compare(password, row.passwordHash)
  if (!ok) return res.status(401).json({ error: 'invalid credentials' })

  const token = signUser({ userId: row.id, email })
  return res.json({ token, user: { id: row.id, email } })
})

function requireUser(req: express.Request, res: express.Response): { userId: string; email: string } | null {
  const u = readAuthUser(req)
  if (!u) {
    res.status(401).json({ error: 'unauthorized' })
    return null
  }
  return u
}

app.get('/api/maps', (req, res) => {
  const u = requireUser(req, res)
  if (!u) return
  const rows = db
    .prepare('select id, title, created_at as createdAt, updated_at as updatedAt from maps where user_id = ? order by updated_at desc')
    .all(u.userId) as Array<{ id: string; title: string; createdAt: string; updatedAt: string }>
  res.json({ maps: rows })
})

app.get('/api/maps/:id', (req, res) => {
  const u = requireUser(req, res)
  if (!u) return
  const id = String(req.params.id)
  const row = db
    .prepare('select id, title, data_json as dataJson, created_at as createdAt, updated_at as updatedAt from maps where id = ? and user_id = ?')
    .get(id, u.userId) as { id: string; title: string; dataJson: string; createdAt: string; updatedAt: string } | undefined
  if (!row) return res.status(404).json({ error: 'not found' })
  res.json({ id: row.id, title: row.title, data: JSON.parse(row.dataJson), createdAt: row.createdAt, updatedAt: row.updatedAt })
})

app.post('/api/maps', (req, res) => {
  const u = requireUser(req, res)
  if (!u) return
  const title = String(req.body?.title ?? '새 맵').trim() || '새 맵'
  const data = req.body?.data
  if (data == null) return res.status(400).json({ error: 'data required' })

  const id = randomUUID()
  const now = new Date().toISOString()
  db.prepare('insert into maps(id, user_id, title, data_json, created_at, updated_at) values(?, ?, ?, ?, ?, ?)')
    .run(id, u.userId, title, JSON.stringify(data), now, now)
  res.json({ id, title, createdAt: now, updatedAt: now })
})

app.put('/api/maps/:id', (req, res) => {
  const u = requireUser(req, res)
  if (!u) return
  const id = String(req.params.id)
  const title = req.body?.title == null ? null : String(req.body.title).trim()
  const data = req.body?.data
  if (title == null && data == null) return res.status(400).json({ error: 'title or data required' })

  const cur = db.prepare('select id from maps where id = ? and user_id = ?').get(id, u.userId) as { id: string } | undefined
  if (!cur) return res.status(404).json({ error: 'not found' })

  const now = new Date().toISOString()
  if (title != null && data != null) {
    db.prepare('update maps set title = ?, data_json = ?, updated_at = ? where id = ? and user_id = ?')
      .run(title || '새 맵', JSON.stringify(data), now, id, u.userId)
  } else if (title != null) {
    db.prepare('update maps set title = ?, updated_at = ? where id = ? and user_id = ?').run(title || '새 맵', now, id, u.userId)
  } else {
    db.prepare('update maps set data_json = ?, updated_at = ? where id = ? and user_id = ?').run(JSON.stringify(data), now, id, u.userId)
  }
  res.json({ ok: true, updatedAt: now })
})

app.delete('/api/maps/:id', (req, res) => {
  const u = requireUser(req, res)
  if (!u) return
  const id = String(req.params.id)
  const info = db.prepare('delete from maps where id = ? and user_id = ?').run(id, u.userId)
  if (info.changes === 0) return res.status(404).json({ error: 'not found' })
  res.json({ ok: true })
})

const port = Number(process.env.PORT ?? 5174)
app.listen(port, () => {
  console.log(`mindx api listening on http://localhost:${port}`)
})

