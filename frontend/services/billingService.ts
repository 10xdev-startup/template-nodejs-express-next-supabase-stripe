import { supabase } from "@/lib/supabaseClient"

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3001"

export type CreditsPack = {
  lookupKey: string
  priceId: string
  amountCents: number
  currency: string
}

export type BillingStatus = {
  balanceCents: number
  packs: CreditsPack[]
}

async function authHeader(): Promise<Record<string, string>> {
  const { data } = await supabase.auth.getSession()
  const token = data.session?.access_token
  if (!token) throw new Error("not-authenticated")
  return { Authorization: `Bearer ${token}` }
}

export async function getBillingStatus(): Promise<BillingStatus> {
  const headers = await authHeader()
  const res = await fetch(`${API_URL}/api/billing/status`, { headers })
  if (!res.ok) throw new Error("Falha ao consultar saldo")
  return res.json()
}

export async function startCheckout(priceId: string): Promise<string> {
  const headers = await authHeader()
  const res = await fetch(`${API_URL}/api/billing/checkout`, {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify({ priceId }),
  })
  if (!res.ok) throw new Error("Falha ao iniciar checkout")
  const data = (await res.json()) as { url: string }
  return data.url
}
