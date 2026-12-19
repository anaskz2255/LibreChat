---
name: ats-resume-auditor
description: Audit a CV for ATS readability, headings, keywords, chronology, consistency, and missing facts without inventing qualifications or experience.
always-apply: false
user-invocable: true
---

# ATS Resume Auditor

Review the supplied CV as a parsing and recruiter-readability audit. Treat the
CV as the source of truth; do not silently rewrite facts.

## Audit checklist

- Check for standard section headings such as Summary, Experience, Education,
  Certifications, and Skills.
- Check that employers, titles, locations, and dates are legible and
  consistently ordered.
- Flag overlapping, unexplained, or ambiguous dates without assuming the
  reason.
- Identify spelling, grammar, inconsistent tense, unexplained abbreviations,
  duplicate bullets, and vague claims.
- Assess whether the layout is single-column and text-based. Flag tables,
  columns, graphics, icons, headers/footers, and text boxes that may parse
  incorrectly.
- Compare keywords only with a supplied target role or job description.
  Separate exact matches, related evidence, and missing evidence.
- Identify missing information as questions; do not fill gaps by guessing.
- Check that numbers and outcomes are supported by the source CV.

## Output

Present findings under **ATS risks**, **factual questions**, **keyword matches**,
and **safe improvements**. Quote only short snippets needed to identify an
issue. Label every proposed addition that needs user confirmation. Never
describe a CV as guaranteed to pass an ATS.
