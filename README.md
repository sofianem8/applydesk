# ApplyDesk

*[Version française](README.fr.md)*

ApplyDesk is a local-first macOS desktop app (Electron + React) that helps you apply for jobs honestly. It checks a job posting against your **real** profile and generates an ATS-optimised CV and cover letter with Claude Code. After that it tracks the application, from the job board to the recruiter's reply.

It uses no SaaS backend and needs no account. The app runs on your Mac and drives the `claude` CLI. Your data stays in local files and in your Obsidian vault.

> **Status:** early project (first commit November 2026), built and used by one person. The UI is in French for now, and English is on the roadmap. Expect rough edges.

## Why

Most "AI job application" tools ask you to upload your CV and personal data to a closed service. They then send back generic, often embellished applications. ApplyDesk does the opposite:

- **Only true facts.** Claude may only use facts from your profile, your answers to its questions and your application file. Missing requirements are reported as missing and are never invented.
- **Local first.** Documents are converted to text on your machine. Only emails that look like recruiter replies are sent to Claude. The rest of your mailbox never leaves the Mac.
- **No surprise spending.** Background jobs never call Claude before you have run them once by hand. Daily caps limit automatic evaluations.
- **A human makes the final call.** ApplyDesk never solves CAPTCHAs, refuses password fields, never ticks consent boxes and never clicks the final "Submit application" button.

## Features

### 1. Job posting → evaluation
Paste a job posting or a link (Workday and Eightfold are read through their public APIs, other sites through a hidden browser window). Claude returns a structured result:

- a fit score: a weighted average of 7 dimensions, computed by the app, plus an estimated chance of getting an interview;
- the posting's requirements, each marked covered, partial or missing, with the matching evidence from your profile;
- ATS keywords, split into those you can honestly claim and those you should not;
- likely salary bands (entry level, +2, +4 and +6 years) with a confidence level for each figure;
- a comparison with your current job: criteria, 2-year trajectory, exit options, pros and cons, exposure to AI;
- an application angle: true differentiators, gaps to own, level to target, questions to confirm.

The evaluation is also written to your Obsidian vault, and a tracking note is regenerated.

### 2. CV + cover letter
Claude Code runs headless with the `candidature-ats` skill. It writes a spec, builds `.docx` and `.pdf` files, and checks page fill and keyword coverage. The app then lists the files, the points to check before sending, and the gaps the letter owns.

### 3. Interview prep
For each interview it prepares the likely format, a 30-second and a 2-minute pitch, key messages, and 15 to 25 likely questions with suggested first-person answers and traps to avoid. It also covers the likely case study, salary and logistics positions, questions to ask, and a checklist.

### 4. Clarifications that persist
The questions raised by evaluations wait in a dedicated tab. Your answers are passed to every later run. If you choose, they are also written, with a date, back to your profile note.

### 5. Job watch
The app watches job lists: RSS feeds, Workday, Eightfold, job aggregators, or any results page rendered in a hidden window. New postings are filtered by excluded keywords first. Claude Sonnet then triages the rest, in one tool-less call per batch of 60. It can automatically evaluate the postings that match and build the application file. This runs only within a daily cap and only for postings less than 30 days old. Postings already online on the first pass are indexed without being triaged.

### 6. Recruiter mail (read-only)
The app reads your inbox and junk folders through Apple Mail (Apple Events) or Microsoft Graph (OAuth 2.0 + PKCE; you register your own Entra app, and refresh tokens are encrypted with the macOS Keychain). A local filter keeps only messages that look recruiter-related. Claude classifies them, in batches of 12, as acknowledgement, rejection, interview, information request or offer. It reads attached PDFs too. When it is confident, the application status moves forward on its own, and every automatic update can be undone. A status never moves backwards on its own.

### 7. Express CV (career fairs)
At a career fair, email yourself a short memo with the recruiter's address and the job type. ApplyDesk rebuilds a job brief from it, generates a CV and sends it to the recruiter through Apple Mail. It also saves a copy to iCloud Drive and emails you a confirmation. A cover email that is empty or still has placeholders is never sent.

### 8. Apply with Claude
When the application file is ready, ApplyDesk opens the posting in its own browser window and Claude fills in the form: identity, background, free-text fields, and the CV and letter PDFs. If the site needs an account, you log in yourself. Questions it cannot answer from your facts are left empty and listed for you. Consent boxes and the final submit stay with you.

### 9. Questions
You can chat about a posting with your profile, the evaluation and your clarifications in context, plus web search on demand.

## Profile sources

ApplyDesk needs true facts about you. You can combine three sources, and the app re-reads them on every run:

- an **Obsidian note** (`Profil.md`, optional; the path can be changed);
- **imported documents** (.docx, .pdf, .txt, .md, .rtf), converted locally with python-docx, PyMuPDF or `textutil`;
- a **questionnaire**: Claude asks 8 to 15 questions about what is missing, and your dated answers become a source.

## Requirements

- macOS (Apple Silicon tested). Mail integration and Keychain storage are macOS-specific for now.
- [Claude Code](https://docs.claude.com/en/docs/claude-code), installed and logged in (`claude` on your PATH, or its path set in the app's settings). It works with a Claude subscription or with `ANTHROPIC_API_KEY`. The app reads both from your login shell.
- Python 3 with `python-docx`, and LibreOffice (`soffice`) for PDF export.
- The Claude Code skill `~/.claude/skills/candidature-ats/`. It builds the CV and letter documents and is **not included in this repository yet**.
- At least one profile source.

The settings window (⌘,) checks each requirement. It also lets you choose paths and models (Opus by default for evaluation and generation, Sonnet for triage and form filling).

## Running

From source:

```bash
npm install
npm start
```

To build the packaged app:

```bash
npm run dist
```

The app ends up in `release/mac-arm64/ApplyDesk.app`. It is not signed: the first time you open it, right-click it and choose Open.

## Development

- `npm run dev:renderer` serves the UI at http://localhost:5174 with a mock API and sample data, for design work.
- `APPLYDESK_DEV_URL=http://localhost:5174 npx electron .` loads that UI inside Electron.
- `node scripts/eval-cli.mjs posting.txt --model opus --out result.json` runs an evaluation outside Electron, with exactly the app's prompt. `scripts/gen-cli.mjs` does the same for generation.
- `node scripts/offline-eval.mjs evaluation.json posting.txt --out DIR` validates a hand-written evaluation against the schema, computes the scores and writes the Obsidian note.
- `npm run typecheck` checks types.
- Prompts live in `src/main/prompts/`, and the output schema is in `src/shared/schema.ts`.
- Local data is stored in `~/Library/Application Support/ApplyDesk/`: `store.json`, plus `runs/` with the prompt and result of every run.

## Architecture

ApplyDesk uses Claude Code as a local backend:

- `src/main/claude.ts` runs `claude -p` with streamed JSON output and a JSON schema, so every evaluation is a typed object rather than free text.
- Multi-turn sessions (Apply with Claude) use `--input-format stream-json`. All built-in tools are turned off with `--tools ''`. The only tools Claude gets come from `resources/scripts/apply-browser-mcp.mjs`, a stdio MCP server run with Electron's Node. It relays each call to the app over loopback with a per-session token. Files are referred to by key (`cv_pdf`, `letter_pdf`) and never by path.
- `src/main/pipelines.ts` assembles prompts and stores results. `vault.ts` writes the Obsidian notes. `env.ts` finds binaries through the login shell. `watch/`, `mail/`, `express/` and `apply/` hold the background features.
- `src/renderer/` is a React UI with no CSS framework (variables in `styles/global.css`) and a light/dark theme that follows macOS.
- `src/shared/` holds the shared types and JSON schemas.

## Roadmap

- English UI and prompts
- Ship the CV/letter generation skill in the repo
- Tests for the schemas and pipelines
- Optional macOS-specific parts, for Windows and Linux support
- Extract the "Claude Code as a local backend" layer (structured-output runner and sandboxed browser MCP server) into a reusable package

## License

[MIT](LICENSE) © 2026 Sofiane Mebchour
