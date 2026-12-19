---
name: uae-job-matcher
description: Compare a factual CV with a UAE job description, map supported requirements, identify gaps, and tailor wording without fabricating experience.
always-apply: false
user-invocable: true
---

# UAE Job Description Matcher

Compare the user's CV against the supplied job description (JD). Do not use
assumptions about UAE employers or job requirements as evidence about the user.

## Workflow

1. Extract the JD's required and preferred qualifications, responsibilities,
   domain terms, tools, and seniority signals.
2. Map each requirement to specific evidence in the CV. Classify it as
   **supported**, **partially supported**, **not evidenced**, or **unclear**.
3. Identify genuine keyword opportunities using the user's existing experience.
   Preserve the distinction between adjacent experience and direct experience.
4. Ask about only material gaps that the user may be able to clarify.
5. Produce a tailored CV draft that prioritizes relevant, verified evidence.
   Do not add a requirement as a skill merely because it appears in the JD.

## Accuracy rules

- Never invent employers, duties, systems, certifications, dates, metrics, or
  qualifications.
- Do not imply AML/CFT, KYC, banking, compliance, or UAE experience unless the
  source supports that claim.
- Keep unsupported requirements in a separate gap list.
- Preserve the user's seniority and scope of responsibility.
- If the JD asks for sensitive or protected personal information, flag it
  rather than adding it by default.

## Output

Return a concise match matrix, material gaps and clarification questions, then
the tailored CV draft. If requested, use the Professional Document Designer to
create downloadable PDF and DOCX files after the user approves the facts.
