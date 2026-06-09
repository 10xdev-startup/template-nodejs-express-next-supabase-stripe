"use client"

import { useCallback, useEffect, useState } from "react"
import { Loader2, Wallet } from "lucide-react"
import { toast } from "sonner"
import { supabase } from "@/lib/supabaseClient"
import { getBillingStatus, startCheckout, type CreditsPack } from "@/services/billingService"

function formatMoney(cents: number, currency: string): string {
  return (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: currency.toUpperCase() })
}

export default function BillingPage() {
  const [authed, setAuthed] = useState<boolean | null>(null)
  const [loading, setLoading] = useState(true)
  const [balanceCents, setBalanceCents] = useState(0)
  const [packs, setPacks] = useState<CreditsPack[]>([])
  const [buyingId, setBuyingId] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      setLoading(true)
      const status = await getBillingStatus()
      setBalanceCents(status.balanceCents)
      setPacks(status.packs)
    } catch (err) {
      if (err instanceof Error && err.message === "not-authenticated") return
      toast.error("Falha ao carregar billing")
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      const isAuthed = Boolean(data.session)
      setAuthed(isAuthed)
      if (isAuthed) void load()
      else setLoading(false)
    })
  }, [load])

  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    if (params.get("status") === "success") toast.success("Pagamento concluído! Atualizando saldo...")
    if (params.get("status") === "canceled") toast.info("Checkout cancelado")
  }, [])

  const handleBuy = async (pack: CreditsPack) => {
    try {
      setBuyingId(pack.priceId)
      const url = await startCheckout(pack.priceId)
      window.location.assign(url)
    } catch {
      toast.error("Não foi possível iniciar o checkout")
      setBuyingId(null)
    }
  }

  const signIn = async () => {
    await supabase.auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: `${window.location.origin}/billing` },
    })
  }

  return (
    <div className="mx-auto w-full max-w-2xl space-y-6 p-2">
      <div>
        <h1 className="text-xl font-bold text-foreground">Billing</h1>
        <p className="text-sm text-muted-foreground">Compre créditos para usar no seu app.</p>
      </div>

      {authed === false ? (
        <div className="rounded-xl border border-border bg-card p-6 text-center shadow-sm">
          <p className="text-sm text-muted-foreground">Entre para ver seu saldo e comprar créditos.</p>
          <button
            type="button"
            onClick={signIn}
            className="mt-4 inline-flex h-10 items-center justify-center rounded-md bg-primary px-5 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Entrar com Google
          </button>
        </div>
      ) : loading ? (
        <div className="flex items-center gap-2 py-10 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Carregando...
        </div>
      ) : (
        <>
          <div className="rounded-xl border border-border bg-card p-5 shadow-sm">
            <div className="flex items-center gap-2 text-muted-foreground">
              <Wallet className="h-4 w-4" />
              <span className="text-sm">Saldo disponível</span>
            </div>
            <div className="mt-2 text-3xl font-bold tracking-tight text-foreground">
              {formatMoney(balanceCents, packs[0]?.currency ?? "brl")}
            </div>
          </div>

          <div>
            <h2 className="mb-2 text-sm font-semibold text-foreground">Comprar créditos</h2>
            {packs.length === 0 ? (
              <p className="rounded-lg border border-dashed border-border p-4 text-sm text-muted-foreground">
                Nenhum pack configurado. Crie os Prices na Stripe e preencha STRIPE_CREDITS_PACK_LOOKUP_KEYS
                (ver STRIPE_SETUP.md).
              </p>
            ) : (
              <div className="grid gap-3 sm:grid-cols-3">
                {packs.map((pack) => (
                  <button
                    key={pack.priceId}
                    type="button"
                    onClick={() => handleBuy(pack)}
                    disabled={buyingId !== null}
                    className="flex flex-col items-center rounded-xl border border-border bg-card p-5 shadow-sm transition-colors hover:border-primary/40 disabled:opacity-60"
                  >
                    <span className="text-2xl font-bold tracking-tight text-foreground">
                      {formatMoney(pack.amountCents, pack.currency)}
                    </span>
                    <span className="mt-2 inline-flex h-8 items-center rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground">
                      {buyingId === pack.priceId ? "Redirecionando..." : "Comprar"}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  )
}
