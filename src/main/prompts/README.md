# Prompt templates (Markdown with `{{PLACEHOLDER}}` tokens; a token may appear several times, `fill()` in `src/main/pipelines.ts` replaces every occurrence before calling `claude -p`). The fallback sentences quoted below are owned by `src/main/pipelines.ts` (`evaluateJob` / `generateDocuments`): keep them in sync.

`evaluate.md` (structured output = EVALUATION_SCHEMA in `src/shared/schema.ts`):
- `{{TODAY}}` ISO date · `{{POSTING}}` pasted posting text · `{{SOURCE_URL}}` posting URL or "(non fournie)" · `{{PROFILE}}` full text of the Obsidian profile sheet · `{{STRATEGY_NOTE}}` text of the job-search strategy note (pay grids, targets) or "(note de stratégie absente)"
- `{{CURRENT_JOB}}` current job label (e.g. "Entreprise — Intitulé du poste, Ville") · `{{CURRENT_SALARY_KEUR}}` gross annual k€ (e.g. 38) · `{{CURRENT_JOB_NOTES}}` benefits, remote policy, commute or "(aucune)"
- `{{WEB_SEARCH_RULE}}` (`settings.web_search`) either "Tu peux utiliser WebSearch au plus 4 fois, uniquement pour vérifier des fourchettes de salaire (guides Hays, Michael Page, Robert Walters, Glassdoor, grilles EPSO, fonction-publique.public.lu). Aucun autre outil." or "Tu n’as accès à aucun outil : réponds uniquement à partir des informations fournies et de tes connaissances, en qualifiant la fiabilité des chiffres." · `{{USER_NOTES}}` free notes typed by the user for this posting or "(aucune)"

`generate.md` (structured output = GENERATION_SCHEMA; needs Skill, Read, Write, Bash tools):
- `{{JOB_FILE}}` absolute path of the JSON job file written by the app · `{{LANG}}` `fr` or `en` · `{{FOLDER}}` application folder name "YYYY-MM Company — Role" · `{{VAULT_CANDIDATURES}}` / `{{SESSION_CANDIDATURES}}` absolute parent folders · `{{SKILL_PATH}}` absolute path of the candidature-ats skill folder · `{{PROFILE_PATH}}` absolute path of the profile sheet
- `{{EVALUATION_SUMMARY}}` digest of the latest evaluation (score, interview chance, target level, differentiators, gaps, requirements with status, true / absent ATS keywords) or "(pas d’évaluation : analyse l’annonce toi-même avec les mêmes règles)" · `{{INSTRUCTIONS}}` user's free-text instructions or "(aucune consigne particulière)" · `{{TODAY}}` ISO date used for the letter
- The job file written next to the prompt (`job.json`) also carries `theme` (`default` | `brand`), `user_notes`, `paths.profile` and `evaluation.score {overall, interview_chance}`; generate.md §1.2 documents them.


Added 2026-11-08: evaluate.md also takes `{{LIBRARY}}` (one line per book of the Obsidian library, or a disabled notice); generate.md takes `{{THEME}}` (JSON of the theme: string or `{accent}`), `{{READING_SELECTED}}` (bullet list or a none notice) and `{{SIGNATURE_IMAGE}}` (path or a none notice).
