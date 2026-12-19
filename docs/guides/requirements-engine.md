# AI Requirements Engine

**Purpose:** turn what a client tells you (conversations, files and connected systems) into a versioned specification, a tiered proposal and an interactive demo, with scope drift visible at every step.
**Who uses it:** Managers and Admins run clients and projects; people on a project read and edit specs; reviewers review; only roles with `pricing.view` see prices.

The engine works offline with `AI_PROVIDER=fake` (simulated output). For real output, add provider keys: see [AI providers](ai-providers.md).

## 1. Client and project

Create a client under **Clients and projects** (`/clients`), then a project. A project has these tabs: Overview, Team chat, Sources, Specs, Proposals, Ask AI, Analysis, Plan, Exports and AI activity (tabs you cannot use are hidden).

## 2. Intake

- **Sources** (`/projects/<id>/sources`): files, notes and transcripts from the client. Upload PDFs, images, DOCX, XLSX or CSV and text transcripts. PDFs and images are sent to the model natively; Word and Excel files are converted to text first.
- **Connected systems** (`/projects/<id>/connectors`): Managers connect a client system described by OpenAPI. Credentials are stored encrypted in the vault, and calls are read-only.
- **Ask AI** (`/projects/<id>/chat`): ask questions about the project's sources.
- **Analysis** (`/projects/<id>/elicitation`): what the AI understood, the open questions and how ready the project is for a spec. From here you **write the specification**.

![Requirements engine chat gathering client requirements for a project](../screenshots/requirements-engine-chat.png)

Every AI job runs in the worker step by step; **AI activity** (`/projects/<id>/runs`) shows each one with live progress.

## 3. Specifications

The engine produces a structured specification made of blocks: requirements with stable IDs, user stories, acceptance criteria (Given / When / Then), risks, assumptions, open questions and decisions. Open specs from **Specifications** (`/specs`) or the project's **Specs** tab. Each spec has:

| Tab | What it is for |
|---|---|
| Read | The current version |
| Edit | The structured editor, with comments on blocks and AI rewrite of a section, shown as a diff to accept or reject |
| Changes | Change requests against the agreed version, with approval |
| Reviews | Assign internal reviewers; reviewers work from **Reviews** (`/reviews`) |
| Questions | Open questions to resolve with the client |
| Versions | Immutable versions; mark a version as agreed (baseline) |
| More → Compare versions | Two versions side by side, with what changed marked (redline) |
| More → Requirement map | Every requirement with its section, module and where it came from |
| More → History | Every saved version, agreement, review and change, kept for good |
| More → AI check | The AI reads the draft for clashes and gaps; a person decides |

![Specification editor with structured requirement, user story and acceptance criteria blocks](../screenshots/spec-editor.png)

![Redline diff between two specification versions](../screenshots/spec-versions-diff.png)

Agreed (baselined) versions cannot be edited or deleted: a database trigger enforces it.

## 4. Plan and proposals

- **Plan** (`/projects/<id>/blueprint`): the one-page build plan you walk the client through.
- **Proposals** (`/projects/<id>/proposals`): offers and prices you send to the client. A proposal has **tiers** (for example basic, standard and full), the **scope** each tier includes, **pricing** per tier, the client-facing **document** and an internal **review**.

![Proposal builder with three pricing tiers and scope per tier](../screenshots/proposal-builder.png)

**Pricing visibility:** prices are visible only with `pricing.view` (Managers and Super Admins by default). They are stored in a separate `pricing` schema reachable only through a separate database role, and canary tests check that no price leaks into exports, share links, reviewer views or AI prompts. Sharing prices outside the company needs the grant-only `pricing.share_external`.

## 5. Demos, exports and share links

- **Exports** (`/projects/<id>/exports`): PDF and Word files of specs and proposals, and click-through HTML demos generated from the spec. Exports are rendered by the worker.
- **Demos** are served from `DEMO_ORIGIN`, a separate hostname with a strict Content-Security-Policy, so a demo's scripts cannot read the portal session.
- **Share links** share one specific version (and optionally its demo) with a client at `/share/<token>`. A link is pinned to that version, expires after the number of days you choose, can be revoked, and records client **acknowledgements** (name, title, verified email and the content hash they saw). If the content looks like it contains prices, you must acknowledge a warning before the link is created. Only a hash of the token is stored.

![Client share link page for a version-pinned demo with an acknowledgement form](../screenshots/demo-share-link.png)

## Tips

- Mark a version as agreed as soon as the client accepts it. After that, every change goes through a change request, and History shows everything that happened.
- The egress guard runs before every AI call, so stored prices and staff legal names never reach a provider.
