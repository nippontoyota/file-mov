# Decisions and open questions

Documentation baseline: 2026-11-10. Product: Nippon Toyota sales booking and fulfilment, V1.

This register separates the user's decisions from engineering defaults and missing operational facts. It records the planning conversation; it does not claim that departments have validated every detail or that hosting has company approval.

Read with [PRD](prd.md), [workflow and source inventory](workflow.md), [architecture](architecture.md), and [implementation plan](implementation-plan.md).

## 1. Authority and status

- **Confirmed:** the user selected this direction during planning.
- **Default:** an implementation choice in the approved documentation plan or a conservative engineering assumption. Change it with a recorded rationale; seek the user's decision if business behaviour changes.
- **Open:** information or a decision is missing. The listed dependency stays blocked; unrelated work can continue.
- **Superseded:** keep the old entry and link its replacement. Do not erase how a rule changed.

The PDF is the preserved source baseline. An explicit user decision overrides only the identified part of that baseline. A general request to implement a milestone does not resolve an unrelated open business question. When the PDF, current practice, and an approved rule disagree, present the conflict and its effect to the user. The user makes the final business decision (D-21).

## 2. Confirmed decisions

All entries below were confirmed by the user on 2026-11-10.

| ID | Decision | Consequence and boundary |
|---|---|---|
| D-01 | Plan the full workflow and build it in stages. | Full scope includes Accessories, Security, and Accounts archive. Early milestones alone are not a complete live pilot. |
| D-02 | Trial at one branch first. | Include branch separation from the foundation; expand to the other branches after pilot review. Pilot branch identity remains open. |
| D-03 | The user and AI agents will build and maintain the product. | Prefer a small stack, explicit instructions, reproducible setup, and recovery procedures. |
| D-04 | Hosting constraints are not confirmed. | Treat deployment provider and data location as provisional. Company approval is required before live customer data enters a hosted environment. |
| D-05 | Support online desktop and phone browsers. | Responsive web application, including phone uploads. Internet is required for updates; offline synchronization is outside V1. |
| D-06 | Use manual external references first. | Staff continue work in iCrop, CTDMS, Toyota Portal, and other existing systems. No direct integration or spreadsheet import is promised in V1. |
| D-07 | Departments work digitally and retain required originals. | Replace approved routine physical handoffs with digital work. Track signatures and physical custody separately; do not assume a scan removes the original requirement. |
| D-08 | The user's technical starting point is JavaScript/TypeScript. | Use TypeScript and explain deployment and database operations in the runbooks. No particular prior framework expertise was stated. |
| D-09 | The monthly budget is not set. | Show pilot and operational costs, storage limits, backups, and extra usage before selecting paid services. No purchase is authorized by this register. |
| D-10 | Use Next.js, TypeScript, and Supabase as the architecture direction. | Supabase supplies PostgreSQL, authentication, and private file storage. Production hosting remains subject to D-04. |
| D-11 | Admins can edit checklists and assignments; routing changes go through code. | Build bounded administration, not a visual workflow designer. Version changes and review their effect on existing work. |
| D-12 | Enforce gates with authorized exceptions. | Define eligible gates and record exception scope, approver, and reason. This is not blanket permission to bypass requirements. |
| D-13 | Create the application record at confirmed booking. | SO records the booking when the OBF is prepared, with the external enquiry reference. Pre-booking enquiry management remains outside V1. |
| D-14 | TL approves first, then SM; both are required before BO. | Resolves the combined TL/SM box and TL-to-BO handoff ambiguity in the PDF. Sender/receipt details still need validation. |
| D-15 | SO sees assigned bookings, TL sees their team, SM sees their branch. | Departments receive relevant work. Cross-branch and sensitive-field access need an explicit role matrix. |
| D-16 | Insurance precedes invoicing. | BO obtains the policy before invoice processing. Do not infer the timing of all other tasks from this single dependency. |
| D-17 | Accounts owns FASTag processing; Cashier handles collection or handover. | Preserves both Accounts and Cash Counter in the diagram. Exact evidence for collection versus handover remains to be confirmed. |
| D-18 | The immediate planning deliverable is documents only. **Delivery-only scope superseded by CHG-01.** | Historical planning boundary retained. The later implementation request authorizes local synthetic development; hosting and business prerequisites remain open. |
| D-19 | Store and track documents first. | Capture booking details, uploads, versions, and signature status. Existing processes produce official forms, invoices, and policies; no form generator in V1. |
| D-20 | Propose an amendment, obtain SM approval, then apply it. | Approved values remain active while a change is pending. Retain old/new values and reassess affected downstream tasks. Field-specific impact rules remain open. |
| D-21 | The user resolves conflicts and confirms final business rules. | Departmental feedback is evidence, not automatic permission to change a requirement. |
| D-22 | Use individual staff email accounts. Original invitation-only onboarding is superseded for the admin-created account flow by CHG-02. | Email/password login, no public registration or shared department accounts. Confirm actual roster and recovery setup before the pilot. |
| D-23 | The user authorizes permitted pilot exceptions. | Map this authority to the user's verified account. A technical admin or SM does not inherit it. |
| D-24 | Reduced paper movement is the primary pilot result. | Measure physical transfers per booking, separating avoidable transfers from required-original movements. Agree targets after measuring a baseline. |
| D-25 | The booking customer and registered owner can be different people. | Keep distinct booking and registration identities; a same-person convenience must not overwrite a separately entered registered owner. Confirmed during M2 on 2026-11-10. |
| D-26 | Customer ID is the unique customer identifier across the entire system; order IDs can repeat between branches. | Customer ID is the customer primary key. Bookings retain independent internal IDs and reference that customer. A shared ID does not grant cross-branch access or identify a single booking. CHG-06. |

## 3. Engineering defaults

These are implementation defaults, not statements found in the PDF.

| ID | Default | Reason / reconsider when |
|---|---|---|
| A-01 | One Next.js application with internal domain modules and one PostgreSQL database. | Keeps releases and troubleshooting manageable. Split services only for a demonstrated operational need. |
| A-02 | Pin workflow version and checklist revision to each booking. | Later edits must not rewrite prior approvals or requirements. Existing bookings change only through an explicit migration with impact review. |
| A-03 | Separate overall progress, departmental tasks, and physical-original custody. | A single status cannot explain outstanding documents, accessory work, and original location. |
| A-04 | Provide an in-app work inbox and handoff notifications first. | Required coordination works without another messaging provider. Email for account invitations/recovery remains necessary; operational SMS, WhatsApp, and email alerts are outside the initial build. |
| A-05 | Record offered and acknowledged handoffs. | A task sent to a department is not proof that a person received an original. Exact team assignment and substitute rules need Q-03/Q-11. |
| A-06 | Keep business history append-only through application permissions. | Corrections add new events; they do not replace recorded approvals. Approved retention rules may later require a controlled deletion process. |
| A-07 | Use synthetic data in development, tests, and deployment previews. | Prevent production documents and identifiers entering demos, logs, or AI context. |
| A-08 | Use UTC timestamps in storage and Asia/Kolkata for operational display. | Supports consistent event ordering and local reporting. Record business dates separately when a source document uses a date without time. |
| A-09 | Use TypeScript strict checks, SQL migrations, generated database types, and the Supabase SDK; no additional ORM initially. | One database migration source and fewer overlapping abstractions. See architecture for transaction and authorization boundaries. |
| A-10 | Use Vitest for domain checks and Playwright for critical browser journeys, plus database permission/integration checks. | Tests should prove workflow and security behaviour, not mirror implementation details. Exact compatible package versions are chosen and locked at scaffolding. |
| A-11 | Gate publication of operational configuration; drafts do not affect active work. | Makes checklist changes reviewable and reversible. Publishing new configuration does not migrate old bookings. |
| A-12 | No destructive booking/document removal from routine operational screens. | Keep corrections and document replacement traceable. Retention and authorized deletion require Q-13. |

## 4. Open questions and blocking dependencies

The user is the final decision-maker for all business questions. Suggested evidence providers below do not confer approval authority. Resolve items as the relevant milestone approaches; do not hold unrelated work for a question that affects only later stages.

| ID | Source / ambiguity | Decision or evidence needed | Suggested evidence provider | Blocks |
|---|---|---|---|---|
| Q-01 | PDF pp. 1, 3–5 names the OBF and customer/vehicle details but gives no field inventory. | CHG-08 confirms required SO submission fields. Remaining: redacted supporting-form samples, field types/validation, Customer ID format/case rules, remaining duplicate matching, and booking-number convention. D-26 confirms global customer identity and that order IDs may repeat across branches. Confirm whether a booking can contain more than one vehicle or buyer. | SO, TL, user | Final booking schema, form validation, duplicate handling; M2. |
| Q-02 | PDF pp. 2, 5, 8 names documents and signatures without a complete applicability matrix. | CHG-08 confirms registered-owner Aadhaar and PAN, PDF/JPEG, both required for SO submission. Remaining: department-wise checklist, conditional requirements, signature owners, original retention, live size limits, verification evidence and approval gates. Confirm bank/finance-specific conditions. | BO and department representatives | Checklist publication, document gates, replacing physical handoffs; M2–M4 and live release. |
| Q-03 | D-15 defines Sales visibility but not all permissions. | Branch/team roster; permitted fields/documents/actions for each department; branch-wide or centralized departments; multi-role staff; delegation; absence coverage; reassignment and transfers. | User, SM, department leads | Complete authorization matrix and pilot accounts; M1 onward. |
| Q-04 | D-04 and D-09 leave hosting and costs open. | Approved providers/accounts, data location, allowed subprocessors, recurring budget, billing owner, document storage growth. | Company IT/management, user | Production infrastructure and any hosted live customer data; local synthetic development can proceed. |
| Q-05 | PDF page 5 groups verification, allocation, intimation form, and ledger; page 1 suggests allocation before approval. | Allocation timing relative to TL submission/approval, allocation proof, who signs the intimation form and fills the ledger, and who initiates BO handoff after SM approval. | SO, TL, SM | Detailed Sales transition predicates; M2. D-14 itself is settled. |
| Q-06 | PDF page 5 names BO pre-list, PDI, accessories, VAHAN, Form 20, and disclaimer. | Meaning and required contents of pre-list/PDI, internal preparation dependencies, VAHAN evidence, signatories, applicability, and exact RTO registration completion evidence. | BO | BO gate matrix and registration tasks; M3. |
| Q-07 | PDF page 5 Insurance box says Tally entry follows. | Who makes the Tally entry, when, and what reference/evidence closes it? Confirm policy verification fields and file/policy copy requirements. | Insurance, Accounts, BO | Insurance completion criteria; M3. Do not assume the application posts to Tally. |
| Q-08 | PDF page 5 arrows 5–9 and D-17. | Invoice/road-tax dependencies, Accounts-to-BO returns, FASTag collection/handover meaning and receipts, and conditional order of Cashier versus RTO work. | Accounts, Cashier, BO | Accounts/FASTag/registration routing; M3. Insurance before invoicing is settled. |
| Q-09 | PDF page 5 Accessories steps 3, 6, 9, 10. | Profit/loss calculation or external evidence, signatories and visibility; partial-stock follow-up; whether unresolved accessory work can coexist with delivery, financial closure, or archive. | Accessories, Accounts, SO, user | Accessory gates and permitted completion states; M4. Partial work must remain visible regardless of the answer. |
| Q-10 | PDF page 5 gate pass and final return do not define delivery confirmation. | Delivery evidence, gate-pass prerequisites/issuer, Security access, person recording actual delivery, archive acceptance, and distinction between invoice, financial closure, delivery, and archive. | Security, Accounts, BO, SO | Final gate and archive workflow; M4. |
| Q-11 | D-20 gives an approval pattern, not field-specific effects. | Fields editable before/after approval; amendment-sensitive documents/tasks; revalidation and notification rules; post-invoice/post-registration corrections; rejection and resubmission rules. | User with affected departments | Amendment implementation beyond draft capture; M2/M3. |
| Q-12 | D-12/D-23 permit specific exceptions only. | Eligible gates, non-overridable requirements, evidence, duration/scope, revocation, and mapping of the user's authority to a verified staff account. | User with process owners | Exception grants; M2 onward. An unclassified gate cannot be overridden. |
| Q-13 | PDF page 8 requires secure customer-data handling. | Approved retention/deletion periods, original archive location, legal holds if applicable, backup retention, export access, and audit access. | Company policy owner, user | Production retention and destruction behaviour; M5. No legal periods inferred. |
| Q-14 | PDF does not describe cancellation, refund, duplicate merges, reopened files, or inter-branch moves. | Which cases must V1 support and what controlled manual fallback is acceptable for the others? | User, Sales, Accounts | Those features and pilot readiness; M5 must record an approved treatment, not silently drop them. |
| Q-15 | D-02/D-24 select a pilot but no baseline or target. | Pilot branch, staff, booking cohort, duration, baseline observation, reduction target, review cadence, and stop/expand criteria. | User, pilot branch lead | Pilot measurement and go-live decision; M5. |
| Q-16 | Usage and recovery tolerance are unknown. | Users/concurrency, bookings/month, documents/booking, typical and maximum sizes, retention growth, acceptable data loss (RPO), recovery time (RTO), and performance thresholds. | User, branch lead, IT | Capacity/cost estimates and recovery acceptance; M5. Here RTO means recovery time, distinct from the registration office. |
| Q-17 | D-22 assumes individual email identities. | CHG-02 resolves admin-set email/initial password for the current application. Remaining: actual staff roster, recovery email delivery, MFA expectations, offboarding owner, lost-account recovery, and identity for Security/Cashier. | User, IT | Live authentication and staff onboarding; M1/M5. |
| Q-18 | Existing bookings will be in flight at launch. | Pilot new bookings only or a reviewed manual entry process for in-flight bookings; how to preserve their pre-system approvals and custody evidence. | User, BO | Opening pilot cohort; M5. No fabricated historical events. |

## 5. Known source tensions and their disposition

| Tension | Disposition |
|---|---|
| Combined TL/SM box versus SO → TL → SM and TL → BO summary. | D-14 requires TL then SM. Q-05 still covers allocation timing and actual handoff sender. |
| Accounts and Cash Counter both mention FASTag. | D-17 allocates processing to Accounts and collection/handover to Cashier. Q-08 covers evidence and exact timing. |
| The page-5 drawing lays out numbered routes without formal gate conditions. | Preserve all labels in workflow.md. D-16 settles Insurance before invoicing; Q-06/Q-08 govern remaining dependencies. |
| Red SO arrow visually points toward Accounts; the accessory text and page-6 summary route SO → BO → Accounts. | Use the explicit text route, preserve the graphic annotation in the inventory, and validate detailed handoff mechanics under Q-09. |
| Physical files/copies are part of the current process, while D-07 targets digital work. | Preserve each original step and identify its digital equivalent. Q-02 determines which physical movements/copies may cease. |
| The PDF studies enquiry through delivery; D-13 starts this application at confirmed booking and the diagram ends at Accounts storage. | Enquiry remains external context. Cover post-delivery file return/archive so the final physical custodian is known. |
| Partial accessories and Accounts closure appear in the same flow without a policy for remaining work. | Keep outstanding items visible; Q-09 must decide whether delivery or closure is allowed. |

## 6. Change record template

Use this structure when resolving an open question or changing a rule. Append the result and update the affected specifications in the same change.

```text
ID: CHG-<next number>
Date:
Status: proposed | approved | rejected | implemented | superseded
Requested by / evidence provider:
Problem observed in operations:
Source requirements and decisions affected:
Proposed before/after behaviour:
Options and recommendation:
User decision and evidence of explicit confirmation:
Affected roles, documents, gates, reports, and tests:
New-booking behaviour:
Existing-booking impact / migration or no migration:
Data, security, and original-document impact:
Implementation milestone / release:
Verification and rollback or reconciliation procedure:
Supersedes / superseded by:
```

A request to adjust a label or fix an implementation bug within an agreed rule does not require reopening the business decision. A change that weakens access, changes approval authority, removes a document gate, or affects existing bookings does.

## 7. Implementation authorization: CHG-01

- **Date / status:** 2026-11-10; approved implementation scope, M1 local foundation implemented. Later milestones remain dependent on their Q items.
- **Requested by / evidence:** user, “implement the plan.” The subsequent “^” reply supplied no booking fields, signatories, scope matrix, or amendment rules.
- **Problem / affected decisions:** D-18 limited the previous task to documentation. D-01/D-03/D-10 now govern staged implementation; R-02/R-19/R-22/R-23/R-24 apply to M1. Source: SRC-16/SRC-17.
- **Before / after:** documentation-only workspace becomes a local Next.js/Supabase application with synthetic identities, scoped staff access, invitations, deactivation, audit records, and executable checks.
- **Options / recommendation:** implement settled M1 work while requesting M2 inputs. Do not infer answers to Q-01/Q-02/Q-03/Q-05/Q-11/Q-12/Q-17.
- **User decision:** implementation authorized by the quoted request; no separate production, hosting, pilot, or business-rule decision supplied.
- **Engineering treatment:** synthetic branch administrators manage non-admin assignments in their branch. SO/TL assignments require a team; other synthetic roles use branch scopes. Admin creation remains a controlled setup operation. Original implementation: invitation expiry is seven days and passwords require 12 characters for local testing (password/onboarding defaults superseded by CHG-02); Q-03/Q-17 must establish the live policy. These are defaults, not departmental validation.
- **New / existing bookings:** no booking schema or operational gates implemented; no active-booking migration. No changes to TL → SM approval, Insurance-before-invoice, Accessories, original custody, or archive requirements.
- **Data / security:** local synthetic data only; private document bucket denies application access pending Q-02/Q-03. Filled source forms and photographs remain local and Git-ignored. No external messages sent; invitations prepare a private link for authorized distribution.
- **Milestone / verification:** M1; commands, results, limitations, and recovery notes in implementation-plan.md and architecture.md §10.
- **Rollback / reconciliation:** stop local processes; rebuild the disposable synthetic database with the recorded reset command. Reset is not a production restore or a file backup.
- **Supersedes:** D-18's restriction on the next application task only. All other decisions and Q blockers retain their scope.


## 8. Workspace cleanup and administrator-created accounts: CHG-02

- **Date / status:** 2026-11-10; approved by the user, implemented locally.
- **Authority / evidence:** user requested removal of dummy details/accounts, Kerala Nippon Toyota branches in admin selectors, and responsive portals. The user then specified that administrators preset staff email and password, with a password of 4–6 characters. The implementation uses six characters within that range, matching Supabase's minimum.
- **Before / after:** persistent Demo North/South fixtures and thirteen seed identities are retired. The default seed contains 20 public directory entries from [Nippon Toyota's contact directory](https://www.nippontoyota.co.in/contact), verified on 2026-11-10, with showroom/service labels preserved to distinguish entries in the same city. No employee roster, invented teams, customer data or operational branch routing is inferred from this public catalog.
- **Administrator continuity:** no personal owner name/email was supplied. Retain one local setup identity, labelled Workspace Administrator, at `admin@filesdigi.local`, with a newly generated six-character password saved only in ignored local storage. Its explicit Admin memberships cover the catalog entries to support setup. This is a local bootstrap account, not a company-verified identity or a universal Admin capability. Other administrators remain limited to their assigned branches.
- **Account behaviour:** authorized administrators set an individual email, six-character initial password, branch, role and (for SO/TL) actual team. They can add real team names within their authorized branches. Auth creation is a narrow server-only operation; a separate user-JWT command verifies the prepared identity and atomically creates profile, scope, request completion and history. No email is sent. Existing accounts/passwords are never overwritten by this flow. Retry completion cannot reactivate revoked access. Self-service password setup/recovery permits 6–128 characters.
- **Affected scope:** D-22 onboarding method; R-02/R-19/R-22/R-23/R-24, T-02/T-19/T-22/T-23/T-24; M1. Q-17 remains open for the named live roster/recovery/MFA matters. Q-03 operational permissions, hosting Q-04, customer/workflow gates and pilot exception authority remain unchanged.
- **Data / history / migration:** one-time cleanup is restricted to the original local synthetic dataset, with a private database dump first. It refuses non-demo identities or stored document objects. There are no customer bookings or historical approvals to migrate. Removing synthetic history is not a permission to erase real audit records. Temporary test identities now install and tear down in separate fixture branches.
- **Verification / recovery:** validation and cleanup results are recorded in implementation-plan.md. The pre-cleanup dump is in ignored `.local/backups`; no production restore is authorized. Restore only to a separate local recovery database for inspection, or deliberately replace the local database after accounting for any newer work. Original PDF sources are unchanged.
- **Supersedes:** CHG-01's persistent demo seed, invitation-only primary UI and 12-character local password default. All unrelated decisions remain in force.


## 9. Sales booking milestone: CHG-03

- **Date / status:** 2026-11-10; implementation authorized, in progress. Business prerequisites remain scoped below.
- **Authority / evidence:** user said “ok lets build the same” after the proposed SO booking → TL → SM → BO milestone, then confirmed “booking can be from one person while as registration can be for other one.”
- **Confirmed change:** D-25 separates booking customer from registered owner. Q-01 is partially clarified; this does not confirm mandatory fields, duplicates, vehicle cardinality or a booking-number convention.
- **Proposal not adopted:** the proposed required-field list and branch/OBF duplicate rule were presented for confirmation. The user selected “I’ll specify different rules.” Await the replacement requiredness, duplicate and vehicle-cardinality rules; do not implement the proposal. Q-02 document/signature gates and Q-05 allocation/BO handoff details were also requested and remain unanswered.
- **Scope / trace:** M2; R-01–R-07/R-16/R-19/R-20/R-22/R-24; D-13/D-14/D-15/D-19/D-20/D-25; SRC-01/SRC-02/SRC-05/SRC-09/SRC-18/SRC-19 and page-5 Sales inventory. Source forms show separate booking/registration sections but do not establish requiredness.
- **Existing data / boundaries:** no booking records existed at milestone start. Retain user-created staff/teams and current branches. Local synthetic work only; no hosted publication, live-customer import or messages. Approval/exception/document rules are not inferred from the general implementation request.
- **Verification / recovery:** record completed slices and actual checks in implementation-plan.md; use forward migrations without resetting the workspace.


## 10. Persistent Kalamassery role test accounts: CHG-04

- **Date / status:** 2026-11-10; explicitly authorized by the user and executed locally.
- **Authority:** user requested one dummy account per role named `test<role, branch>`, retained in the database, and checks against the intended workflow for Kalamassery.
- **Scope:** ten named synthetic identities (Admin plus nine operational roles), each with exactly one Kalamassery membership. SO/TL share a dedicated `test<Kalamassery team>`. The technical Admin uses the existing controlled setup boundary and has no other branch scope. Operational accounts use the existing account-request/Auth/completion commands. No credentials are committed; generated six-character passwords are saved in ignored mode-0600 local artifacts.
- **Data / existing accounts:** existing two staff accounts and the existing team were preserved. Accounts, assignments, account requests and their audit history are retained, overriding the earlier dummy-cleanup request only for this named test set. The normal transient fixture cleanup does not own these identities. The tested SO assignment was deactivated and reactivated with attributed reasons; it remains active.
- **Results / limits:** implementation-plan.md records actual results. No booking, document, approval or handover success is inferred from account-access checks; those features remain unimplemented. This request does not resolve Q-01/Q-02/Q-03/Q-05/Q-11 or authorize a gate bypass, live customer import or hosted deployment.


## 11. SO booking section and departmental ownership: CHG-05

- **Date / status:** 2026-11-10; user-approved ownership decisions, first SO draft slice implemented locally; remaining departmental editors/handoffs are not yet implemented.
- **Authority / evidence:** user requested the first part of the customer file as an SO-filled booking form and a section-by-section assignment based on the workflow PDF. For page 1, user accepted the proposed SO customer-information / BO registration-verification / Insurance / SM-allotment split. Subsequent answers assigned ledger/prices to Accounts; approval/discount to SM; insurance to Insurance; accessories to Accessories; calculations and final net to BO. User explicitly confirmed BO handles finance commission/subvention, TKM support, incentives and interest calculations; SO is delivery-in-charge; SO enters finance/hypothecation and BO verifies it; BO owns the registration-document checklist; delivery remarks belong to the respective Accessories/SO/SM role; Security owns its check.
- **Handoff resolution:** user explicitly selected “TL sends to BO after SM approval.” TL remains the sender, TL approval precedes SM approval, and neither approval can be skipped. This resolves the sender portion of Q-05 only. Allocation timing, mandatory evidence/signatures and receipt scope remain governed by their unanswered parts.
- **Initial implementation:** the printed file header and Booking Details on blank-file page 1 are captured as a saved, revisioned SO draft. The draft contains no registration identity, bank, insurance commission or downstream financial fields. The registered owner remains a separate future section under D-25; no copied customer identity or signature is fabricated. SO/team/branch identity comes from the active account; typed TL name is a paper-file label, not an approval identity.
- **Validation boundary:** no required submission fields or duplicate matching rule is inferred from these ownership answers. Optional draft fields follow the printed source, with type/size constraints for safe storage. The earlier rejected mandatory-field/duplicate proposal remains unadopted. Creating a draft requires the SO to identify it as an existing confirmed booking (D-13), not an enquiry. Internal UUIDs identify drafts; no customer-facing number generator or business uniqueness rule was introduced.
- **Access / transaction:** SO can create/edit its assigned drafts; TL can read its team's drafts; SM can read branch drafts under D-15. Admin, BO and other departments do not gain draft-customer access from these new screens. Each save atomically updates the draft, immutable version, audit and retry result, rejects stale revisions and accepts only the printed section's allowed keys. No submit/approve/handoff command exists in this slice.
- **Scope / trace:** R-01/R-02/R-19/R-20/R-22/R-24 foundation slices, D-13/D-14/D-15/D-19/D-25, SRC-S01–SRC-S06 and source form page 1. Owner map and provenance are in workflow.md. Q-01/Q-02/Q-03/Q-05/Q-11 retain unresolved dependencies.
- **Data / migration:** forward migration adds draft/version tables and one scoped command. Existing staff, teams, public branches and the user's persistent Kalamassery test roles remain. No booking records existed before this migration. Local synthetic work only; no deployment, official PDF/form generation or live data import.
- **Verification / recovery:** executed evidence in implementation-plan.md; retain drafts/history during rollback, disable draft routes if reverting the application, and use a compatible forward fix rather than resetting the workspace.


## 12. System-wide customer identity: CHG-06

- **Date / status:** 2026-11-10; confirmed by the user and implemented for local booking drafts.
- **Authority / evidence:** user stated that Customer ID is unique throughout the system and is the customer's main primary key, while order IDs can be the same in different branches.
- **Before / after:** the existing printed `customer_code` draft value was only a snapshot field. It is now labelled Customer ID, linked to one global customer identifier row, and foregrounded in booking lists, details and exact-ID search. Order/booking numbers are not globally unique. Internal booking UUIDs remain distinct from Customer ID.
- **Options / decision:** use Customer ID as the customer primary key, with bookings referencing it. A unique constraint on the booking's Customer ID would incorrectly equate a customer with a single booking, so no one-booking-per-customer restriction is introduced. Existing name/address snapshots remain file-specific; this is not a merge of customer details or an unrestricted customer directory.
- **Scope / trace:** D-26; R-01/R-02/R-16/R-19/R-22, T-01/T-02/T-16/T-19/T-22; M2. Q-01 is partially resolved for global customer identification only. ID format/case policy, required submission fields, order uniqueness within a branch, vehicle cardinality and other duplicate rules remain open.
- **Data / security:** nonblank Customer IDs link atomically during the existing SO save command, including audit/version/retry rollback. IDs are text to preserve leading zeros, with surrounding spaces trimmed and case preserved. Blank incomplete drafts remain allowed until requiredness is confirmed. Customer ID refers to the booking customer; the separate registered-owner rule D-25 remains intact. Matching another branch's customer ID does not reveal that branch's files or overwrite its details.
- **Existing records / migration:** forward migration adds a global identifier table and booking foreign key, deriving links only from existing nonblank printed values. It does not invent IDs for incomplete drafts or rewrite historical snapshots. Correcting an SO draft creates a new version and changes only that file's link; customer-ID merge/rekey operations remain outside this slice.
- **Verification / recovery:** implementation-plan.md records executed checks. Retain identity links and histories when reverting the UI; repair with a forward migration. Source PDFs, existing users/teams and local test booking are preserved. No deployment or live data import.
- **Supersedes:** CHG-05's snapshot-only customer identifier implementation; all unrelated ownership, requiredness and handover decisions remain unchanged.


## 13. Registration choice and searchable entry: CHG-07

- **Date / status:** 2026-11-10; user-requested UI and draft extension, implemented locally.
- **Evidence / before-after:** user pointed to the existing confirmed-booking checkbox and requested “registration details same as booking details,” plus searchable dropdowns wherever useful across role forms. The form now asks that registration question, unchecked for existing files without an explicit choice. Creating a file remains an existing-confirmed-booking operation under D-13; the redundant separate acknowledgment checkbox is removed, not repurposed as a registration approval.
- **Copy rule / ownership:** when checked, registration name, address, PIN, model, suffix and colour follow booking name, communication address, PIN, model, first suffix and first colour. The UI states this mapping. SO may instead enter these registration details separately. Toggling before save retains the separately entered values; saving records the chosen values and prior versions remain available. This does not copy Customer ID to a different person, infer PAN/contact/RTO facts, sign anything, or mark BO verification complete. BO verification remains the agreed next role responsibility.
- **Dropdown treatment:** all current select controls use keyboard-searchable choices. Branch/team/role/scope choices are restricted to server-authorized options and existing command checks. Model suggestions use the public Nippon Toyota range, with verified HyCross/Crysta colours; internal suffixes, interior colours and paper TL names use prior values from the user's visible booking files. These are suggestions, not allotment/stock or code validity rules. Unknown valid file values remain manually enterable. Customer identities, free text, passwords, amounts and dates are not replaced with guessed enumerations.
- **Trace / dependencies:** D-13/D-25/D-26; R-01/R-02/R-12/R-19/R-22/R-23/R-24, T-01/T-02/T-12/T-19/T-22/T-23/T-24 foundation slices. Remaining registration fields, sensitive PAN handling, verification and required evidence are outside this narrow shared-details slice; Q-01/Q-02/Q-06 retain their relevant prerequisites. Unimplemented departmental forms are not claimed as delivered.
- **Existing records / security:** new saves use form version 2. Existing v1 snapshots and approvals/history are untouched; absence of a same-details flag never assumes agreement. Database validation rejects a same-details snapshot whose linked values differ, malformed flags and unsupported section keys. Existing RLS, retry, audit and revision protections continue. No real customer data, deployment or staff messages.
- **Verification / recovery:** actual results in implementation-plan.md. Keep saved v2 history if reverting presentation, and forward-fix validation rather than rewriting old records. CHG-05's original form-only limits are superseded only for these six registration values and the explicit same-details choice.


## 14. Registered-owner documents and SO submission: CHG-08

- **Date / status:** 2026-11-10; explicitly confirmed by the user, implemented locally.
- **Evidence:** user requested SO upload places for Aadhaar/PAN PDF or JPEG copies and movement of filled details plus uploads as one file. Answers: “Both required”; “Registered owner”; “booking details”; followed by “Use these required fields” for the explicit proposed list below.
- **Required SO submission fields:** Customer ID, booking number/date, enquiry reference, booking customer name/address, contact person, PIN, model, first suffix and first colour. Second preferences and special requests remain optional. Drafts remain incomplete-save capable. These requirements supersede the unanswered mandatory-field portion of CHG-03/CHG-05 only; no new duplicate or cardinality rule is inferred.
- **Documents:** both registered-owner Aadhaar and PAN copies must be finalized and match the current registered-owner name/address/PIN snapshot before SO sends to TL. These are customer-supplied copies, not proof of verification or signature. PDF/JPEG are user-approved formats; 10 MiB per file is a local engineering default. No statutory interpretation, live retention rule or production scanning capability is claimed.
- **Before / after:** drafts gain private immutable document versions and a first digital handoff. SO sends a frozen booking version and its document IDs to its assigned TL team; an active TL can acknowledge receipt with attributed actor/time. Sending locks SO edits/uploads. Receipt does not approve work or move physical originals. TL approval, SM approval and TL-to-BO handover remain later separate operations; unresolved signature/allocation/rework requirements are not bypassed.
- **Trace / dependencies:** R-01/R-02/R-03/R-04/R-06/R-16/R-19/R-22/R-23/R-24 foundation slices; T-01/T-02/T-03/T-04/T-06/T-19/T-22/T-23/T-24; D-07/D-14/D-15/D-19/D-25/D-26; SRC-S01/SRC-S02/SRC-S03/SRC-16/SRC-18/SRC-19. Q-01/Q-02 are resolved only for the fields/documents named above. Q-03 live scopes/absence coverage, Q-04 hosting, Q-05 allocation, Q-11 amendment/return impacts and remaining signature requirements retain their scope.
- **Existing records:** existing drafts/history remain untouched. The confirmed requirements apply when a draft is first sent; no pre-existing submitted files or approvals existed. Submission records preserve requirements version 1, frozen file revision, sender/recipient identity and times. Later rule changes must preserve that evidence. No backfill of fake customer values, files, signatures or receipts.
- **Security / failure handling:** uploads reserve an opaque private object, verify bytes/size/type signature/hash, then finalize with server attestation under the user's JWT. Pending objects are excluded from evidence. Replacements retain prior versions; owner changes invalidate mismatched copies for submission. Stale writes, forged finalization, unauthorized access and direct mutation are rejected. No service role is used for routine document work. Local synthetic data only.
- **Verification / recovery:** see implementation-plan.md §18 and architecture.md §13. Preserve records and objects together during recovery; do not reset the workspace. CHG-01's closed-storage baseline and CHG-05's no-submission limitation are superseded only for this slice.


## 15. Cashier drill-down, document preview modal, and TL review/return: CHG-12

- **Date / status:** 2026-11-20; confirmed by the user and implemented locally.
- **Evidence / authority:** user requested: (1) Cashier card click navigates into that category list only with back button; (2) In-page modal preview for Aadhaar, PAN, and payment slips rather than downloading; (3) SO "Send to TL" disabled/greyed-out on hover until Cashier verifies advance payment; (4) Team Leader actions desk with verification checklist, approval to SM, and return to SO for rework with mandatory reason.
- **Before / after:**
  - `/cashier` master-detail navigation: clicking category cards filters to that method list only with `← Back to Cashier Categories` link.
  - Documents render in an in-page modal dialog (`DocumentPreviewModal`) supporting PDF viewports and JPEG/PNG previews.
  - SO "Send to TL" is disabled with tooltip whenever initial booking advance is unverified.
  - Team Leader review desk: 4-point verification checklist (Vehicle/Variant, Advance Receipt, Registered Owner, KYC documents).
  - Return workflow (`return_booking_tl`): TL provides required reason; booking reverts to draft; audit event logged; SO view displays prominent return alert banner with TL remarks.
- **Trace / dependencies:** R-01, R-03, R-05, R-06, R-11; D-07, D-14, D-17. All database checks pass.


## 16. Vehicle allocation, customer intimation, balance payment, and Back Office handover: CHG-13

- **Date / status:** 2026-11-20; confirmed by the user and implemented locally.
- **Evidence / authority:** user confirmed real-world dealership process: (1) SM enters VIN / Chassis number to allocate vehicle; (2) SO calls customer to announce allocation and request full balance payment; (3) Customer remits balance payment; (4) Cashier verifies funds and issues official balance receipt; (5) Only then does SM hand over file to Back Office for fulfillment (PDI, VAHAN, Invoicing).
- **Before / after:**
  - Expanded booking states to include `allocated` (`check(state in ('draft','tl_review','sm_review','allocated','bo_review'))`).
  - Stored procedure `allocate_vehicle_sm`: SM records VIN/Chassis allocation; booking moves to `allocated`.
  - Stored procedure `record_customer_intimation`: SO logs customer call notes and payment arrangement.
  - Stored procedure `record_booking_payment`: supports `payment_type = 'balance_payment'` with proof slip.
  - Cashier verification: Cashier verifies balance payment and issues official receipt.
  - Stored procedure `handover_to_bo_sm`: SM hands over to Back Office (`bo_review`), strictly gated on Cashier-verified balance payment. Initializes `bo_preparations` desk.
- **Trace / dependencies:** R-01, R-05, R-08, R-11; D-14, D-17, Q-05. Total 367 automated database checks and full Next.js application build verified.


## 17. Sales Manager Combined Sign & Allocate Vehicle with Official Verified Stamp: CHG-14

- **Date / status:** 2026-11-27; confirmed by the user (Option 1) and implemented locally.
- **Evidence / authority:** user confirmed Option 1: Combined "Sign & Allocate Vehicle". On the SM review screen, when the SM enters the vehicle Chassis / VIN number, the action button is labeled "Sign & Allocate Vehicle". Clicking this single button simultaneously: (1) Assigns the vehicle VIN/Chassis number; (2) Records the SM digital signature timestamp and actor in the database; (3) Immediately applies the green verified seal (`public/images/verified.png`) across the file (Order Booking Form modal over Dealer Authorised Signatory, master booking dossier header banner, Back Office workbench summary, and SM desk queue).
- **Before / after:**
  - `allocate_vehicle_sm` stored procedure atomically records:
    - In `sales_submissions`: `allocation_ref`, `allocated_at = now()`, `allocator_name`, `sm_approved_at = now()`, `sm_approver_name`.
    - In `bookings.data`: `sm_signed_at = now()`, `sm_signer_name`, `sm_signature_type = 'digital_verified_stamp'`.
    - Creates immutable `booking_versions` snapshot and logs audit event `booking.vehicle_allocated`.
  - Button on SM review desk is labeled "Sign & Allocate Vehicle" with explicit dual-action dealership explanation.
  - Order Booking Form (`ObfPreviewModal`) renders the authentic green circular rubber stamp (`/images/verified.png`) rotated (-7deg) overlapping the Authorised Signatory of the Dealer line, accompanied by the digital signing metadata and VIN, plus the top modal replica badge.
  - Master Booking File (`/bookings/[id]`) displays the prominent Dealer Authorized Signatory Verified banner with verified stamp thumbnail and VIN summary.
  - Back Office workbench (`/back-office/[id]`) displays the verified SM dealer sign-off thumbnail in the master file reference strip.
  - Sales Manager Desk (`/sales-manager`) shows the verified stamp badge next to allocated files in the table queue and "Sign & Allocate →" for files awaiting allocation.
- **Trace / dependencies:** R-01, R-05, R-08; D-14, D-19.


## 18. Back Office Sequential Departmental Handover Gates and Clean Desk UI: CHG-15

- **Date / status:** 2026-11-30; confirmed by the user and implemented locally.
- **Evidence / authority:** user requested: (1) In Back Office workbench (`/back-office/[id]`), 3 clean handover buttons: "Dispatch to Insurance", "Dispatch to Accounts", and "Dispatch to Accessories"; (2) Strict sequential unlocking logic: BO preparations (Form 20, Disclaimer, VAHAN reference, PDI) must be satisfied before Insurance is unlocked; Insurance must be dispatched first, and Accounts is unlocked only after Insurance issues the official policy (Rule D-16: Insurance precedes invoicing); Accessories is unlocked only after Accounts is dispatched; (3) Clean UI matching dealership design standards with step badges, locked explanations, and completion summaries.
- **Before / after:**
  - Stored procedure `dispatch_bo_department` enforces sequential gates at the database boundary:
    - Target `insurance`: checks `pdi_status = 'passed'` and `vahan_app_no IS NOT NULL`.
    - Target `accounts`: strictly requires `insurance_dispatched_at IS NOT NULL` and `insurance_completed_at IS NOT NULL` (issued policy, invariant D-16).
    - Target `accessories`: strictly requires `accounts_dispatched_at IS NOT NULL`.
    - Allows execution for bookings in both `allocated` and `bo_review`, advancing state to `bo_review`.
  - Server action `dispatchBODepartment` in `src/modules/bookings/actions.ts` handles atomic dispatching and maps PostgreSQL domain error exceptions to clear user notifications.
  - Back Office workbench (`src/components/back-office/bo-workbench-split.tsx`) renders 3 sequential cards:
    - Step 1 of 3: Insurance Desk (unlocked once BO preparations pass; shows issued policy details).
    - Step 2 of 3: Accounts Desk (strictly locked until Insurance policy is issued; shows invoice clearance details).
    - Step 3 of 3: Accessories Desk (strictly locked until Accounts is dispatched; shows fitment/bill forward details).
    - Clean responsive styling in `bo-workbench-split.module.css` with step indicators, ready/locked/completed states, and contextual notices.
- **Trace / dependencies:** R-08, R-09, R-10, R-11; D-16, D-17. Automated tests verify all sequential gate constraints at the database boundary.


## 19. Minimal Fixed-Tie-Up Insurance Handoff: CHG-16

- **Date / status:** 2026-12-15; confirmed by the user and implemented locally.
- **Evidence / authority:** User confirmed that Nippon Toyota operates under a third-party fixed insurance tie-up (Toyota Insurance Broker / TIB), so Insurance staff perform policy underwriting externally and only need to submit a minimal handoff here: `Policy / Cover Note No.`, `Policy Copy (PDF / JPEG)`, and `Verified customer, nominee, bank hypothecation, and chassis in TIB` attestation, while defaulting the tie-up partner automatically (`Toyota Insurance Broker`).
- **Before / after:**
  - Migration `supabase/migrations/20261215000100_insurance_minimal_handoff.sql` updates `public.record_insurance_policy` so `p_policy_number` is required while `p_company_name` defaults to `'Toyota Insurance Broker'` and `p_idv` / `p_premium` / `p_policy_type` / `p_start_date` / `p_end_date` / `p_nominee_*` / `p_hypothecation_bank` / `p_add_ons` are optional (preserving existing `insurance_policies` columns and historical rows).
  - Removed manual insurer selection chips, policy type, IDV, gross premium, validity dates, nominee inputs, hypothecation input, and add-on checkboxes from the Insurance desk workbench (`src/components/insurance/insurance-workbench.tsx`) and master booking Insurance view (`src/app/(workspace)/bookings/[id]/page.tsx`).
  - Kept secondary customer/vehicle/nominee/hypothecation reference details in a closed-by-default collapsible `Details for Issuance` section on `/insurance/[id]` for copy-pasting into TIB when needed.
  - Updated `src/app/(workspace)/insurance/page.tsx` queue rows and summary banners so missing IDV/premium values do not display `₹0`.
- **Trace / dependencies:** R-09, R-20; D-16, D-19; SRC-I01–SRC-I10; Q-02, Q-07 remain open for final physical retention / Tally evidence confirmation.


## 20. Separate Insurance Policy Save and Send to Back Office Confirmation Modal: CHG-17

- **Date / status:** 2026-12-15; confirmed by the user and implemented locally.
- **Evidence / authority:** User requested separating saving policy details (`Add Policy` / `Update Policy`) from returning the file to Back Office (`Send to Back Office`) with distinct button colours, and opening a clean confirmation modal on `Send to Back Office`.
- **Before / after:**
  - Migration `supabase/migrations/20261215000300_separate_insurance_save_and_return.sql` adds `p_complete boolean default true` to `public.record_insurance_policy` (saving `status = 'pending'` without setting `insurance_completed_at` when `false`) and adds `public.return_insurance_to_bo(p_operation, p_booking, p_revision)` to finalize `status = 'issued'` and `insurance_completed_at = now()` atomically for active branch `Insurance` staff.
  - Added `saveInsurancePolicy` and `returnInsuranceToBo` in `src/modules/insurance/actions.ts`.
  - Updated `src/components/insurance/insurance-workbench.tsx` with side-by-side `Add Policy` / `Update Policy` (`#0f172a`) and `Send to Back Office` (`#16a34a`, muted when policy is unsaved or has unsaved file preview) plus a confirmation/blocked modal before returning the file to BO.
- **Trace / dependencies:** R-09; D-16; SRC-I07–SRC-I10.


## 21. Back Office Multi-Form Selector and Accounts Queue Cleanup: CHG-18

- **Date / status:** 2026-12-15; confirmed by the user and implemented locally.
- **Evidence / authority:** User confirmed adding the 4 initial Back Office form templates from `public/templates/` (`form20_template.pdf`, `FORM-21.pdf`, `FORM-22.pdf`, `form34_template.pdf`) behind a **"What forms would you like to add?"** selector, plus cleaning up the `/accounts` queue page.
- **Before / after:**
  - Migration `supabase/migrations/20261215000400_bo_multi_forms.sql` adds `bo_preparations.added_forms text[]`, permits `'form21'`, `'form22'`, `'form34'` in `booking_documents.kind` and `private.lock_booking_for_document` / `private.document_object_insert`, and adds `public.set_bo_added_forms(p_booking, p_forms)` for active branch BO/SM/Admin staff after PDI passes.
  - Added catalog `src/modules/back-office/forms-catalog.ts`, shared template preview/print/signed-upload component `src/components/back-office/bo-template-form-pane.tsx`, and updated `/api/booking-documents` whitelist.
  - Updated `src/components/back-office/bo-workbench-split.tsx` and `bo-file-bundle-viewer.tsx` so untouched files show **"What forms would you like to add?"** inline, populated files show added forms + **`+ Add Form`** modal, and signed Form 21/22/34 copies appear in Split View.
  - Simplified `src/app/(workspace)/accounts/page.tsx` and `accounts.module.css` to match `/back-office` and `/insurance` with `QueueAutoSearch` and spaced rows.
- **Trace / dependencies:** R-08, R-10; D-19; SRC-B04; Q-02 remains open for remaining conditional forms and retention rules.


## 22. Interactive Filling, Preview, and A4 Print Pipeline for Form 21, Form 22, and Form 34: CHG-19

- **Date / status:** 2026-12-15; confirmed by the user and implemented locally.
- **Evidence / authority:** User requested extending the interactive auto-prefill, editable fields, live mapped A4 sheet preview, A4 printing, and signed upload pipeline used by Form 20 to **Form 21**, **Form 22**, and **Form 34** before proceeding with Accounts cleanup.
- **Before / after:**
  - Migration `supabase/migrations/20261215000500_bo_extra_forms_data.sql` adds `bo_preparations.forms_data jsonb not null default '{}'::jsonb` and `public.save_bo_form_data(p_booking uuid, p_form_key text, p_data jsonb)` gated to active branch BO/SM/Admin after PDI passes.
  - Added rendered A4 template images (`public/templates/form21-page-1..2.png`, `form22-page-1..2.png`, `form34-page-1.png`) and coordinate/prefill schema `src/modules/back-office/extra-forms.ts` plus server action `saveBoExtraFormData` in `src/modules/back-office/actions.ts`.
  - Replaced `bo-template-form-pane.tsx` with `src/components/back-office/bo-extra-form-editor.tsx`, providing `Edit Details` (auto-prefilled from Booking/Form 20/Allotment with auto-save), `Preview Form 21/22/34` (mapped PNG sheets, zoom, ink colour, text size, Handwritten/Typed switch, drag-to-adjust field offsets), progressive **`Print A4`** -> **`Upload Signed`**, and Split View sheet rendering in `src/components/back-office/bo-file-bundle-viewer.tsx`.
- **Trace / dependencies:** R-08; D-19; SRC-B04.


## 23. Finance Officer Role, Receipt Forwarding to Accounts, Side 3 Commercial Ledger & Month-End Closing: CHG-20

- **Date / status:** 2026-12-16; confirmed by the user and implemented locally.
- **Evidence / authority:** User introduced a dedicated branch-scoped `Finance` Officer role to provide overall branch file tracking, forward both Cashier-verified customer receipts and Bank Loan DO / NEFT disbursement receipts to Accounts, manage Side 3 commercial calculations and `NETT` P&L (superseding CHG-05's interim BO assignment of Side 3 calculations), and sign off Month-End Closing with completed-file period locking.
- **Before / after:**
  - Migrations `supabase/migrations/20261216000100_add_finance_role.sql` and `20261216000200_finance_officer_workflow.sql`:
    - Add `'Finance'` to `public.staff_role`, expand `booking_payments` to support `'loan_disbursement'` + `'finance_do'` / `'neft_rtgs'` + forwarding columns (`forwarded_to_accounts_at`, `forwarded_to_accounts_by`, `finance_batch_ref`, `finance_notes`).
    - Add `public.finance_ledger_entries` (Side 3 commission, subvention, TKM support, department incentives, discounts, interest, `NETT`, per-file month lock) and `public.month_end_closings` (branch monthly cohort close/reopen audit registry), with branch-scoped RLS restricting Side 3 P&L visibility to `Finance`, `Accounts`, `SM`, and `Admin`.
    - Add atomic RPCs: `forward_receipts_to_accounts`, `record_finance_disbursement_receipt`, `save_finance_ledger_entry`, `close_finance_month`, and `reopen_finance_month`.
    - Seed branch demo login `fin@test.com` (`Demo Finance Officer`, Kalamassery).
  - Added `/finance` (`src/components/finance/finance-control-tower.tsx`), `/finance/[id]` (`src/components/finance/finance-file-desk.tsx`), server actions (`src/modules/finance/actions.ts`), Side 3 physical ledger sync (`src/components/ledger/ledger-sides-3-4.tsx`), and **Finance Receipt Clearance** card in `/accounts/[id]`.
- **Trace / dependencies:** R-02, R-10, R-15, R-19; supersedes CHG-05 for Side 3 calculations ownership.


## 24. Sales Manager Discount Verification & Order-ID Stock Blocking Integration: CHG-21

- **Date / status:** 2026-12-16; confirmed by the user and implemented locally.
- **Evidence / authority:** User reported from dealership leadership meeting that the Sales Manager's primary responsibility is verifying & approving customer discounts / complimentary VAS rather than manual chassis typing, and that external Stock Blocking events should automatically match bookings by `(branch_id, Order ID = booking_number)` and reflect across the workflow and physical ledger.
- **Before / after:**
  - Migration `supabase/migrations/20261216000300_sm_discount_and_stock_blocking.sql`:
    - Adds discount verification (`proposed_discount`, `approved_discount`, `discount_verified_at`, `discount_verified_by`, `discount_verifier_name`, `discount_remarks`) and stock blocking metadata (`stock_block_ref`, `stock_blocked_at`, `stock_block_source`, `engine_no`) to `public.sales_submissions`.
    - Adds `public.stock_block_events` (`matched`, `unmatched_order_id`, `ambiguous_order_id`, `released`) with branch-scoped `SELECT` RLS for `SM`, `BO`, `Finance`, `Accounts`, and `Admin`.
    - Adds atomic RPCs `public.verify_discount_sm`, `public.return_booking_sm`, `public.sync_stock_block_by_order`, `public.rematch_stock_block_event`, and `service_role`-only `public.ingest_stock_block_webhook`, advancing `sm_review` to `allocated` (or `bo_review` when verified balance/margin/loan payment exists) once both discount verification and stock blocking hold in either order, and syncing approved discount into `finance_ledger_entries.dealer_discount`.
  - Added webhook endpoint `POST /api/integrations/stock-block` (`src/app/api/integrations/stock-block/route.ts`) authenticated by `x-stock-block-secret` and server actions (`src/modules/sales-manager/actions.ts`).
  - Added optional Deal & discount request fields (`requested_discount`, `existing_customer`, `discount_notes`) in `src/modules/bookings/fields.ts` and `src/components/bookings/draft-editor.tsx`.
  - Refactored `/sales-manager` (`src/app/(workspace)/sales-manager/page.tsx`) and `/sales-manager/[id]` (`src/components/sales-manager/sm-file-workbench.tsx`) with Discount Verification, Stock Blocking Sync & Simulator (`src/components/sales-manager/stock-block-sync-panel.tsx`), unmatched Order-ID re-linking, and collapsible manual VIN fallback.
  - Bound matched `engine_no`, `stock_block_ref`, `approved_discount`, `existing_customer`, and `discount_remarks` into the Physical 4-Sided Ledger (`src/components/ledger/ledger-types.ts`, `src/components/ledger/ledger-sides-1-2.tsx`).
- **Trace / dependencies:** R-05, R-07, R-14, R-18; D-18, D-19; supersedes CHG-03's manual-VIN-first SM focus while preserving manual override as fallback.


## 25. Team Leader Counter-Check, Address Right/Wrong Verification, and Document Correction Workbench: CHG-22

- **Date / status:** 2026-12-16; confirmed by the user and implemented locally.
- **Evidence / authority:** User defined the Team Leader's primary responsibility as counter-checking documents and customer/registration addresses (marking Right or Wrong) and correcting mistakes directly before forwarding to the Sales Manager.
- **Before / after:**
  - Migration `supabase/migrations/20261216000700_tl_counter_check_and_corrections.sql`:
    - Expands `public.sales_submissions` with `tl_address_status` (`right` / `corrected` / `wrong`), `tl_address_notes`, `tl_aadhaar_status` (`right` / `replaced` / `wrong`), `tl_pan_status` (`right` / `replaced` / `wrong`), `tl_correction_summary`, `tl_checked_at`, and `tl_checked_by`.
    - Updates `private.lock_booking_for_document` and `private.document_object_insert` so active team `TL` (and `Admin`) can upload/replace `aadhaar` and `pan` scans during `tl_review`.
    - Adds atomic RPC `public.save_tl_counter_check` so TL can correct customer/registration address fields directly in `tl_review` while keeping valid KYC `owner_snapshot` records synchronized, and gates `public.approve_booking_tl` on having both ready KYC documents and zero items marked `wrong`.
  - Added dedicated `/team-leader` queue (`src/app/(workspace)/team-leader/page.tsx`) and split-screen Counter-Check Workbench (`/team-leader/[id]`, `src/components/team-leader/tl-counter-check-workbench.tsx`) with inline live Aadhaar/PAN/Payment document viewer on the left and Right/Wrong toggles, address correction editor, and document replacement uploader on the right.
  - Updated `TL` login landing and persistent sidebar (`src/modules/identity/actions.ts`, `src/components/workspace/persistent-workspace-shell.tsx`, `src/components/workspace/roles.ts`).
- **Trace / dependencies:** R-04, R-05; D-18.


## 26. Rigid Pipeline Enforcement (SO → TL Basic Checks → SM Discount Verification): CHG-23

- **Date / status:** 2026-12-16; confirmed by the user and enforced across database & UI.
- **Evidence / authority:** User explicitly instructed enforcing the sequence `SO -> TL (verify basic checks) -> SM (verify & sign discounts)` rigidly without skip paths.
- **Before / after:**
  - Migration `supabase/migrations/20261216000800_enforce_rigid_so_tl_sm_pipeline.sql`:
    - Restricts `save_tl_counter_check` and `approve_booking_tl` strictly to active team `TL`, and `verify_discount_sm`, `allocate_vehicle_sm`, and `handover_to_bo_sm` strictly to active branch `SM` (removing Admin inheritance).
    - Requires explicit TL verification (`tl_checked_at is not null` and `tl_address_status`/`tl_aadhaar_status`/`tl_pan_status` valid and not `'wrong'`) plus latest ready Aadhaar/PAN snapshots before `approve_booking_tl` can move a file to `sm_review`.
    - Requires TL approval (`tl_approved_at` and `tl_checked_at`) before `verify_discount_sm` can sign off discounts, and strictly requires `discount_verified_at` before `allocate_vehicle_sm`, `handover_to_bo_sm`, `apply_stock_block_internal`, or `rematch_stock_block_event` can advance a booking past `sm_review`.
  - UI hardening:
    - Removed legacy inline `approveTL` and `allocateVehicleSM` shortcut forms from `src/app/(workspace)/bookings/[id]/page.tsx`, routing TL/SM directly to `/team-leader/[id]` and `/sales-manager/[id]`.
    - Required explicit selection of `Right`/`Corrected` on Address, Aadhaar, and PAN in `src/components/team-leader/tl-counter-check-workbench.tsx` (no pre-defaulted `'right'`).
    - Gated the manual VIN fallback in `src/components/sales-manager/sm-file-workbench.tsx` on `isDiscountVerified`.
- **Trace / dependencies:** R-04, R-05, R-07; D-18; supersedes CHG-21/CHG-22 fallback paths where discount verification could be bypassed.


## 27. Single `Order ID` Standardization & Three-Platform Intake (`CTDMS` + `Stock Blocking` → Portal): CHG-24

- **Date / status:** 2026-12-16; confirmed by the user and implemented locally.
- **Evidence / authority:** User explained that booking first completes in CTDMS and Stock Blocking before the portal file starts, and requested standardizing on one unique primary identifier (**Order ID**) across all desks instead of showing multiple IDs (`Customer ID`, `Booking number`, `Enquiry number`) or making SO re-type CTDMS data.
- **Before / after:**
  - Migration `supabase/migrations/20261216000900_ctdms_order_sync_and_single_order_id.sql`:
    - Adds `public.ctdms_orders` staging table keyed uniquely by `(branch_id, norm_order_id)`, with `upsert_ctdms_order` (branch `SO`/`TL`/`SM`/`BO`/`Admin`) and `service_role`-only `ingest_ctdms_order_webhook`.
    - Enforces branch-level unique active `Order ID` on `public.bookings` (`bookings_branch_order_unique_idx` + `duplicate_order_id` guard in `save_booking_draft`).
    - Auto-claims waiting `unmatched_order_id` Stock Blocking events (`private.claim_stock_block_for_booking`) the moment an SO opens/saves a matching `Order ID` draft, and preserves matched VIN/Engine across `send_booking_to_tl` and `return_booking_tl`.
    - Removes `customer_code` and `enquiry_number` from mandatory `send_booking_to_tl` checks (`booking_number` / `Order ID` is sufficient).
  - Added `POST /api/integrations/ctdms` (`src/app/api/integrations/ctdms/route.ts`), lookup/sync actions (`src/modules/integrations/actions.ts`), and the **Link by Order ID** bar + synced-order selector on `/bookings/new` (`src/components/bookings/order-intake-workbench.tsx`).
  - Hidden redundant `CTDMS reference` fields (`customer_code`, `enquiry_number`) from the core draft UI (`src/modules/bookings/fields.ts`) while preserving them silently when synced, and standardized queue/header badges across `/bookings`, `/cashier`, `/back-office`, `/insurance`, `/accounts`, `/accessories`, and `/security` on `Order ID`.
- **Trace / dependencies:** R-03, R-04, R-05, R-07; D-18.


## 28. Assigned SO WhatsApp Notifications via DoubleTick: CHG-25

- **Date / status:** 2026-12-28; confirmed by the user and implemented locally (live sending awaits user-supplied DoubleTick API key and sender/template configuration; runs in safe simulated mode locally without external credentials).
- **Evidence / authority:** User explicitly confirmed sending DoubleTick WhatsApp template notifications **only to the assigned Sales Officer (`bookings.so_id`)** at confirmed registration milestones, superseding the WhatsApp deferral in `A-04` for this specific SO notification flow while keeping Customer/TL un-notified and keeping Sales Manager completed-registration visibility restricted to **Temporary registrations only** until Permanent post-waiting completion is finalized.
- **Confirmed trigger scope:**
  - **Insurance Done → Sent to Back Office (`insurance_done`)**: Fires for both Temporary and Permanent bookings when Insurance completes/returns to BO.
  - **Temporary Registration (`temp_reg_completed`)**: Fires **one combined WhatsApp message** when Road Tax is saved (`record_road_tax_payment` marks Temporary Registration immediately completed), avoiding duplicate Road Tax + Completion alerts at the same step.
  - **Permanent Registration (`perm_waiting_plate`)**: Fires **one WhatsApp message** when Road Tax is saved (`record_road_tax_payment`), informing the SO that Road Tax is paid and the booking is waiting for permanent vehicle number allocation in BO. Post-waiting Permanent completion alerts are deferred until that flow is confirmed.
- **Before / after:**
  - Migration `supabase/migrations/20261228001000_so_whatsapp_doubletick_notifications.sql` adds normalized `whatsapp_number` to `public.staff`, `public.so_whatsapp_notifications` (uniquely keyed by `(booking_id, stage)`), `public.update_staff_whatsapp`, `public.prepare_so_whatsapp_notification`, and `public.record_so_whatsapp_result`.
  - Added DoubleTick client (`src/lib/doubletick.ts`) and stage notification coordinator (`src/modules/notifications/so-whatsapp.ts`), wired non-blockingly into Insurance and Road Tax server actions and exposed in `/staff` and `/bookings/[id]`.
- **Trace / dependencies:** Updates engineering default `A-04` for assigned-SO registration milestone alerts; R-06, R-11, R-13.


## 29. Temporary Registration Certificate Gate in Back Office: CHG-26

- **Date / status:** 2026-12-29; confirmed by the user and implemented locally.
- **Evidence / authority:** User instructed that after Accounts completes Road Tax payment and returns the file to Back Office, Back Office must upload the Temporary Registration Certificate for Temporary Registration bookings — only then is Temporary Registration considered complete (superseding the Road Tax auto-completion rule in `CHG-25` while leaving all `perm_waiting_plate` and Permanent plate rules unchanged).
- **Before / after:**
  - Migration `supabase/migrations/20261229000400_bo_temp_reg_certificate_gate.sql`:
    - Adds `'temp_registration_certificate'` to `booking_documents_kind_check`, `private.lock_booking_for_document`, and `private.document_object_insert` (active branch `BO` / `Admin` while booking is not archived).
    - Adds `temp_cert_document_id` to `public.bo_preparations`.
    - Updates `public.record_road_tax_payment` so recording Road Tax **no longer** sets `reg_completed_at`, `reg_completion_mode = 'temporary'`, or `rc_status = 'temporary_completed'` on Temporary bookings.
    - Adds `public.complete_temp_registration(p_operation, p_booking, p_revision, p_document_id, p_temp_reg_no)` requiring active `BO`/`Admin`, `registration_type = 'temporary'`, recorded `road_tax_receipt_no`, and a ready/finalized `'temp_registration_certificate'` document before marking `reg_completion_mode = 'temporary'`, `rc_status = 'temporary_completed'`, and `reg_completed_at = now()`, plus logging `rto.temporary_registration_completed`.
  - Notification alignment (`src/modules/accounts/actions.ts`, `src/modules/back-office/actions.ts`): `recordRoadTaxPayment` skips `temp_reg_completed` for Temporary bookings; `completeTempRegistrationAction` fires `notifyAssignedSoStage({ stage: 'temp_reg_completed' })` once BO uploads the certificate and completes registration.
  - UI & queue alignment: `BoVahanApplicationPane`, `BoSplitWorkspace`, `/back-office`, `/sales-manager` (`SmTempRegistrationsPanel`), and `/bookings/[id]` keep Temporary bookings waiting after Road Tax until `temp_registration_certificate` is uploaded and completed, and surface the certificate alongside the Road Tax receipt on SM's Temporary Registrations view.
- **Consequences for existing records:** Pre-existing bookings already marked `reg_completed_at IS NOT NULL` retain their completed state; new or pending Temporary bookings with Road Tax paid (`reg_completed_at IS NULL`) wait in Back Office until BO uploads the Temporary Registration Certificate.
- **Trace / dependencies:** Updates `CHG-25` Temporary trigger timing; R-06, R-11, R-13.












