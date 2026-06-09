# 💳 Setup de Billing com Stripe (créditos)

Este template traz um **billing por créditos** pronto: o usuário compra um pack via
Stripe Checkout, o valor vira **saldo no Customer Balance** da Stripe, e seu app debita
desse saldo conforme o uso. Sem assinatura, sem invoice mensal.

```
Compra (Checkout) ──> webhook checkout.session.completed ──> createBalanceTransaction
                                                              (credita o Customer Balance)
Saldo ──> GET /api/billing/status  (lê customer.balance da Stripe)
```

> O **saldo é a fonte da verdade na Stripe** — o backend nunca "inventa" saldo, só lê e credita.

---

## 0. Pré-requisitos

- Conta na [Stripe](https://dashboard.stripe.com) (use **modo de teste** primeiro).
- Projeto no [Supabase](https://supabase.com) com **Auth** habilitado (o billing é por usuário).
- [Stripe CLI](https://docs.stripe.com/stripe-cli) instalada (`stripe`), `curl` e `jq`.
- `.env` preenchidos (`backend/.env` e `frontend/.env.local`) — modelos em `.env.example`.

---

## 1. Banco — tabela de mapeamento (Supabase)

O backend guarda qual Stripe customer pertence a cada usuário. Rode no **SQL Editor** do Supabase:

```sql
create table if not exists billing_customers (
  user_id uuid primary key references auth.users(id) on delete cascade,
  stripe_customer_id text unique not null,
  created_at timestamptz default now()
);
```

---

## 2. Dashboard da Stripe — produto e packs de crédito

Cada "pack" é um **Price** de um produto. A `lookup_key` é como o backend encontra o Price.

1. **Produtos → Adicionar produto** → nome `Créditos` (ou o que quiser).
2. Para cada pack, crie um **Price** (one-time / "Preço único"):
   - Pack R$ 10 → valor `10,00 BRL` → **lookup key**: `credits_10`
   - Pack R$ 25 → valor `25,00 BRL` → **lookup key**: `credits_25`
   - Pack R$ 50 → valor `50,00 BRL` → **lookup key**: `credits_50`
3. Anote as lookup keys — elas vão em `STRIPE_CREDITS_PACK_LOOKUP_KEYS`.

> A **moeda dos Prices** deve bater com `BILLING_CURRENCY` no backend (default `brl`).

### Alternativa por CLI (cria produto + price com lookup key)

```bash
# 1) Cria o produto e captura o id
PROD=$(stripe products create --name "Créditos" | jq -r .id)

# 2) Cria um Price de R$10 com lookup key 'credits_10'
stripe prices create \
  --product "$PROD" \
  --unit-amount 1000 \
  --currency brl \
  --lookup-key credits_10
# Repita com 2500/credits_25 e 5000/credits_50
```
- `--unit-amount` é em **centavos** (1000 = R$ 10,00).
- `--lookup-key` é o identificador estável que o backend usa para achar o Price.

---

## 3. Webhook — para creditar o saldo após o pagamento

A Stripe avisa o backend quando um pagamento conclui. Endpoint: **`/api/billing/webhook`**.

### Em desenvolvimento (recomendado): Stripe CLI

```bash
# Encaminha os eventos da Stripe para o seu backend local
stripe listen --forward-to localhost:3001/api/billing/webhook
```
- O comando imprime um **`whsec_...`** → cole em `STRIPE_WEBHOOK_SECRET` no `backend/.env`.
- Deixe esse terminal aberto enquanto desenvolve. Ele assina cada evento com esse segredo.

### Em produção: criar o endpoint na conta

```bash
SK="$STRIPE_SECRET_KEY"
curl -s https://api.stripe.com/v1/webhook_endpoints -u "$SK:" \
  -d url="https://SEU_BACKEND/api/billing/webhook" \
  -d 'enabled_events[]=checkout.session.completed' \
  | jq '{id, url, secret, enabled_events}'
```
- O `secret` retornado (`whsec_...`) vai em `STRIPE_WEBHOOK_SECRET` no ambiente de produção.
- Só precisamos do evento **`checkout.session.completed`** para este fluxo.

**Listar webhooks existentes** (auditoria):
```bash
curl -s https://api.stripe.com/v1/webhook_endpoints -u "$STRIPE_SECRET_KEY:" \
  | jq '.data[] | {id, url, status, enabled_events}'
```

---

## 4. Variáveis de ambiente

`backend/.env` (copie de `backend/.env.example`):

| Variável | O que é |
|---|---|
| `STRIPE_SECRET_KEY` | Chave secreta (`sk_test_...` em teste). Dashboard → Developers → API keys. |
| `STRIPE_WEBHOOK_SECRET` | `whsec_...` do passo 3. |
| `STRIPE_CREDITS_PACK_LOOKUP_KEYS` | CSV das lookup keys dos packs (ex.: `credits_10,credits_25,credits_50`). |
| `BILLING_CURRENCY` | Moeda do balance/Prices (default `brl`). |
| `APP_URL` | URL do frontend, para os redirects de success/cancel. |

`frontend/.env.local` (copie de `frontend/.env.example`):

| Variável | O que é |
|---|---|
| `NEXT_PUBLIC_API_URL` | URL do backend (`http://localhost:3001`). |
| `NEXT_PUBLIC_SUPABASE_URL` | URL do projeto Supabase. |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Anon key do Supabase (login). |

> ⚠️ **Nunca** versione `.env` reais nem ecoe `sk_...`/`whsec_...` em logs.

---

## 5. Rodar e testar

```bash
# 1) Backend (porta 3001) e, em outro terminal, o frontend (porta 3000)
cd backend && npm run dev
cd frontend && npm run dev

# 2) Em um terceiro terminal, encaminhe os webhooks (dev)
stripe listen --forward-to localhost:3001/api/billing/webhook
```

Fluxo manual:
1. Abra `http://localhost:3000/billing`, entre com o usuário (Supabase Auth).
2. Clique em um pack → você cai no Checkout da Stripe.
3. Use o cartão de teste **`4242 4242 4242 4242`**, validade futura, CVC qualquer.
4. Após pagar, o webhook credita o saldo; volte para `/billing` e veja o saldo atualizado.

**Disparar um evento de teste sem pagar** (valida o handler do webhook):
```bash
stripe trigger checkout.session.completed
```

**Conferir o saldo de um customer direto na Stripe**:
```bash
# customer.balance negativo = crédito a favor do cliente
curl -s "https://api.stripe.com/v1/customers/CUS_ID" -u "$STRIPE_SECRET_KEY:" \
  | jq '{id, balance, currency}'
```

---

## 6. Como funciona (resumo técnico)

| Camada | Arquivo | Papel |
|---|---|---|
| Serviço | `backend/src/services/stripeService.ts` | customer, saldo, packs, checkout, webhook, grant idempotente |
| Controller | `backend/src/controllers/billingController.ts` | `GET /status`, `POST /checkout`, `POST /webhook` |
| Rotas | `backend/src/routes/billingRoutes.ts` | monta as rotas autenticadas |
| Auth | `backend/src/middleware/auth.ts` | valida o JWT do Supabase e injeta `req.user` |
| Frontend | `frontend/app/(dashboard)/billing/page.tsx` | mostra saldo + packs e dispara o checkout |

- **Idempotência:** `grantCredits` checa se já existe uma balance transaction para aquele
  `payment_intent` antes de creditar — webhook reentregue não credita em dobro.
- **Webhook com raw body:** a rota do webhook é montada **antes** do `express.json()`
  (em `index.ts`), porque a verificação de assinatura precisa do corpo cru.
- **Débito de uso:** para gastar o saldo, chame no backend
  `stripe.customers.createBalanceTransaction(customerId, { amount: <centavos_positivos>, currency })`
  (amount **positivo** debita). Plugue isso onde seu app consome créditos.
