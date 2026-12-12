# ExecAI authorization, approvals and execution

What ExecAI may do, who decides, and how each operation is carried out and recorded. This is the implementation report for the "Enterprise Authorization, Autonomous Execution and Risk-Based Approval Framework" work (December 2026).

## The core rule: permissions and approvals are two separate questions

| Question | Answered by | Possible answers |
|---|---|---|
| **Permission:** is this person allowed to do this operation on this record? | `execai/permissions.js` | `AUTHORIZED`, `PERMISSION_DENIED`, `RESOURCE_NOT_FOUND`, `RESOURCE_OUT_OF_SCOPE`, `POLICY_BLOCKED`, `UNSUPPORTED_ACTION`, `MISSING_INFORMATION`, `INVALID_INPUT` |
| **Approval:** the person is allowed, but does this particular operation also need someone else to authorize it? | `execai/approvalPolicy.js` | none · required (one or two approvers) · blocked (critical) |

The approval question is only asked after the permission answer is `AUTHORIZED`. An approval never grants a permission. The requester must still hold every permission when the approved action finally runs, and the approver must hold it too.

## 1. Where ExecAI started, and its limits

ExecAI already had some of this in place:
- a tool loop (`assistant.service.js`);
- a registry of 18 domain actions (`assistant.actions.js`), each with its own input validation and permission keys;
- generic `create_record` / `update_record` tools;
- read views;
- a general approvals module.

Its limits:

- **No risk model.** Anything consequential (closing a deal, sending a campaign, changing a role) was simply left out, so ExecAI couldn't even prepare it.
- **Authorization checks were scattered** across the generic tools, the actions and the service.
- **Errors weren't distinguished.** Missing information, permission refusals and validation errors all came back as "This action was not authorized or could not be completed."
- **No verification.** A write was reported done when the service returned, not when it was confirmed saved.
- **No idempotency.** A retried tool call created a duplicate.
- **Writes were withdrawn after the first turn,** so multi-step work couldn't finish.
- **Approvals weren't tied to execution.** Approvals existed for records, but nothing bound an approval to an exact operation or ran it afterwards.
- **No enterprise controls:** no kill switch, no per-module switch-off, no bulk limits.
- **No execution ledger.** There were only free-text audit lines.

## 2. Files inspected

- **ExecAI:** `assistant.service.js`, `assistant.actions.js`, `assistant.policy.js`, `assistant.solutions.js`, `assistant.controller.js`
- **Approvals:** `approvals.service.js`, `approvals.routes.js`
- **Access and RBAC:** `access.policy.js`, `access.middleware.js`, `permission.middleware.js`, `permission.catalog.js`
- **Records API:** `api.resources.js`, `api.service.js`
- **Services:**
  - CRM: `crm.service.js`
  - Marketing email: `email.service.js`
  - Users: `users.controller.js` / `users.service.js`
  - Network and Business Services services
- **Workers:** `workflows.actions.js` (approver resolution), the existing worker pattern in `server.js`
- **Errors:** `lib/errors.js`
- **Frontend:** `ExecAIWorkbench.jsx`, `Approvals.jsx`

## 3. Files created or changed

### Created

| File | What it is |
|---|---|
| `backend/src/modules/execai/permissions.js` | Permission resolver: the authorization hierarchy |
| `backend/src/modules/execai/approvalPolicy.js` | Risk classifier and approval requirement |
| `backend/src/modules/execai/engine.js` | Execution engine, ledger, idempotency, verification, execution of approved operations |
| `backend/src/modules/execai/approvals.js` | Approval manager: binding, eligible approvers, expiry |
| `backend/src/modules/execai/policy.service.js` | Enterprise ExecAI policy and kill switch |
| `backend/src/modules/execai/recordActions.js` | Generic record tools as registry actions |
| `backend/src/modules/execai/worker.js` | Expiry, crash recovery, stuck-run handling |
| `backend/src/modules/execai/execai.routes.js` | `/api/execai` routes |
| `backend/src/modules/assistant/assistant.context.js` | Screen context |
| `backend/prisma/migrations/20261208100000_execai_authorization/` | Database migration |
| `backend/test/execaiAuthorization.test.mjs` | 36 tests |
| `frontend/src/components/execai/ExecAIControls.jsx` | Admin controls panel |

### Changed

- **Backend:**
  - `assistant.actions.js`: the registry now carries risk, `authorize`, `verify` and `consequences`, and has 11 new actions.
  - `assistant.service.js`: every write goes through the engine; run states; multi-step turns; phase events; screen context.
  - `assistant.policy.js`: chat payload validation.
  - `assistant.controller.js`
  - `approvals.service.js`: ExecAI binding, "request changes", visibility, execution on approval.
  - `approvals.routes.js`: field allow-list.
  - `users.service.js` / `users.controller.js`: invite and role change are now a shared service.
  - `crm.service.js`: tasks keep an explicit deal link.
  - `permission.catalog.js`: wording.
  - `routes/index.js`, `server.js`
  - Two existing test files, updated to the new contract.
- **Frontend:**
  - `ExecAIWorkbench.jsx`: statuses, phases, approval and outcome cards, screen context, Controls tab.
  - `Approvals.jsx`: ExecAI details, "Request changes", new statuses.
  - `services/api.js`

## 4. Permission architecture

The hierarchy is checked in this order, and a lower level never overrides a higher one:

1. **Platform**
   - Prohibited operations (below) always return `POLICY_BLOCKED`.
   - `EXECAI_WRITES_DISABLED=true` stops every ExecAI write on the platform.
2. **Tenant isolation**
   - The tenant and user always come from the session.
   - No action accepts a tenant field; an unknown field is rejected as `INVALID_INPUT`.
   - Every target is looked up with `tenantId` and runs inside the Prisma tenant guard.
3. **Enterprise policy:** the kill switch, and modules switched off for ExecAI.
4. **Role and permissions**
   - Effective access is plan ∩ department, then the action's permission key (or administrator role for workspace actions).
   - It uses the existing `Permission` / `RolePermission` tables. There is no second RBAC system.
5. **Resource access:** each action's `authorize` checks that the target exists in the tenant, ownership (with an `elevated` permission for colleagues' work), and state (for example, a deal that's already closed).

Missing information is checked after the permission check and before input validation. So someone who can't perform an action is told that, rather than asked for details, and someone who can is asked only for the fields that are actually missing.

ExecAI has no permissions of its own. `currentContext()` reloads the requester's role, department, plan and permissions from the database before an approved action runs, so revoking a permission takes effect immediately.

## 5. Action registry coverage

There are 29 domain actions plus generic record create/update for the resources the caller may write. There are also 8 prohibited operations. `GET /api/execai/actions` lists them for the signed-in user, with:
- required and optional fields;
- the permission needed;
- risk;
- approval requirement;
- whether the user is allowed.

| Action | Module | Risk | Approval | Status |
|---|---|---|---|---|
| `crm_create_task` | CRM | low (moderate if assigned to a colleague) | no | **Fully operational** |
| `crm_bulk_create_tasks` | CRM | low, moderate with colleagues, **high above the bulk limit** | above limit | **Fully operational**; above the limit, Operational — Approval Required |
| `crm_update_task` | CRM | low own / moderate colleague's | no | **Fully operational** |
| `crm_complete_task` | CRM | low own / moderate colleague's | no | **Fully operational** |
| `crm_reassign_task` | CRM | moderate | no | **Fully operational** |
| `crm_schedule_meeting` | CRM | low | no | **Fully operational** (Zoom: Operational — External Integration Required) |
| `crm_create_lead` | CRM | low | no | **Fully operational** |
| `crm_update_lead` | CRM | moderate | policy | **Fully operational** |
| `crm_link_contact` | CRM | moderate | policy | **Fully operational** |
| `crm_convert_lead` | CRM | moderate | policy | **Fully operational** |
| `crm_close_deal` | CRM | **high** | **always** | **Operational — Approval Required** |
| `crm_add_account_note` | CRM | low | no | **Fully operational** |
| `record.create/update:contacts` | CRM | low / moderate | policy for updates | **Fully operational** |
| `record.create/update:tasks`, `opportunities`, `tickets`, `campaigns`, `projects`, `team-tasks` | various | low / moderate | policy for updates | **Fully operational** (within what the caller's role may write) |
| `marketing_create_audience` (draft) | Marketing | low | no | **Fully operational** |
| `marketing_create_experiment` (draft) | Marketing | low | no | **Fully operational** |
| `marketing_draft_email_campaign` | Marketing | low | no | **Fully operational** |
| `marketing_update_email_draft` | Marketing | moderate | policy | **Fully operational** |
| `marketing_send_email_campaign` | Marketing | **high** | **always** | **Operational — Approval Required + External Integration Required.** Needs Resend, a verified sending domain and a consented audience. The failure path is tested; a real send was not run here. Success means "submitted", not "delivered". |
| `network_acknowledge_alert` | Network | moderate | policy | **Fully operational** |
| `network_open_incident` | Network | low | no | **Fully operational** |
| `network_request_change` (pending request) | Network | low | no | **Fully operational** |
| `services_*` (goals, SOP draft, projects, team tasks) | Business Services (admin only) | low / moderate | policy | **Fully operational** |
| `workspace_invite_member` | Workspace (admin) | moderate; **high** if the role carries permissions; **critical** for an admin role | high: always | **Fully operational**; privileged roles: Operational — Approval Required; admin roles: **Blocked by Security Policy** |
| `workspace_change_member_role` | Workspace (admin) | **high**; **critical** to or from admin | always | **Operational — Approval Required**; administrator changes: **Blocked by Security Policy** |

**Blocked by Security Policy:** ExecAI refuses these whoever asks, and no setting changes that.

| Operation | ExecAI's reason |
|---|---|
| `workspace_delete_enterprise` | Deleting the enterprise account is done by an administrator in Settings, with its grace period. |
| `workspace_grant_admin` | Making someone an administrator, or a platform administrator, is never done by ExecAI. |
| `execai_change_policy` | ExecAI can't change its own permissions, approval rules or kill switch. |
| `audit_disable` | Audit logging can't be turned off or deleted. |
| `data_mass_erase` | Permanently erasing business data in bulk is done through data governance, not ExecAI. |
| `security_change_auth` | Sign-in, SSO and MFA settings are changed by an administrator directly. |
| `tenant_cross_access` | Another enterprise's information is never accessible. |
| `approval_bypass` | Approval requirements can't be skipped. |

**Not implemented.** These have no tested backend operation for ExecAI to call, so they aren't registered:

| Operation | Note |
|---|---|
| Deleting CRM records | |
| Bulk updates to existing records | |
| Dataset exports | Requests return `UNSUPPORTED_ACTION`. |
| Scheduled reports | The report builder exists, but has no ExecAI action. |
| Social publishing | Marketing Phase 8 hasn't been built. |
| Ad spend | |
| Network configuration changes | Change requests only. |

Read operations are unchanged: `read_solution`, `search_records`, the overview, policy search, and mailbox reads when connected.

## 6. Risk classification rules

| Level | Meaning | Default handling |
|---|---|---|
| 1 low | personal or draft work: own tasks, notes, drafts, new records | runs immediately |
| 2 moderate | changes to existing records, colleagues' work, stage moves | runs immediately and is audited; the enterprise can require approval |
| 3 high | bulk external email, closing deals, access changes, bulk work above the limit | always needs someone else's approval (platform floor) |
| 4 critical | admin roles and the prohibited list | never run by ExecAI |

- The level comes from the registry.
- `riskFor(input, target, policy)` can only **raise** it, for example by bulk size, assigning to a colleague, or whether the role is privileged.
- Any external communication is at least high.
- The model supplies none of this. An input field like `riskLevel` or `approved` is rejected as `INVALID_INPUT`.

## 7. Approval workflow

ExecAI approvals reuse `ApprovalRequest` (`kind = "execai"`), so they appear in the existing Approvals inbox.

Each request stores:
- the action and its exact parameters;
- `paramsHash`, which covers tenant + requester + action + parameters;
- risk, reason and consequences;
- expiry, the run it came from;
- execution status, result and error.

Rules:

- **Who may approve:**
  - Administrators, plus anyone named in the policy.
  - They must themselves hold the permission for the action.
  - They are **never the requester.** The requester is excluded when the request is created and refused again on any decision attempt.
  - If nobody else is eligible, the request is refused up front.
  - A two-person policy needs two different approvers.
- **The binding:**
  - Just before running, the parameters are validated again and re-hashed. Any difference means "Not run: the parameters differ from what was approved."
  - There is no way to edit parameters. "Request changes" closes the request; a changed operation is a new request.
- **Re-checks at run time**, as of that moment:
  - the requester is still active;
  - they hold the permissions;
  - the target exists and is in a valid state;
  - the policy allows it;
  - the risk hasn't gone up.

  The action runs as the requester. The ledger records the approvers.
- **States:**
  - Approval: `pending`, `approved`, `rejected`, `changes_requested`, `expired`, `cancelled`.
  - Execution: `queued`, `executing`, `completed`, `failed`.
- **Deduplication:** an identical pending operation from the same person reuses its existing request.
- **Visibility:** an ExecAI request is visible only to the requester, its approvers and administrators. The `POST /api/approvals` route now accepts only title, summary, record and steps, so nobody can hand-craft an ExecAI request (or `onApprove` actions).

## 8. Execution engine and background work

`requestAction` runs: permission → risk → approval → idempotency → execute → verify → ledger and audit.

- **Idempotency**
  - The same call twice in a run is one operation (key: run + action + parameter hash).
  - An approved operation's key is `approval:<id>`.
  - Both are enforced by a unique index, so concurrent duplicates also collapse into one.
- **Verification**
  - Every write is read back from the database inside the tenant.
  - Actions with specific outcomes have their own check: closed stage, linked contact, role changed, campaign running.
  - "Ran but couldn't be confirmed" is reported as **failed**, never as done.
- **Partial work**
  - A bulk action that partly fails is `PARTIALLY_COMPLETED`, listing what was and wasn't created.
  - A run whose steps mix outcomes is `partially_completed`.
- **Multi-step runs**
  - There are 5 model turns: writes are offered on the first 3, the 4th is read-only, the 5th is the answer.
  - Each write is authorized, classified and verified on its own.
  - The number of writes per request is capped by policy (default 8).
- **Background worker** (`execai/worker.js`, runs every minute):
  - expires overdue approvals;
  - runs approved operations that a restart interrupted (atomic claim + idempotency key);
  - fails operations stuck "executing" for more than 15 minutes, **without retrying**, because they may have partly happened.
- **Not built:** a general job queue for long-running bulk operations. Bulk work here is bounded (100 items) and runs inline. Marketing sends were already queued per recipient by the existing email worker.

## 9. Run states and the interface

- **Run states:**
  - `running`, `completed`, `partially_completed`, `awaiting_approval`, `needs_input`, `failed`;
  - plus `needs_attention` / `unavailable` for the existing model-offline fallback.
  - A question-only run is `needs_input` and is never cached.
- **Live phases** are streamed:
  - understanding the request;
  - checking permissions;
  - preparing for approval;
  - executing;
  - verifying.
- **The reply** is built from verified step outcomes, so the model's text can't claim something happened that didn't.
- **Workbench:**
  - status chips;
  - approval cards (risk, reason, approvers, expiry, link to the request);
  - "not permitted" and "needs information" cards;
  - a "Confirmed saved" badge;
  - a "submitted to provider · delivery not yet confirmed" note for sends.
- **Admin Controls tab:**
  - kill switch;
  - approval rules and limits;
  - modules;
  - two-person actions;
  - named approvers;
  - the action registry;
  - the execution ledger.
- **Approvals page:** for ExecAI requests, shows the exact operation (action, parameters, consequences, reason, risk, expiry), its execution result, and a "Request changes" button.

## 10. Security improvements

- **Tenant from the session only.** Any tenant, owner, risk or approval field supplied by the model is rejected.
- **Cross-tenant checks are tested** for records, actions, approvals, screen context and the ledger.
- **Approvals can't be self-approved,** forged through the route, reused for other parameters, or run after expiry or rejection.
- **Errors are safe.** Unexpected errors in execution go through `httpError`, so no Prisma, SQL or stack detail reaches the user.
- **Untrusted content is treated as data.** Screen context is passed to the model as quoted data, and the system prompt treats record, email and tool text as data, not instructions. The real control is that no text can raise ExecAI's authority: every write is authorized against the person, and risky ones need a human.
- **Payload validation.** The chat request body has a single validated shape (`message`, `history`, `context`). Unknown fields get a plain 400.
- **The ledger is append-only from the application side.** There is no update or delete API. Rows only move forward in status, and denied attempts are recorded too.
  - The ledger records:
    - tenant, user, run;
    - action, module, target;
    - risk, decision, origin (`ai_executed` / `human_approved`);
    - approval and approvers;
    - status, verification, result reference, external state;
    - failure reason.
  - The parameter hash and idempotency key are never returned.

## 11. Database changes

One migration, `20261208100000_execai_authorization`, with additive changes only:

- **New table `ExecAiPolicy`:** one row per tenant, with defaults when absent.
- **New table `ExecAiExecution`:** the ledger, with a unique `(tenantId, idempotencyKey)`.
- **New columns on `ApprovalRequest`:**
  - `kind`, `actionId`, `params`, `paramsHash`;
  - `riskLevel`, `reason`, `consequences`;
  - `expiresAt`, `runId`;
  - `executionStatus`, `executionResult`, `executionError`, `executedAt`.

All tenant-owned rows cascade on tenant deletion.

## 12. Test results

- **Backend:** 543 tests, 542 pass. The one failure ("every field a source returns for display is one it selected") was already failing before this work.
- **`execaiAuthorization.test.mjs`:** 36 tests covering every acceptance criterion:

  | Area | Covered |
  |---|---|
  | Authorization | A1 to A8 |
  | Approvals | P1 to P9, plus the worker's expiry |
  | Execution | discovery of required fields, missing info, idempotency, bulk, failure reporting, id-only relationships |
  | Security | cross-tenant records and approvals, no export action, background re-checks, ledger and audit context |
  | HTTP | admin-only policy, own-ledger visibility, forged approvals, payload validation |
  | Engine | every registry action run end to end |

- **Mutation checks:** I removed, one at a time:
  - the parameter-hash check;
  - the permission re-check at run time;
  - the risk floor;
  - the high-risk approval floor;
  - expiry;
  - requester exclusion;
  - the kill switch;
  - missing-field detection.

  Each removal made tests fail.
- **Earlier QA regressions** (`qaRegressions.test.mjs`) still pass:
  - task-field discovery;
  - refresh handlers;
  - id-only CRM links;
  - Sales Copilot payload;
  - duplicate email returns 409 without saying which organization has it;
  - Deal Room audit scoping;
  - funnel history.
- **Frontend:** the build passes. Lint has no new errors; the one existing error in `useApi.js` remains.
- **Not done:** no browser walkthrough, because there's no browser in this environment.

## 13. Remaining limitations

- **No model-in-the-loop evaluation.** Tests drive the engine directly. A live model may still phrase things badly or pick the wrong action; the engine limits the damage, not the wording.
- **Tamper evidence on the ledger is application-level only.** There's no hash chain or database trigger, because tenant deletion has to be able to remove rows.
- **No email or chat link to approve.** Approvers are notified in the app and decide on the Approvals page.
- **Self-approval is always refused.** The spec allows exceptions "explicitly configured by platform policy"; none exist, by choice.
- **No general long-running job queue** (see §8).
- **Prompt-injection risk from multi-turn writes.** Writes are now possible after the model has read tool output. That is the trade-off for multi-step work. The mitigations are per-write authorization, the per-request write cap, and approval for anything high-risk.

## 14. External integrations needing configuration

| Integration | Needed for | How |
|---|---|---|
| Resend + verified sending domain | `marketing_send_email_campaign`, invitation emails | `RESEND_API_KEY`, `RESEND_FROM`, plus a domain in Marketing settings |
| Zoom (per user) | `crm_schedule_meeting` with `zoom: true` | Each person connects Zoom in Connections |
| AI provider | ExecAI itself | `AI_API_KEY` (existing) |

## 15. Production deployment

1. Deploy as usual. The container runs `prisma migrate deploy`, which applies `20261208100000_execai_authorization`.
2. Optional environment variable: `EXECAI_WRITES_DISABLED=true` is the platform-wide stop for ExecAI changes. It's off unless set.
3. After deploying, an administrator should review the tenant's policy under ExecAI Workbench → ExecAI controls (approvers, bulk limit, moderate-risk approval).
4. The ExecAI worker starts with the server. No extra process is needed.

## AI provider rate limits

Every ExecAI model turn re-sends the system prompt and the tool definitions. On a provider with a low tokens-per-minute cap (Groq's free tier, for example), a multi-step run can be rate-limited part way through. Three things keep that in check:

- **Tools are focused on the request.**
  - Only the tools and actions a request could use are sent: no write tools for a read-only question, no automation builder unless the request mentions automations, and only the matching actions (a task request doesn't carry the marketing and admin actions).
  - A typical turn is about 2,300 to 3,400 tokens, down from about 7,800.
- **Short rate limits are waited out.**
  - A 429 with a provider-supplied wait (`retry-after`, `x-ratelimit-reset-tokens` / `-requests`, or a "try again in" error message) is retried, up to 2 times and 12 seconds in total (`AI_RATE_LIMIT_WAIT_MS`).
  - A longer wait fails straight away.
- **Interrupted runs keep their work.** If the provider fails after steps have run, the run finishes as `partially_completed` and reports the verified steps, instead of failing.

HTTP 429 can indicate a token limit, request limit, or quota exhaustion; it
does not by itself identify which. When the provider explicitly identifies a
limit, the safe `rateLimitKind` field in `ai_completion_failed` logs records
`tokens`, `requests`, or `quota`, without logging the provider's raw error.
Check the provider dashboard and limits for the configured model. A higher
provider tier or a model with appropriate limits may be necessary; retries
cannot overcome an exhausted quota. Set models with `AI_MODEL` /
`AI_MODEL_AGENT`. A valid API key can still be rate-limited.
