import { Router } from 'express'
import { requireAuth } from '@/middleware/auth'
import { getStatus, createCheckout } from '@/controllers/billingController'

// O webhook NÃO entra aqui: ele precisa do raw body e é montado direto no
// index.ts, antes do express.json(). Estas rotas usam JSON normal + auth.
const router = Router()

router.get('/status', requireAuth, getStatus)
router.post('/checkout', requireAuth, createCheckout)

export default router
