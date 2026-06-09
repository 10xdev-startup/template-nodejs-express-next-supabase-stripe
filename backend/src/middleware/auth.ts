import type { Request, Response, NextFunction } from 'express'
import { supabase } from '@/database/supabase'

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: { id: string; email: string | null }
    }
  }
}

/** Valida o Bearer token (JWT do Supabase Auth) e injeta req.user. */
export async function requireAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  const header = req.headers.authorization
  const token = header?.startsWith('Bearer ') ? header.slice(7) : null

  if (!token) {
    res.status(401).json({ error: 'Não autenticado' })
    return
  }

  const { data, error } = await supabase.auth.getUser(token)
  if (error || !data.user) {
    res.status(401).json({ error: 'Token inválido' })
    return
  }

  req.user = { id: data.user.id, email: data.user.email ?? null }
  next()
}
