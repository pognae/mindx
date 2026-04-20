import jwt from 'jsonwebtoken'
import type { Request } from 'express'

export type JwtUser = { userId: string; email: string }

export function getJwtSecret(): string {
  const s = process.env.MINDX_JWT_SECRET
  // 개발 편의: 로컬에서 env 없이 바로 켜볼 수 있게 기본값 제공
  if (!s && process.env.NODE_ENV !== 'production') return 'mindx-dev-secret'
  if (!s) throw new Error('MINDX_JWT_SECRET is required')
  return s
}

export function signUser(u: JwtUser): string {
  return jwt.sign(u, getJwtSecret(), { expiresIn: '30d' })
}

export function readAuthUser(req: Request): JwtUser | null {
  const h = req.header('authorization') ?? ''
  const m = /^Bearer (.+)$/.exec(h)
  if (!m) return null
  try {
    return jwt.verify(m[1], getJwtSecret()) as JwtUser
  } catch {
    return null
  }
}

