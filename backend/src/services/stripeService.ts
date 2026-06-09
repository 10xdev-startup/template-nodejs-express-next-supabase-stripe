import Stripe from 'stripe'
import { supabase } from '@/database/supabase'

const secretKey = process.env['STRIPE_SECRET_KEY']
if (!secretKey) throw new Error('STRIPE_SECRET_KEY é obrigatório')

export const stripe = new Stripe(secretKey)

const CURRENCY = (process.env['BILLING_CURRENCY'] || 'brl').toLowerCase()

export interface CreditsPack {
  lookupKey: string
  priceId: string
  amountCents: number
  currency: string
}

/**
 * Retorna o Stripe customer do usuário, criando-o (e persistindo o id em
 * `billing_customers`) na primeira vez. Veja STRIPE_SETUP.md para o SQL da tabela.
 */
export async function getOrCreateCustomer(userId: string, email: string | null): Promise<string> {
  const { data } = await supabase
    .from('billing_customers')
    .select('stripe_customer_id')
    .eq('user_id', userId)
    .maybeSingle()

  const existing = (data as { stripe_customer_id?: string } | null)?.stripe_customer_id
  if (existing) return existing

  const customer = await stripe.customers.create({
    ...(email ? { email } : {}),
    metadata: { userId },
  })

  const { error } = await supabase
    .from('billing_customers')
    .insert({ user_id: userId, stripe_customer_id: customer.id })
  if (error) throw new Error(`Falha ao salvar billing_customers: ${error.message}`)

  return customer.id
}

/** Saldo de créditos em centavos (Customer Balance da Stripe; negativo na Stripe = crédito). */
export async function getBalanceCents(customerId: string): Promise<number> {
  const customer = await stripe.customers.retrieve(customerId)
  if (customer.deleted) throw new Error('Stripe customer foi deletado')
  return -(customer.balance ?? 0)
}

/** Packs de crédito disponíveis, resolvidos a partir das lookup keys no env. */
export async function listCreditsPacks(): Promise<CreditsPack[]> {
  const keys = (process.env['STRIPE_CREDITS_PACK_LOOKUP_KEYS'] || '')
    .split(',')
    .map((key) => key.trim())
    .filter(Boolean)
  if (keys.length === 0) return []

  const prices = await stripe.prices.list({ lookup_keys: keys, active: true, limit: 100 })
  return prices.data
    .filter((price) => price.lookup_key && price.unit_amount != null)
    .map((price) => ({
      lookupKey: price.lookup_key as string,
      priceId: price.id,
      amountCents: price.unit_amount as number,
      currency: price.currency,
    }))
    .sort((a, b) => a.amountCents - b.amountCents)
}

/** Cria a Checkout Session de top-up e retorna a URL hospedada da Stripe. */
export async function createCheckoutSession(params: {
  customerId: string
  userId: string
  priceId: string
  appUrl: string
}): Promise<string> {
  const metadata = { userId: params.userId }
  const session = await stripe.checkout.sessions.create({
    customer: params.customerId,
    mode: 'payment',
    line_items: [{ price: params.priceId, quantity: 1 }],
    success_url: `${params.appUrl}/billing?status=success&session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${params.appUrl}/billing?status=canceled`,
    metadata,
    payment_intent_data: { metadata },
  })

  if (!session.url) throw new Error('Stripe não retornou URL de checkout')
  return session.url
}

export function constructWebhookEvent(rawBody: Buffer, signature: string): Stripe.Event {
  const webhookSecret = process.env['STRIPE_WEBHOOK_SECRET']
  if (!webhookSecret) throw new Error('STRIPE_WEBHOOK_SECRET é obrigatório')
  return stripe.webhooks.constructEvent(rawBody, signature, webhookSecret)
}

async function alreadyGranted(customerId: string, paymentIntentId: string): Promise<boolean> {
  const txs = await stripe.customers.listBalanceTransactions(customerId, { limit: 100 })
  return txs.data.some((tx) => tx.amount < 0 && tx.metadata?.['payment_intent_id'] === paymentIntentId)
}

/**
 * Credita o saldo no Customer Balance de forma idempotente (por payment intent).
 * Stripe usa amount negativo para crédito a favor do cliente.
 */
export async function grantCredits(params: {
  customerId: string
  amountCents: number
  paymentIntentId: string
  userId?: string
}): Promise<void> {
  if (await alreadyGranted(params.customerId, params.paymentIntentId)) return

  await stripe.customers.createBalanceTransaction(
    params.customerId,
    {
      amount: -params.amountCents,
      currency: CURRENCY,
      description: 'Compra de créditos',
      metadata: {
        payment_intent_id: params.paymentIntentId,
        ...(params.userId ? { user_id: params.userId } : {}),
      },
    },
    { idempotencyKey: `balance_topup_${params.paymentIntentId}` }
  )
}
