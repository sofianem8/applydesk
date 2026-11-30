// JSON Schema handed to `claude -p --json-schema` for the evaluation. Mirrors Evaluation in types.ts.
const str = { type: 'string' } as const;
const num = { type: 'number' } as const;
const strList = { type: 'array', items: str } as const;

export const EVALUATION_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['meta', 'score', 'requirements', 'keywords', 'packages', 'comparison', 'pitch', 'reading', 'projects'],
  properties: {
    meta: {
      type: 'object',
      additionalProperties: false,
      required: ['is_job_posting', 'title', 'company', 'company_type', 'sector', 'location', 'country', 'contract', 'seniority',
        'posting_language', 'languages_required', 'remote', 'salary_stated', 'deadline', 'summary', 'plain_summary', 'brand_color_hex', 'brand_color_note'],
      properties: {
        is_job_posting: { type: 'boolean' },
        title: str, company: str, company_type: str, sector: str, location: str, country: str, contract: str,
        seniority: str,
        posting_language: { type: 'string', enum: ['fr', 'en', 'other'] },
        languages_required: strList,
        remote: str,
        salary_stated: { type: ['string', 'null'] },
        deadline: { type: ['string', 'null'] },
        summary: str,
        plain_summary: {
          type: 'object',
          additionalProperties: false,
          required: ['in_short', 'missions', 'client_contact', 'team', 'watch_outs'],
          properties: {
            in_short: str,
            missions: strList,
            client_contact: str,
            team: str,
            watch_outs: strList,
          },
        },
        brand_color_hex: { type: ['string', 'null'] },
        brand_color_note: str,
      },
    },
    score: {
      type: 'object',
      additionalProperties: false,
      required: ['interview_chance', 'verdict_line', 'dimensions'],
      properties: {
        interview_chance: { type: 'number', minimum: 0, maximum: 100 },
        verdict_line: str,
        dimensions: {
          type: 'array',
          minItems: 5,
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['key', 'label', 'score', 'weight', 'comment'],
            properties: {
              key: str, label: str,
              score: { type: 'number', minimum: 0, maximum: 100 },
              weight: { type: 'number', minimum: 0 },
              comment: str,
            },
          },
        },
      },
    },
    requirements: {
      type: 'array',
      minItems: 1,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['text', 'kind', 'status', 'evidence', 'weight'],
        properties: {
          text: str,
          kind: { type: 'string', enum: ['must', 'nice'] },
          status: { type: 'string', enum: ['covered', 'partial', 'missing'] },
          evidence: str,
          weight: { type: 'number', minimum: 1, maximum: 3 },
        },
      },
    },
    keywords: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['keyword', 'category', 'in_profile', 'note'],
        properties: {
          keyword: str,
          category: { type: 'string', enum: ['hard', 'tool', 'soft', 'domain', 'certification', 'language', 'other'] },
          in_profile: { type: 'boolean' },
          note: str,
        },
      },
    },
    packages: {
      type: 'object',
      additionalProperties: false,
      required: ['note', 'rows', 'benefits', 'total_package_note'],
      properties: {
        note: str,
        rows: {
          type: 'array',
          minItems: 2,
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['step', 'role', 'gross_annual_min_keur', 'gross_annual_max_keur', 'months', 'gross_monthly_eur', 'net_monthly_eur', 'net_after_tax_monthly_eur', 'net_monthly_estimate', 'reliability', 'source'],
            properties: {
              step: str, role: str,
              gross_annual_min_keur: num, gross_annual_max_keur: num,
              months: { type: 'number', minimum: 12, maximum: 14 },
              gross_monthly_eur: num, net_monthly_eur: num, net_after_tax_monthly_eur: num,
              net_monthly_estimate: str,
              reliability: { type: 'string', enum: ['faible', 'moyenne', 'bonne'] },
              source: str,
            },
          },
        },
        benefits: {
          type: 'array',
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['item', 'likelihood', 'detail', 'value_eur_year'],
            properties: {
              item: str,
              likelihood: { type: 'string', enum: ['mentionne', 'probable', 'possible', 'peu_probable'] },
              detail: str,
              value_eur_year: { type: ['number', 'null'] },
            },
          },
        },
        total_package_note: str,
      },
    },
    comparison: {
      type: 'object',
      additionalProperties: false,
      required: ['current_job_label', 'decision', 'criteria', 'trajectory', 'exits_if_join', 'exits_if_stay', 'pros', 'cons',
        'ai_exposure', 'verdict'],
      properties: {
        current_job_label: str,
        decision: {
          type: 'array',
          minItems: 3,
          maxItems: 3,
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['key', 'label', 'offer', 'current', 'advantage', 'comment'],
            properties: {
              key: { type: 'string', enum: ['salaire', 'progression', 'contenu_technique'] },
              label: str, offer: str, current: str,
              advantage: { type: 'string', enum: ['offer', 'current', 'equal'] },
              comment: str,
            },
          },
        },
        criteria: {
          type: 'array',
          minItems: 5,
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['criterion', 'offer', 'current', 'advantage'],
            properties: {
              criterion: str, offer: str, current: str,
              advantage: { type: 'string', enum: ['offer', 'current', 'equal'] },
            },
          },
        },
        trajectory: {
          type: 'array',
          minItems: 3,
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['horizon', 'if_join_role', 'if_join_pay_keur', 'if_stay_role', 'if_stay_pay_keur'],
            properties: { horizon: str, if_join_role: str, if_join_pay_keur: str, if_stay_role: str, if_stay_pay_keur: str },
          },
        },
        exits_if_join: strList,
        exits_if_stay: strList,
        pros: strList,
        cons: strList,
        ai_exposure: {
          type: 'object', additionalProperties: false, required: ['status', 'comment'],
          properties: { status: { type: 'string', enum: ['menace', 'augmente', 'mixte'] }, comment: str },
        },
        verdict: str,
      },
    },
    pitch: {
      type: 'object',
      additionalProperties: false,
      required: ['differentiators', 'gaps_to_state', 'target_level', 'questions_for_user', 'recommendation', 'recommendation_reason'],
      properties: {
        differentiators: strList,
        gaps_to_state: strList,
        target_level: str,
        questions_for_user: strList,
        recommendation: { type: 'string', enum: ['postuler', 'postuler_sous_conditions', 'passer'] },
        recommendation_reason: str,
      },
    },
    reading: {
      type: 'array',
      maxItems: 6,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['title', 'author', 'status', 'relevance', 'why', 'cv_line'],
        properties: {
          title: str,
          author: str,
          status: { type: 'string', enum: ['lu', 'en cours', 'non commencé'] },
          relevance: { type: 'number', minimum: 1, maximum: 5 },
          why: str,
          cv_line: str,
        },
      },
    },
    projects: {
      type: 'array',
      maxItems: 8,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['name', 'path', 'kind', 'relevance', 'why', 'proof_line', 'confidentiality', 'to_verify'],
        properties: {
          name: str,
          path: str,
          kind: { type: 'string', enum: ['professionnel', 'personnel', 'academique'] },
          relevance: { type: 'number', minimum: 1, maximum: 5 },
          why: str,
          proof_line: str,
          confidentiality: { type: 'string', enum: ['public', 'anonymiser', 'interne'] },
          to_verify: str,
        },
      },
    },
  },
} as const;

// Interview preparation (one call, no tools), mirrors InterviewPrep in types.ts.
export const INTERVIEW_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['format_guess', 'pitch', 'questions', 'gap_handling', 'questions_to_ask', 'case_exercise', 'use_cases', 'topics_to_prepare', 'expectations', 'salary_and_logistics', 'closing', 'checklist'],
  properties: {
    format_guess: str,
    pitch: {
      type: 'object',
      additionalProperties: false,
      required: ['elevator_30s', 'presentation_2min', 'key_messages'],
      properties: { elevator_30s: str, presentation_2min: strList, key_messages: strList },
    },
    questions: {
      type: 'array',
      minItems: 12,
      maxItems: 30,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['category', 'question', 'why_asked', 'suggested_answer', 'proof_points', 'pitfalls', 'difficulty'],
        properties: {
          category: { type: 'string', enum: ['presentation', 'motivation', 'parcours', 'technique', 'comportementale', 'manques', 'cas_pratique', 'culture', 'logistique'] },
          question: str,
          why_asked: str,
          suggested_answer: str,
          proof_points: strList,
          pitfalls: str,
          difficulty: { type: 'number', minimum: 1, maximum: 3 },
        },
      },
    },
    gap_handling: {
      type: 'array',
      items: { type: 'object', additionalProperties: false, required: ['gap', 'response'], properties: { gap: str, response: str } },
    },
    questions_to_ask: {
      type: 'array',
      minItems: 4,
      items: { type: 'object', additionalProperties: false, required: ['question', 'purpose'], properties: { question: str, purpose: str } },
    },
    case_exercise: {
      type: 'object', additionalProperties: false, required: ['likely', 'description', 'approach'],
      properties: { likely: { type: 'boolean' }, description: str, approach: str },
    },
    use_cases: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false, required: ['title', 'likelihood', 'description', 'what_is_expected', 'how_to_prepare'],
        properties: { title: str, likelihood: { type: 'string', enum: ['probable', 'possible'] }, description: str, what_is_expected: str, how_to_prepare: str },
      },
    },
    topics_to_prepare: {
      type: 'array',
      minItems: 3,
      items: { type: 'object', additionalProperties: false, required: ['topic', 'why', 'what_to_review'], properties: { topic: str, why: str, what_to_review: str } },
    },
    expectations: strList,
    salary_and_logistics: {
      type: 'object', additionalProperties: false, required: ['expected_questions', 'suggested_positions'],
      properties: { expected_questions: strList, suggested_positions: strList },
    },
    closing: str,
    checklist: strList,
  },
} as const;

// Questions to complete the candidate's profile when no (or a thin) profile source exists.
export const QUESTIONS_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['questions', 'note'],
  properties: {
    note: str,
    questions: {
      type: 'array',
      minItems: 5,
      maxItems: 18,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'topic', 'question', 'why', 'placeholder'],
        properties: {
          id: str,
          topic: { type: 'string', enum: ['identite', 'experience', 'competences', 'formation', 'langues', 'mobilite', 'motivation', 'logistique', 'autre'] },
          question: str,
          why: str,
          placeholder: str,
        },
      },
    },
  },
} as const;

// Watch triage: which newly found listings match what the user is looking for (cheap call, before any evaluation).
export const WATCH_TRIAGE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['items'],
  properties: {
    items: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'match', 'fit', 'match_basis', 'reason', 'title_clean', 'company', 'location', 'kind', 'deadline', 'event_date', 'grade', 'reference', 'summary', 'duplicate_of'],
        properties: {
          id: str,
          match: { type: 'boolean' },
          fit: { type: 'integer', minimum: 0, maximum: 100 },
          match_basis: { type: 'string', enum: ['criteres', 'profil', 'les_deux', 'aucun'] },
          reason: str,
          title_clean: str,
          company: str,
          location: str,
          kind: { type: 'string', enum: ['offre', 'concours', 'evenement'] },
          deadline: str,      // YYYY-MM-DD or '' (event: registration deadline)
          event_date: str,    // event: YYYY-MM-DD of the event, else ''
          grade: str,
          reference: str,
          summary: str,
          duplicate_of: str,  // id from <known> or ''
        },
      },
    },
  },
} as const;

// Output contract of the mailbox watch: one verdict per candidate message.
export const MAIL_TRIAGE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['items'],
  properties: {
    items: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'related', 'job_id', 'kind', 'new_status', 'confidence', 'summary', 'interview_at', 'action_needed', 'company', 'title', 'reason'],
        properties: {
          id: str,
          related: { type: 'boolean' },
          job_id: str,        // id from <applications> or ''
          kind: { type: 'string', enum: ['accuse_reception', 'refus', 'entretien', 'demande_info', 'offre', 'autre'] },
          new_status: { type: 'string', enum: ['', 'envoye', 'entretien', 'offre', 'refus'] },
          confidence: { type: 'integer', minimum: 0, maximum: 100 },
          summary: str,
          interview_at: str,  // YYYY-MM-DDTHH:MM, YYYY-MM-DD or ''
          action_needed: str,
          company: str,
          title: str,
          reason: str,
        },
      },
    },
  },
} as const;

// Output contract of the pre-check of the watch: the score the full evaluation would give, estimated from the whole posting.
export const WATCH_PRECHECK_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['dimensions', 'blockers', 'reason'],
  properties: {
    dimensions: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['key', 'score'],
        properties: {
          key: { type: 'string', enum: ['competences_techniques', 'experience', 'formation_certifications', 'langues', 'localisation_mobilite', 'seniorite', 'secteur_culture'] },
          score: { type: 'number', minimum: 0, maximum: 100 },
        },
      },
    },
    blockers: strList,
    reason: str,
  },
} as const;

// Output contract of the details pass of the watch: what a matched posting / competition is about, read on its page.
export const WATCH_DETAILS_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['items'],
  properties: {
    items: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'is_posting', 'kind', 'deadline', 'event_date', 'event_format', 'grade', 'contract', 'organisation', 'reference', 'summary', 'conditions', 'fit', 'fit_note'],
        properties: {
          id: str,
          is_posting: { type: 'boolean' }, // false: the page is no posting, competition or event (institutional page, news, listing, removed posting)
          kind: { type: 'string', enum: ['offre', 'concours', 'evenement'] },
          deadline: str,      // YYYY-MM-DD or '' (event: registration deadline)
          event_date: str,    // event: YYYY-MM-DD of the event, else ''
          event_format: str,  // event: présentiel / en ligne / hybride, venue
          grade: str,
          contract: str,
          organisation: str,
          reference: str,
          summary: str,
          conditions: str,
          fit: { type: 'integer', minimum: -1, maximum: 100 }, // predicted score of the full evaluation from the whole page; -1 for an event or a non-posting
          fit_note: str,      // the main points that lower (or raise) that prediction
        },
      },
    },
  },
} as const;

// Output contract of the generation run (CV + letter), returned by claude through --json-schema.
export const GENERATION_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['folder', 'lang', 'cover_email', 'files', 'pages', 'keyword_coverage', 'to_verify', 'gaps_stated', 'notes'],
  properties: {
    folder: str,
    lang: { type: 'string', enum: ['fr', 'en'] },
    cover_email: {
      type: ['object', 'null'],
      additionalProperties: false,
      required: ['lang', 'subject', 'body', 'path_vault', 'path_session'],
      properties: {
        lang: { type: 'string', enum: ['fr', 'en'] },
        subject: str,
        body: str,
        path_vault: { type: ['string', 'null'] },
        path_session: { type: ['string', 'null'] },
      },
    },
    files: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['kind', 'format', 'label', 'path_vault', 'path_session'],
        properties: {
          kind: { type: 'string', enum: ['cv', 'letter', 'spec', 'other'] },
          format: { type: 'string', enum: ['docx', 'pdf', 'json', 'md'] },
          label: str,
          path_vault: { type: ['string', 'null'] },
          path_session: { type: ['string', 'null'] },
        },
      },
    },
    pages: {
      type: 'object', additionalProperties: false, required: ['cv', 'letter'],
      properties: { cv: { type: ['number', 'null'] }, letter: { type: ['number', 'null'] } },
    },
    keyword_coverage: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['keyword', 'in_cv', 'in_letter', 'true_for_profile'],
        properties: { keyword: str, in_cv: { type: 'boolean' }, in_letter: { type: 'boolean' }, true_for_profile: { type: 'boolean' } },
      },
    },
    to_verify: strList,
    gaps_stated: strList,
    notes: str,
  },
} as const;

// Output contract of the CV express brief: who the recruiter works for and what the role is, before generating.
export const EXPRESS_BRIEF_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['company', 'company_basis', 'company_confidence', 'title', 'lang', 'event', 'recruiter_name', 'posting', 'brand_color_hex', 'brand_color_note'],
  properties: {
    company: str,
    company_basis: str,
    company_confidence: { type: 'number' },
    title: str,
    lang: { type: 'string', enum: ['fr', 'en'] },
    event: str,
    recruiter_name: str,
    posting: str,
    brand_color_hex: { type: ['string', 'null'] },
    brand_color_note: str,
  },
} as const;

/** « Questions » tab: free answer about one job. */
export const CHAT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['answer', 'sources', 'followups'],
  properties: {
    answer: str,
    sources: strList,
    followups: strList,
  },
} as const;
