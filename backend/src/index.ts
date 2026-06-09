import express from 'express'
import cors from 'cors'
import dotenv from 'dotenv'
import billingRoutes from '@/routes/billingRoutes'
import { webhook } from '@/controllers/billingController'

dotenv.config()

const app = express()
const PORT = process.env['PORT'] || 3001

app.use(cors())

// Webhook da Stripe precisa do corpo cru (raw) para validar a assinatura.
// Registrado ANTES do express.json() para o body não ser parseado.
app.post('/api/billing/webhook', express.raw({ type: 'application/json' }), webhook)

app.use(express.json())

app.get('/health', (_req, res) => {
  res.json({ status: 'ok' })
})

app.use('/api/billing', billingRoutes)

app.listen(PORT, () => {
  console.log(`Server rodando na porta ${PORT}`)
})
