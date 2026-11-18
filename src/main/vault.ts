import fs from 'node:fs';
import path from 'node:path';
import type { Evaluation, EvaluationDerived, EvaluationRun, InterviewRun, Job, Settings } from '@shared/types';
import { JOB_STATUS_LABELS } from '@shared/types';

/** "2026-11 Company — Role", safe for the file system and consistent with the existing folders. */
export function applicationFolderName(company: string, title: string, date = new Date()): string {
  const ym = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
  const clean = (s: string) =>
    s
      .replace(/[\/\\:*?"<>|]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  const c = clean(company) || 'Entreprise';
  const t = clean(title) || 'Poste';
  return `${ym} ${c} — ${t}`.slice(0, 110).trim();
}

export function computeDerived(ev: Evaluation): EvaluationDerived {
  const dims = ev.score.dimensions.filter((d) => d.weight > 0);
  const wsum = dims.reduce((a, d) => a + d.weight, 0);
  const overall = wsum ? Math.round(dims.reduce((a, d) => a + d.score * d.weight, 0) / wsum) : 0;
  const cov = (kind: 'must' | 'nice') => {
    const reqs = ev.requirements.filter((r) => r.kind === kind);
    const w = reqs.reduce((a, r) => a + r.weight, 0);
    if (!w) return kind === 'must' ? 0 : 100;
    const got = reqs.reduce((a, r) => a + r.weight * (r.status === 'covered' ? 1 : r.status === 'partial' ? 0.5 : 0), 0);
    return Math.round((100 * got) / w);
  };
  const kw = ev.keywords.length ? Math.round((100 * ev.keywords.filter((k) => k.in_profile).length) / ev.keywords.length) : 0;
  return { overall, must_coverage: cov('must'), nice_coverage: cov('nice'), keyword_coverage: kw };
}

const statusIcon = { covered: '✅', partial: '🟠', missing: '❌' } as const;
const advIcon = { offer: '➡️ offre', current: '⬅️ actuel', equal: '＝' } as const;
const aiLabel = { menace: 'Menacé', augmente: 'Augmenté', mixte: 'Mixte' } as const;
const recoLabel = { postuler: 'Postuler', postuler_sous_conditions: 'Postuler sous conditions', passer: 'Passer' } as const;

/** Entier borné : une note hors plage renvoyée par le modèle ferait planter String.repeat. */
const clampInt = (n: unknown, min: number, max: number) => Math.max(min, Math.min(max, Math.round(Number(n) || 0)));
const esc = (s: string) => String(s ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
const fmtDate = (iso: string) => {
  const d = new Date(iso);
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
};

export function evaluationMarkdown(job: Job, run: EvaluationRun): string {
  const ev = run.evaluation;
  const d = run.derived;
  const m = ev.meta;
  const lines: string[] = [];
  lines.push('---');
  lines.push('tags: [recherche-emploi, evaluation-poste, applydesk]');
  lines.push(`entreprise: "${esc(m.company).replace(/"/g, '\\"')}"`);
  lines.push(`poste: "${esc(m.title).replace(/"/g, '\\"')}"`);
  lines.push(`date_evaluation: ${run.created_at.slice(0, 10)}`);
  lines.push(`score: ${d.overall}`);
  lines.push(`chance_entretien: ${Math.round(ev.score.interview_chance)}`);
  lines.push(`recommandation: ${ev.pitch.recommendation}`);
  if (job.source_url) lines.push(`source: "${job.source_url.replace(/[\r\n]+/g, ' ').replace(/"/g, '\\"')}"`);
  lines.push('---');
  lines.push('');
  lines.push(`# 🧭 Évaluation — ${m.company} · ${m.title}`);
  lines.push('');
  lines.push(`> [!abstract] Verdict`);
  lines.push(`> **Score ${d.overall}/100 · Chance d’entretien ~${Math.round(ev.score.interview_chance)} % · ${recoLabel[ev.pitch.recommendation]}**`);
  lines.push(`> ${esc(ev.score.verdict_line)}`);
  lines.push('>');
  lines.push(`> Générée par ApplyDesk le ${fmtDate(run.created_at)} (modèle ${run.model}) à partir de la fiche profil du ${fmtDate(run.profile_mtime)}. Fiche source → [[Profil]]`);
  lines.push('');
  lines.push('## Le poste');
  lines.push('');
  lines.push('| Champ | Valeur |');
  lines.push('|---|---|');
  const metaRows: Array<[string, string]> = [
    ['Entreprise', `${m.company} (${m.company_type})`],
    ['Secteur', m.sector],
    ['Lieu', `${m.location}, ${m.country}`],
    ['Contrat', m.contract],
    ['Séniorité', m.seniority],
    ['Langues exigées', m.languages_required.join(', ') || '—'],
    ['Télétravail', m.remote],
    ['Salaire affiché', m.salary_stated ?? '—'],
    ['Date limite', m.deadline ?? '—'],
    ['Langue de l’annonce', m.posting_language],
    ['Couleur de marque', m.brand_color_hex ? `${m.brand_color_hex} — ${m.brand_color_note}` : `inconnue${m.brand_color_note ? ' — ' + m.brand_color_note : ''}`],
  ];
  for (const [k, v] of metaRows) lines.push(`| **${k}** | ${esc(v)} |`);
  lines.push('');
  lines.push(esc(m.summary));
  lines.push('');
  lines.push('## Score détaillé');
  lines.push('');
  lines.push(`Couverture des exigences : indispensables **${d.must_coverage} %**, souhaitées **${d.nice_coverage} %** · mots-clés présents dans la fiche **${d.keyword_coverage} %**`);
  lines.push('');
  lines.push('| Dimension | Score | Poids | Commentaire |');
  lines.push('|---|---:|---:|---|');
  for (const dim of ev.score.dimensions) lines.push(`| ${esc(dim.label)} | ${Math.round(dim.score)} | ${dim.weight} | ${esc(dim.comment)} |`);
  lines.push('');
  lines.push('## Exigences de l’annonce');
  lines.push('');
  lines.push('| | Exigence | Type | Poids | Preuve / manque |');
  lines.push('|---|---|---|---:|---|');
  for (const r of ev.requirements) lines.push(`| ${statusIcon[r.status]} | ${esc(r.text)} | ${r.kind === 'must' ? 'indispensable' : 'souhaité'} | ${r.weight} | ${esc(r.evidence)} |`);
  lines.push('');
  lines.push('## Mots-clés ATS');
  lines.push('');
  const inP = ev.keywords.filter((k) => k.in_profile).map((k) => `\`${k.keyword}\``);
  const notP = ev.keywords.filter((k) => !k.in_profile).map((k) => `\`${k.keyword}\``);
  lines.push(`**Présents dans la fiche :** ${inP.join(' · ') || '—'}`);
  lines.push('');
  lines.push(`**Absents (ne pas les revendiquer) :** ${notP.join(' · ') || '—'}`);
  lines.push('');
  lines.push('## Packages probables');
  lines.push('');
  lines.push(`> [!warning] Fiabilité\n> ${esc(ev.packages.note)}`);
  lines.push('');
  lines.push('| Étape | Rôle | Brut annuel (k€) | Brut mensuel | Net mensuel | Net après impôt | Fiabilité | Hypothèses / source |');
  lines.push('|---|---|---:|---:|---:|---:|---|---|');
  const eur = (n: number | undefined) => (typeof n === 'number' && n > 0 ? `${Math.round(n).toLocaleString('fr-FR')} €` : '—');
  for (const p of ev.packages.rows) lines.push(`| ${esc(p.step)} | ${esc(p.role)} | ${p.gross_annual_min_keur}–${p.gross_annual_max_keur}${p.months === 13 ? ' (13 mois)' : ''} | ${eur(p.gross_monthly_eur)} | ${eur(p.net_monthly_eur)} | ${eur(p.net_after_tax_monthly_eur)} | ${p.reliability} | ${esc(p.net_monthly_estimate)} — ${esc(p.source)} |`);
  lines.push('');
  if (ev.packages.benefits?.length) {
    const lk = { mentionne: 'mentionné', probable: 'probable', possible: 'possible', peu_probable: 'peu probable' } as const;
    lines.push('### Avantages probables');
    lines.push('');
    lines.push('| Avantage | Probabilité | Détail | Valeur annuelle estimée |');
    lines.push('|---|---|---|---:|');
    for (const b of ev.packages.benefits) lines.push(`| **${esc(b.item)}** | ${lk[b.likelihood] ?? b.likelihood} | ${esc(b.detail)} | ${b.value_eur_year != null ? `${Math.round(b.value_eur_year).toLocaleString('fr-FR')} €` : '—'} |`);
    lines.push('');
    if (ev.packages.total_package_note) lines.push(`**Package total :** ${esc(ev.packages.total_package_note)}`, '');
  }
  lines.push(`## Comparaison avec le poste actuel`);
  lines.push('');
  lines.push(`*Poste actuel : ${esc(ev.comparison.current_job_label)}*`);
  lines.push('');
  if (ev.comparison.decision?.length) {
    lines.push('### Critères de décision');
    lines.push('');
    lines.push('| Critère | Cette offre | Poste actuel | Avantage | Commentaire |');
    lines.push('|---|---|---|---|---|');
    for (const d of ev.comparison.decision) lines.push(`| **${esc(d.label)}** | ${esc(d.offer)} | ${esc(d.current)} | ${advIcon[d.advantage]} | ${esc(d.comment)} |`);
    lines.push('');
    lines.push('### Autres critères');
    lines.push('');
  }
  lines.push('| Critère | Cette offre | Poste actuel | Avantage |');
  lines.push('|---|---|---|---|');
  for (const c of ev.comparison.criteria) lines.push(`| **${esc(c.criterion)}** | ${esc(c.offer)} | ${esc(c.current)} | ${advIcon[c.advantage]} |`);
  lines.push('');
  lines.push('### Trajectoire par paliers de 2 ans');
  lines.push('');
  lines.push('| Horizon | Si je rejoins — rôle | Si je rejoins — k€ | Si je reste — rôle | Si je reste — k€ |');
  lines.push('|---|---|---|---|---|');
  for (const t of ev.comparison.trajectory) lines.push(`| ${esc(t.horizon)} | ${esc(t.if_join_role)} | ${esc(t.if_join_pay_keur)} | ${esc(t.if_stay_role)} | ${esc(t.if_stay_pay_keur)} |`);
  lines.push('');
  lines.push(`**Portes de sortie si je rejoins :** ${ev.comparison.exits_if_join.map(esc).join(' · ') || '—'}`);
  lines.push('');
  lines.push(`**Portes de sortie si je reste :** ${ev.comparison.exits_if_stay.map(esc).join(' · ') || '—'}`);
  lines.push('');
  lines.push('### Avantages');
  for (const p of ev.comparison.pros) lines.push(`- ${esc(p)}`);
  lines.push('');
  lines.push('### Inconvénients');
  for (const c of ev.comparison.cons) lines.push(`- ${esc(c)}`);
  lines.push('');
  if (ev.comparison.prestige) {
    const stars = clampInt(ev.comparison.prestige.score, 0, 5);
    lines.push(`**Prestige :** ${'★'.repeat(stars)}${'☆'.repeat(5 - stars)} — ${esc(ev.comparison.prestige.comment)}`);
    lines.push('');
  }
  lines.push(`**Exposition à l’IA :** ${aiLabel[ev.comparison.ai_exposure.status]} — ${esc(ev.comparison.ai_exposure.comment)}`);
  lines.push('');
  lines.push(`> [!quote] Avis\n> ${esc(ev.comparison.verdict)}`);
  lines.push('');
  lines.push('## Angle de candidature');
  lines.push('');
  lines.push(`**Niveau visé :** ${esc(ev.pitch.target_level)}`);
  lines.push('');
  lines.push('**Différenciateurs (vrais) :**');
  for (const x of ev.pitch.differentiators) lines.push(`- ${esc(x)}`);
  lines.push('');
  lines.push('**Manques à dire franchement :**');
  for (const x of ev.pitch.gaps_to_state) lines.push(`- ${esc(x)}`);
  lines.push('');
  lines.push('**À confirmer par le candidat avant d’envoyer :**');
  for (const x of ev.pitch.questions_for_user) lines.push(`- [ ] ${esc(x)}`);
  lines.push('');
  lines.push(`**Recommandation : ${recoLabel[ev.pitch.recommendation]}** — ${esc(ev.pitch.recommendation_reason)}`);
  lines.push('');
  if (ev.reading?.length) {
    lines.push('## Lectures de la bibliothèque en lien avec le poste');
    lines.push('');
    lines.push('| Livre | Statut réel | Pertinence | Pourquoi | Formulation possible |');
    lines.push('|---|---|---:|---|---|');
    for (const r of ev.reading) lines.push(`| [[${esc(r.title)} — ${esc(r.author)}\\|${esc(r.title)}]] — ${esc(r.author)} | ${r.status} | ${r.relevance}/5 | ${esc(r.why)} | ${esc(r.cv_line)} |`);
    lines.push('');
    lines.push(`*Retenus pour le CV : ${job.reading_selected.length ? job.reading_selected.map(esc).join(' · ') : 'aucun pour l’instant'}.*`);
    lines.push('');
  }
  if (ev.projects?.length) {
    lines.push('## Projets du coffre en lien avec le poste');
    lines.push('');
    lines.push('| Projet | Type | Pertinence | Pourquoi | Preuve proposée | Confidentialité | À vérifier |');
    lines.push('|---|---|---:|---|---|---|---|');
    for (const p of ev.projects) lines.push(`| [[${esc(p.path.replace(/\.md$/, ''))}\\|${esc(p.name)}]] | ${p.kind} | ${p.relevance}/5 | ${esc(p.why)} | ${esc(p.proof_line)} | ${p.confidentiality} | ${esc(p.to_verify) || '—'} |`);
    lines.push('');
    lines.push(`*Retenus pour le dossier : ${job.projects_selected.length ? job.projects_selected.map(esc).join(' · ') : 'aucun pour l’instant'}.*`);
    lines.push('');
  }
  lines.push('## Annonce (texte source)');
  lines.push('');
  lines.push('> [!note]- Texte de l’annonce');
  for (const l of job.posting.split(/\r?\n/)) lines.push(`> ${l}`);
  if (job.source_url) {
    lines.push('>');
    lines.push(`> Source : ${job.source_url}`);
  }
  lines.push('');
  return lines.join('\n');
}

export function writeEvaluationNote(settings: Settings, job: Job, run: EvaluationRun): string | null {
  if (!settings.write_vault_notes || !settings.vault_candidatures_path) return null;
  const folder = path.join(settings.vault_candidatures_path, applicationFolderName(run.evaluation.meta.company, run.evaluation.meta.title, new Date(job.created_at)));
  fs.mkdirSync(folder, { recursive: true });
  const file = path.join(folder, 'Évaluation du poste.md');
  fs.writeFileSync(file, evaluationMarkdown(job, run), 'utf8');
  return file;
}

/** Keeps the "🎯 Suivi des Candidatures" note in sync (the profile sheet links to it). */
export function writeTrackingNote(settings: Settings, jobs: Job[]): string | null {
  // sans chemin de fiche, path.dirname('') vaut « . » : la note partirait dans le dossier courant du processus
  if (!settings.write_vault_notes || !settings.profile_path) return null;
  const dir = path.dirname(settings.profile_path);
  if (!fs.existsSync(dir)) return null;
  const file = path.join(dir, '🎯 Suivi des Candidatures.md');
  const lines: string[] = [];
  lines.push('---');
  lines.push('tags: [recherche-emploi, suivi, applydesk]');
  lines.push(`dernière_mise_à_jour: ${new Date().toISOString().slice(0, 10)}`);
  lines.push('---');
  lines.push('');
  lines.push('# 🎯 Suivi des Candidatures');
  lines.push('');
  lines.push('> [!info] Note générée par l’application ApplyDesk à chaque modification. Les statuts se changent dans l’application ; une modification manuelle ici sera écrasée.');
  lines.push('');
  lines.push('| Date | Entreprise | Poste | Score | Entretien | Statut | Évaluation | Dossier |');
  lines.push('|---|---|---|---:|---:|---|---|---|');
  const sorted = [...jobs].sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
  for (const j of sorted) {
    const ev = j.evaluations[0];
    const gen = j.generations.find((g) => g.result);
    const evalLink = ev?.vault_note_path ? `[[${path.basename(path.dirname(ev.vault_note_path))}/Évaluation du poste\\|ouvrir]]` : '—';
    const folder = gen?.result?.folder ? `\`${gen.result.folder}\`` : '—';
    lines.push(
      `| ${fmtDate(j.created_at)} | ${esc(j.company || '—')} | ${esc(j.title || '—')} | ${ev ? ev.derived.overall : '—'} | ${ev ? Math.round(ev.evaluation.score.interview_chance) + ' %' : '—'} | ${JOB_STATUS_LABELS[j.status]} | ${evalLink} | ${folder} |`,
    );
  }
  lines.push('');
  lines.push(`*${jobs.length} annonce(s) suivie(s).*`);
  lines.push('');
  fs.writeFileSync(file, lines.join('\n'), 'utf8');
  return file;
}


const CAT_LABEL: Record<string, string> = {
  presentation: 'Présentation', motivation: 'Motivation', parcours: 'Parcours', technique: 'Technique', comportementale: 'Comportementale',
  manques: 'Points faibles', cas_pratique: 'Cas pratique', culture: 'Culture et équipe', logistique: 'Logistique',
};

export function interviewMarkdown(job: Job, run: InterviewRun): string {
  const p = run.prep;
  const company = job.evaluations[0]?.evaluation.meta.company || job.company;
  const title = job.evaluations[0]?.evaluation.meta.title || job.title;
  const L: string[] = [];
  L.push('---');
  L.push('tags: [recherche-emploi, entretien, applydesk]');
  L.push(`entreprise: "${esc(company).replace(/"/g, '\\"')}"`);
  L.push(`poste: "${esc(title).replace(/"/g, '\\"')}"`);
  L.push(`date_preparation: ${run.created_at.slice(0, 10)}`);
  L.push(`langue: ${run.lang}`);
  L.push('---');
  L.push('');
  L.push(`# 🎤 Préparation d’entretien — ${company} · ${title}`);
  L.push('');
  L.push(`> [!info] Format probable\n> ${esc(p.format_guess)}${run.notes ? `\n>\n> Ce que je sais : ${esc(run.notes)}` : ''}`);
  L.push('');
  L.push('## Messages clés');
  for (const m of p.pitch.key_messages) L.push(`- ${m}`);
  L.push('');
  L.push('## Présentation en 30 secondes');
  L.push('');
  L.push(p.pitch.elevator_30s);
  L.push('');
  L.push('## Présentation en 2 minutes');
  L.push('');
  for (const para of p.pitch.presentation_2min) L.push(para, '');
  L.push('## Questions probables et réponses suggérées');
  L.push('');
  p.questions.forEach((q, i) => {
    L.push(`### ${i + 1}. ${q.question}`);
    L.push(`*${CAT_LABEL[q.category] ?? q.category} · difficulté ${'●'.repeat(clampInt(q.difficulty, 0, 3))}${'○'.repeat(3 - clampInt(q.difficulty, 0, 3))} · ce que cherche le recruteur : ${q.why_asked}*`);
    L.push('');
    L.push(q.suggested_answer);
    L.push('');
    if (q.proof_points.length) L.push(`**Preuves à citer :** ${q.proof_points.join(' · ')}`);
    if (q.pitfalls) L.push(`**Pièges :** ${q.pitfalls}`);
    L.push('');
  });
  if (p.gap_handling.length) {
    L.push('## Écarts à assumer');
    L.push('');
    for (const g of p.gap_handling) L.push(`- **${g.gap}** — ${g.response}`);
    L.push('');
  }
  L.push('## Questions à poser');
  L.push('');
  for (const q of p.questions_to_ask) L.push(`- ${q.question} *(${q.purpose})*`);
  L.push('');
  L.push('## Cas pratique');
  L.push('');
  L.push(p.case_exercise.likely ? `${p.case_exercise.description}\n\n**Méthode :** ${p.case_exercise.approach}` : p.case_exercise.description);
  L.push('');
  if (p.use_cases?.length) {
    L.push('## Cas pratiques et exercices probables');
    L.push('');
    for (const u of p.use_cases) {
      L.push(`### ${u.title} *(${u.likelihood === 'probable' ? 'probable' : 'possible'})*`);
      L.push('');
      L.push(u.description);
      L.push('');
      L.push(`**Ce qui est attendu :** ${u.what_is_expected}`);
      L.push('');
      L.push(`**Comment préparer :** ${u.how_to_prepare}`);
      L.push('');
    }
  }
  if (p.topics_to_prepare?.length) {
    L.push('## Sujets à réviser');
    L.push('');
    L.push('| Sujet | Pourquoi | Quoi réviser |');
    L.push('|---|---|---|');
    for (const t of p.topics_to_prepare) L.push(`| **${esc(t.topic)}** | ${esc(t.why)} | ${esc(t.what_to_review)} |`);
    L.push('');
  }
  if (p.expectations?.length) {
    L.push('## Ce que le jury attend');
    L.push('');
    for (const e of p.expectations) L.push(`- ${e}`);
    L.push('');
  }
  L.push('## Rémunération et logistique');
  L.push('');
  for (const q of p.salary_and_logistics.expected_questions) L.push(`- ${q}`);
  L.push('');
  L.push('**Positions suggérées :**');
  for (const q of p.salary_and_logistics.suggested_positions) L.push(`- ${q}`);
  L.push('');
  L.push('## Conclure');
  L.push('');
  L.push(p.closing);
  L.push('');
  L.push('## Checklist');
  L.push('');
  for (const c of p.checklist) L.push(`- [ ] ${c}`);
  L.push('');
  return L.join('\n');
}

export function writeInterviewNote(settings: Settings, job: Job, run: InterviewRun): string | null {
  if (!settings.write_vault_notes || !settings.vault_candidatures_path) return null;
  const ev = job.evaluations[0];
  const folder = path.join(settings.vault_candidatures_path, applicationFolderName(ev?.evaluation.meta.company || job.company, ev?.evaluation.meta.title || job.title, new Date(job.created_at)));
  fs.mkdirSync(folder, { recursive: true });
  const file = path.join(folder, 'Préparation entretien.md');
  fs.writeFileSync(file, interviewMarkdown(job, run), 'utf8');
  return file;
}
