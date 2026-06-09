import type { Request, Response } from 'express'
import {
  getOrCreateCustomer,
  getBalanceCents,
  listCreditsPacks,
  createCheckoutSession,
  constructWebhookEvent,
  grantCredits,
} from '@/services/stripeService'

/** GET /api/billing/status — saldo atual + packs de crédito disponíveis. */
export async function getStatus(req: Request, res: Response): Promise<void> {
  try {
    const user = req.user!
    const customerId = await getOrCreateCustomer(user.id, user.email)
    const [balanceCents, packs] = await Promise.all([getBalanceCents(customerId), listCreditsPacks()])
    res.json({ balanceCents, packs })
  } catch (err) {
    console.error('[billing] getStatus falhou:', err)
    res.status(500).json({ error: 'Falha ao consultar billing' })
  }
}

/** POST /api/billing/checkout — cria a sessão de compra de um pack e devolve a URL. */
export async function createCheckout(req: Request, res: Response): Promise<void> {
  try {
    const user = req.user!
    const priceId = typeof req.body?.priceId === 'string' ? req.body.priceId : null
    if (!priceId) {
      res.status(400).json({ error: 'priceId é obrigatório' })
      return
    }

    // valida que o priceId pertence a um pack configurado
    const packs = await listCreditsPacks()
    if (!packs.some((pack) => pack.priceId === priceId)) {
      res.status(400).json({ error: 'Pack inválido' })
      return
    }

    const customerId = await getOrCreateCustomer(user.id, user.email)
    const appUrl = process.env['APP_URL'] || 'http://localhost:3000'
    const url = await createCheckoutSession({ customerId, userId: user.id, priceId, appUrl })
    res.json({ url })
  } catch (err) {
    console.error('[billing] createCheckout falhou:', err)
    res.status(500).json({ error: 'Falha ao criar checkout' })
  }
}

/** POST /api/billing/webhook — recebe eventos da Stripe (raw body) e credita o saldo. */
export async function webhook(req: Request, res: Response): Promise<void> {
  const signature = req.headers['stripe-signature']
  if (typeof signature !== 'string') {
    res.status(400).send('Assinatura ausente')
    return
  }

  let event
  try {
    event = constructWebhookEvent(req.body as Buffer, signature)
  } catch (err) {
    console.error('[billing] assinatura do webhook inválida:', err)
    res.status(400).send('Assinatura inválida')
    return
  }

  try {
    if (event.type === 'checkout.session.completed') {
      const session = event.data.object
      const paymentIntentId =
        typeof session.payment_intent === 'string' ? session.payment_intent : session.payment_intent?.id
      const customerId = typeof session.customer === 'string' ? session.customer : session.customer?.id

      if (customerId && paymentIntentId && session.amount_total != null) {
        await grantCredits({
          customerId,
          amountCents: session.amount_total,
          paymentIntentId,
          ...(session.metadata?.['userId'] ? { userId: session.metadata['userId'] } : {}),
        })
      }
    }

    res.json({ received: true })
  } catch (err) {
    console.error('[billing] processamento do webhook falhou:', err)
    res.status(500).json({ error: 'Falha ao processar evento' })
  }
}
