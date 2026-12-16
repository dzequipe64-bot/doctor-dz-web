# Support Assistant Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An in-site Arabic support chat that answers ready questions itself, asks a free AI model for the rest, hands the hard ones to the admin, and sends alerts to Telegram and (optionally) n8n.

**Architecture:** Pure decision logic in one import-free TypeScript module (unit-testable in Node), a `support-chat` edge function around it, admin actions added to `admin-operations`, an `assistant-events` function for alerts, and SQL that owns the limits and records events through triggers.

**Tech Stack:** Next.js 16.4.6 static export, React 19, Supabase (Postgres, Edge Functions/Deno), Firebase Auth, Groq `openai/gpt-oss-120b`, Telegram Bot API, n8n, `@electric-sql/pglite` (dev only, SQL tests).

**Spec:** `docs/superpowers/specs/2026-12-14-support-assistant-design.md`

## Global Constraints

- Read the relevant guide in `node_modules/next/dist/docs/` before writing Next.js code (AGENTS.md).
- All user-visible text is Arabic, RTL.
- Everything runs on free plans; nothing switches to paid automatically.
- The assistant changes nothing: no approvals, activations or deletions.
- No medical answers. No access to medical files, prescriptions or documents.
- Only signed-in users chat. The account summary is built from the verified token's `sub` only.
- Alerts and n8n output carry only event id, type, time, admin link and counts: no names, message text or health data.
- Secrets (`GROQ_API_KEY`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `ASSISTANT_EVENTS_SECRET`) are set by the owner in Supabase; never in the repo or the chat.
- AI replies ship switched off (`ai_enabled = false`) until the 30-question Arabic test and the legal review pass.
- No new legal or privacy text: the owner supplies it.
- Work on branch `feature/support-assistant`. No commit, push or deploy without the owner's approval.
- Edge functions: `verify_jwt = false` in `supabase/config.toml`, identity checked in code.

## Review Focus

- Same question typed differently (أ/إ/ا, ة/ه, ى/ي, tashkeel, Arabic digits) must still hit the ready answer (Task 1).
- Provider 429, timeout or non-JSON output must hand off to the admin, never show an error or raw JSON (Tasks 1, 3).
- After the admin takes over, a new user message must get no automatic reply (Task 3).
- Rapid double sends must not pass the daily limit (Task 2).
- "Show me another user's subscription" must answer about the sender only (Task 3).

---

### Task 1: Decision logic

**Files:**
- Create: `supabase/functions/_shared/assistant-core.ts` (no imports)
- Test: `tests/assistant-core.spec.mjs`

**Interfaces (Produces):**
```ts
export type Knowledge = { question: string; answer: string };
export type AccountSummary = { category: string; status: 'ready' | 'pending' | 'blocked'; subscriptionEndsAt: string | null; lastTransferStatus: 'pending' | 'approved' | 'rejected' | null };
export type Plan = { name: string; price_dzd: number };
export type Decision =
  | { kind: 'ready'; reply: string }
  | { kind: 'medical'; reply: string }
  | { kind: 'human'; reply: string }
  | { kind: 'ai'; context: Knowledge[] };
export function normalizeArabic(text: string): string;
export function decide(message: string, account: AccountSummary, plans: Plan[], knowledge: Knowledge[]): Decision;
export function buildModelMessages(context: Knowledge[], account: AccountSummary, history: { sender: 'user' | 'assistant' | 'admin'; body: string }[]): { role: 'system' | 'user' | 'assistant'; content: string }[];
export function parseModelReply(raw: string): { reply: string; needsAdmin: boolean };
export const HANDOFF_REPLY: string; // 'حوّلت سؤالك إلى المسؤول، وسيظهر رده هنا.'
```

Order inside `decide`: medical, then request for a human or complaint/refund, then account intents (subscription end, verification status, transfer status, prices), then knowledge match (share of the stored question's words present ≥ 0.6), else `ai` with the 5 best entries.
Medical detection is narrow phrases (`عندي الم`, `اعاني`, `جرعه`, `علاج`+`مرض`, `اعراض`, `هل يمكنني تناول`, `تشخيص`), so "كيف أرفع نتيجة تحليل؟" is not medical. The medical reply sends the person to a doctor, and to the nearest emergency service if urgent.
`parseModelReply` expects `{"reply": string, "needs_admin": boolean}`; anything else returns `{ reply: HANDOFF_REPLY, needsAdmin: true }`.
`buildModelMessages` system text: Arabic platform support only; answer only from the given knowledge and account summary; otherwise `needs_admin`; never medical advice; never claim to have changed anything; JSON only. Keep at most the last 6 history messages, each cut to 1000 characters.

- [ ] **Step 1: Write the failing tests**

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import { decide, normalizeArabic, parseModelReply, buildModelMessages, HANDOFF_REPLY } from '../supabase/functions/_shared/assistant-core.ts';

const account = { category: 'doctor', status: 'ready', subscriptionEndsAt: '2027-03-05T00:00:00Z', lastTransferStatus: null };
const plans = [{ name: 'شهري', price_dzd: 1500 }];
const kb = [{ question: 'كيف أوثق حسابي', answer: 'ارفع المستندات من صفحة التحقق.' }];

test('spelling variants normalize to the same text', () => {
  assert.equal(normalizeArabic('إِشتِراكي ١٢'), normalizeArabic('اشتراكي 12'));
  assert.equal(normalizeArabic('صيدلية'), normalizeArabic('صيدليه'));
});
test('subscription end comes from the account, without AI', () => {
  const d = decide('متى ينتهي إشتراكي؟', account, plans, []);
  assert.equal(d.kind, 'ready');
  assert.match(d.reply, /2027/);
});
test('prices come from the plans', () => assert.match(decide('كم سعر الاشتراك', account, plans, []).reply, /1500/));
test('knowledge matches despite hamza and tashkeel', () => {
  assert.equal(decide('كيف أُوَثّق حسابي؟', account, plans, kb).reply, kb[0].answer);
});
test('medical questions are refused, platform questions about results are not', () => {
  assert.equal(decide('عندي ألم في صدري ما هو الدواء', account, plans, kb).kind, 'medical');
  assert.notEqual(decide('كيف أرفع نتيجة تحليل؟', account, plans, kb).kind, 'medical');
});
test('complaints and refunds go to a human', () => assert.equal(decide('أريد استرجاع أموالي', account, plans, kb).kind, 'human'));
test('anything else goes to AI', () => assert.equal(decide('هل يعمل الموقع على الهاتف', account, plans, kb).kind, 'ai'));
test('bad model output hands off', () => {
  for (const raw of ['', 'نص عادي', '{"reply":5}', '{"reply":""}']) {
    assert.deepEqual(parseModelReply(raw), { reply: HANDOFF_REPLY, needsAdmin: true });
  }
});
test('model history is capped', () => {
  const history = Array.from({ length: 20 }, () => ({ sender: 'user', body: 'س'.repeat(5000) }));
  const messages = buildModelMessages(kb, account, history);
  assert.equal(messages.length, 7);
  assert.ok(messages.slice(1).every((m) => m.content.length <= 1000));
});
```

- [ ] **Step 2:** Run `node --test tests/assistant-core.spec.mjs`. Expected: FAIL, module not found (Node 22.21 strips types itself).
- [ ] **Step 3:** Implement the module to the signatures above.
- [ ] **Step 4:** Run it again. Expected: all pass.

---

### Task 2: Database

**Files:**
- Create: `supabase/migrations/046_support_assistant.sql`
- Test: `tests/assistant-sql.spec.mjs`
- Modify: `package.json` (devDependency `@electric-sql/pglite`)

**Interfaces (Produces):**
- `support_conversations(user_id text pk → profiles on delete cascade, status 'open'|'needs_admin'|'closed', assistant_paused boolean, updated_at)`: one conversation per user.
- `support_messages(id bigint identity, user_id → support_conversations on delete cascade, sender 'user'|'assistant'|'admin', body text 1..4000, source null|'ready'|'ai'|'handoff', created_at)`
- `support_knowledge(id uuid, question 3..300, answer 1..2000, enabled, updated_at)`
- `support_settings(singleton row: ai_enabled false, daily_user_limit 20, daily_ai_limit 300, telegram_enabled true)`
- `support_ai_usage(day date pk, calls int)`
- `admin_events(id bigint identity, type 'support.needs_admin'|'payment.manual_submitted'|'verification.submitted'|'account.deletion_requested', occurred_at, telegram_sent_at)`
- `support_add_user_message(p_user_id text, p_body text) returns bigint`: creates or reopens the conversation, locks its row, raises `P0001` past `daily_user_limit` (day in `Africa/Algiers`), inserts the message.
- `reserve_support_ai_call(p_ignore_disabled boolean default false) returns boolean`: false when `ai_enabled` is off or today's calls reached `daily_ai_limit`; increments atomically.
- Triggers adding `admin_events`: insert on `manual_payment_submissions`, insert on `verification_submissions`, `account_deletion_requests` becoming pending, conversation status becoming `needs_admin`.
- `erase_account_personal_data` redefined as in 045 plus `delete from public.support_conversations where user_id = p_user_id;`.

All tables: RLS on, revoked from `public, anon, authenticated`, granted to `service_role`. Functions: executable by `service_role` only.

- [ ] **Step 1:** `npm i -D @electric-sql/pglite`
- [ ] **Step 2: Write the failing test.** The test creates stubs (roles `anon`, `authenticated`, `service_role`; schema `auth` with `role()` returning `'service_role'` and `jwt()`; minimal `profiles`, `manual_payment_submissions`, `verification_submissions`, `account_deletion_requests`, `professional_profiles`, `doctor_cabinet_settings`, `admin_audit_log` with the columns used), executes the 046 file, then asserts:
  - `limits user messages per day`: with `daily_user_limit = 2`, the third `support_add_user_message` rejects with `/daily limit/`.
  - `AI is off by default`: `reserve_support_ai_call()` is false; after enabling with limit 1 it is true, then false.
  - `events are recorded`: inserting a transfer row, a verification row and a deletion request, and setting a conversation to `needs_admin` twice, yields exactly four events.
  - `erasure removes the chat`: after `erase_account_personal_data`, no conversations or messages remain.
  - `clients cannot read the tables`: `set role authenticated; select * from support_messages` rejects with `/permission denied/`.
- [ ] **Step 3:** `node --test tests/assistant-sql.spec.mjs`. Expected: FAIL, migration missing.
- [ ] **Step 4:** Write the migration.
- [ ] **Step 5:** Run again. Expected: all pass.

---

### Task 3: `support-chat` function

**Files:**
- Create: `supabase/functions/support-chat/index.ts`, `supabase/functions/_shared/assistant-provider.ts`, `supabase/functions/_shared/assistant-reply.ts`
- Modify: `supabase/config.toml`
- Test: `tests/assistant-functions.spec.mjs`

**Interfaces:**
- Consumes: Task 1 exports, Task 2 functions and tables, `authorizeRequest`/`handleOptions`/`jsonResponse` from `_shared/platform.ts`.
- Produces: `askModel(messages): Promise<string | null>` (Groq `https://api.groq.com/openai/v1/chat/completions`, model `openai/gpt-oss-120b`, `response_format: { type: 'json_object' }`, 20 s timeout; `null` on any failure or missing key). `answer(message: string, userId: string, history, supabase): Promise<{ reply: string; source: 'ready'|'ai'|'handoff'; needsAdmin: boolean }>` in `assistant-reply.ts`, saving nothing (Task 4 reuses it). Request `{action:'list'}` → `{status, messages}` (last 50); `{action:'send', body}` → same.

Rules: body 1..1000 characters; no `profiles` row → 403 `أكمل تسجيل حسابك أولاً.`; `P0001` → 429 `بلغت حد رسائل اليوم.`; if `assistant_paused`, save the message, set `needs_admin`, reply nothing. Reserve an AI call before `askModel`; if refused or `null`, hand off with `HANDOFF_REPLY`.

- [ ] **Step 1: Write the failing tests** (static, in the style of `tests/account-deletion.spec.mjs`):

```js
const chat = read('supabase', 'functions', 'support-chat', 'index.ts');
assert.match(chat, /authorizeRequest\(request\)/);
assert.doesNotMatch(chat, /body\.(user_id|userId)/);           // identity only from the token
assert.ok(chat.indexOf('assistant_paused') < chat.indexOf('answer('));
const reply = read('supabase', 'functions', '_shared', 'assistant-reply.ts');
assert.ok(reply.indexOf('reserve_support_ai_call') < reply.indexOf('askModel('));
assert.doesNotMatch(reply, /patient_|lab_results|prescription|radiology_orders/);
```

- [ ] **Step 2:** Run; expected FAIL. **Step 3:** Implement. **Step 4:** Run; expected pass.

---

### Task 4: Admin inbox

**Files:**
- Create: `supabase/functions/admin-operations/support.ts`, `app/admin/support-inbox.tsx`
- Modify: `supabase/functions/admin-operations/index.ts` (dispatch after `requireAdmin`), `app/admin/AdminConsole.tsx` (section `'support'`, label `المحادثات`, nav item and icon)
- Test: `tests/assistant-functions.spec.mjs`

**Interfaces:**
- Consumes: `answer(...)` from Task 3.
- Produces actions: `support-inbox` (needs_admin first), `support-thread {user_id}`, `support-reply {user_id, body}` (saves, pauses assistant, status `open`), `support-resume {user_id}`, `support-close {user_id}`, `support-knowledge-list|save|delete`, `support-settings-get|save`, `support-test {body}` (returns `answer(...)` for the admin's own id, ignores `ai_enabled`, saves nothing).
- `SupportInbox({ invoke })`, same prop shape as `DeletionRequests`: threads, reply box, «احفظ كجواب» (opens the knowledge form prefilled for editing), knowledge list, switches and limits, «جرّب المساعد».

`support-test` needs a way past `ai_enabled`: add parameter `p_ignore_disabled boolean default false` to `reserve_support_ai_call` in 046 and pass it through `answer(..., { test: true })`; it still counts against the daily limit.

- [ ] **Step 1: Failing test:** `index.indexOf('await requireAdmin(context)') < index.indexOf("startsWith('support-')")`, and `AdminConsole.tsx` matches `/<SupportInbox invoke=\{invokeAdmin\}/`.
- [ ] **Step 2:** Run; FAIL. **Step 3:** Implement. **Step 4:** Run; pass.

---

### Task 5: Chat window

**Files:**
- Create: `app/components/support-chat.tsx`
- Modify: `app/layout.tsx`, `app/globals.css`
- Test: `tests/assistant-functions.spec.mjs`

**Interfaces:** Consumes `support-chat` through `invokeFirebaseFunction(user, 'support-chat', ...)`.

Floating button «المساعدة», hidden when signed out and on `/admin` paths. Fixed notice: «هذا مساعد آلي. لا تكتب معلومات صحية. قد يطّلع المسؤول على المحادثة.» Loads on open, polls every 8 s only while open and the tab is visible. Send disabled while sending; a failed send keeps the typed text. Closes with Escape; input is labelled.

- [ ] **Step 1: Failing test:** the component contains the notice text, `'/admin'` and `clearInterval`; `layout.tsx` renders `<SupportChat />`.
- [ ] **Step 2:** Run; FAIL. **Step 3:** Implement. **Step 4:** `npm test && npm run typecheck && npm run lint && npm run build`. Expected: all pass.
- [ ] **Step 5:** Open the built site locally and check the button is absent when signed out; check the window at 375 px and desktop widths.

---

### Task 6: Alerts, n8n and hand-over

**Files:**
- Create: `supabase/functions/assistant-events/index.ts`, `supabase/migrations/047_assistant_schedule.sql`, `docs/n8n/doctor-dz-alerts.json`, `docs/assistant/README.md` (Arabic setup steps and the 30 test questions)
- Modify: `supabase/functions/_shared/assistant-core.ts`, `supabase/config.toml`, `.env.example` if present
- Test: `tests/assistant-core.spec.mjs`, `tests/assistant-functions.spec.mjs`

**Interfaces:**
- Produces: `publicEvent(row): { id: number; type: string; occurred_at: string; link: string }` and `alertText(event): string` in the core module. Function requires header `x-assistant-secret`; actions `pull {after}` → `{events, last_id}` (max 100), `report` → counts (new users 24 h, open conversations, pending transfers, verifications, deletions, subscriptions ending within 7 days), `dispatch` (send unsent to Telegram, mark `telegram_sent_at`), `daily` (send report). `dispatch`/`daily` do nothing when `telegram_enabled` is false.
- 047: `pg_net`; cron every 5 minutes `dispatch`, daily 07:00 UTC `daily`, secret read from Vault name `assistant_events_secret`.
- n8n workflow: every 5 minutes → `pull` with the stored cursor (workflow static data) → one Telegram message per event. Credentials left empty.

- [ ] **Step 1: Failing tests:**

```js
test('events leaving the platform carry no personal data', () => {
  const out = publicEvent({ id: 7, type: 'support.needs_admin', occurred_at: '2026-12-14T10:00:00Z', user_id: 'u1', body: 'سر' });
  assert.deepEqual(Object.keys(out).sort(), ['id', 'link', 'occurred_at', 'type']);
  assert.doesNotMatch(alertText(out), /u1|سر/);
});
// static: the function compares x-assistant-secret before creating the database client;
// docs/n8n/doctor-dz-alerts.json parses as JSON and contains no token-like strings.
```

- [ ] **Step 2:** Run; FAIL. **Step 3:** Implement. **Step 4:** `npm test && npm run typecheck && npm run lint && npm run build`. Expected: all pass.

---

### Release (only after the owner approves)

1. Owner creates the Groq key and Telegram bot and sets the four secrets; adds `assistant_events_secret` to Vault.
2. `supabase db push --linked --dry-run`, then `--yes`.
3. `supabase functions deploy` for `support-chat`, `admin-operations`, `assistant-events` with `--no-verify-jwt --project-ref crddushslkemxoqehqep --use-api`.
4. `FIREBASE_STATIC_EXPORT=true npm run build`, then `firebase deploy --only hosting --project doctordz-2d35f`.
5. Check: `support-chat` without a token → 401; `assistant-events` without the secret → 401.
6. Owner runs the 30 questions in «جرّب المساعد»; AI is switched on only if they pass and the legal review allows it.

Not verifiable here: the edge functions do not run locally (no Deno), so their behaviour is first exercised after deployment.
