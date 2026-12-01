/** Career profile shapes, kept compatible with web3-career-hub's localStorage data so an export from there imports as-is. */
export type Profile = {
  full_name: string; professional_title: string; email: string; phone: string; country: string; city: string;
  linkedin_url: string; portfolio_url: string; github_url: string; twitter_url: string; telegram_url: string;
  professional_summary: string; target_role: string; years_experience: number; work_type: string;
};
export type Experience = { id: string; company_name: string; role_title: string; location: string; start_date: string; end_date: string; is_current: boolean; responsibilities: string; achievements: string; tools_used: string };
export type Education = { id: string; degree: string; institution: string; start_date: string; end_date: string; grade: string };
export type Skill = { id: string; name: string; category: string; level: string };
export type Certification = { id: string; name: string; issuer: string; issue_date: string; credential_url: string };
export type Project = { id: string; name: string; role: string; description: string; technologies: string; impact: string; project_url: string };

export type CareerData = {
  profile: Profile; experiences: Experience[]; education: Education[]; skills: Skill[]; certifications: Certification[]; projects: Project[];
};

export const EMPTY_PROFILE: Profile = {
  full_name: "", professional_title: "", email: "", phone: "", country: "", city: "", linkedin_url: "", portfolio_url: "", github_url: "",
  twitter_url: "", telegram_url: "", professional_summary: "", target_role: "", years_experience: 0, work_type: "remote",
};

const str = (v: unknown, max = 4000) => (typeof v === "string" ? v.slice(0, max) : "");
const arr = (v: unknown) => (Array.isArray(v) ? v.slice(0, 50) : []);
const rid = () => Math.random().toString(36).slice(2, 10);

/** Accepts anything (stored JSON, an uploaded export) and returns a well-formed CareerData with string fields capped. */
export function normalizeCareer(input: unknown): CareerData {
  const o = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const p = (o.profile && typeof o.profile === "object" ? o.profile : {}) as Record<string, unknown>;
  const profile = Object.fromEntries(Object.entries(EMPTY_PROFILE).map(([k, d]) => [k, typeof d === "number" ? Math.max(0, Math.min(60, Number(p[k]) || 0)) : str(p[k], k === "professional_summary" ? 3000 : 300)])) as Profile;
  return {
    profile,
    experiences: arr(o.experiences).map((e: Record<string, unknown>) => ({
      id: str(e.id, 40) || rid(), company_name: str(e.company_name, 200), role_title: str(e.role_title, 200), location: str(e.location, 200),
      start_date: str(e.start_date, 40), end_date: str(e.end_date, 40), is_current: Boolean(e.is_current),
      responsibilities: str(e.responsibilities), achievements: str(e.achievements), tools_used: str(e.tools_used, 500),
    })),
    education: arr(o.education).map((e: Record<string, unknown>) => ({ id: str(e.id, 40) || rid(), degree: str(e.degree, 200), institution: str(e.institution, 200), start_date: str(e.start_date, 40), end_date: str(e.end_date, 40), grade: str(e.grade, 60) })),
    skills: arr(o.skills).map((s: Record<string, unknown>) => ({ id: str(s.id, 40) || rid(), name: str(s.name, 80), category: str(s.category, 80), level: str(s.level, 40) })).filter((s) => s.name),
    certifications: arr(o.certifications).map((c: Record<string, unknown>) => ({ id: str(c.id, 40) || rid(), name: str(c.name, 200), issuer: str(c.issuer, 200), issue_date: str(c.issue_date, 40), credential_url: str(c.credential_url, 300) })),
    projects: arr(o.projects).map((x: Record<string, unknown>) => ({ id: str(x.id, 40) || rid(), name: str(x.name, 200), role: str(x.role, 200), description: str(x.description, 2000), technologies: str(x.technologies, 500), impact: str(x.impact, 1000), project_url: str(x.project_url, 300) })),
  };
}

/** Plain-text rendering of the profile for prompts. Only real fields; empty ones are left out so the model has nothing to pad. */
export function profileContext(d: CareerData): string {
  const p = d.profile;
  const line = (k: string, v: string | number) => (v ? `${k}: ${v}\n` : "");
  let s = "CANDIDATE PROFILE\n" + line("Name", p.full_name) + line("Title", p.professional_title) + line("Email", p.email) + line("Phone", p.phone)
    + line("Location", [p.city, p.country].filter(Boolean).join(", ")) + line("LinkedIn", p.linkedin_url) + line("Portfolio", p.portfolio_url)
    + line("GitHub", p.github_url) + line("Summary", p.professional_summary) + line("Target role", p.target_role)
    + line("Years of experience", p.years_experience) + line("Preferred work type", p.work_type);
  if (d.experiences.length) s += "\nEXPERIENCE\n" + d.experiences.map((e) => `- ${e.role_title} at ${e.company_name} (${e.start_date} to ${e.is_current ? "present" : e.end_date})${e.location ? `, ${e.location}` : ""}\n  Responsibilities: ${e.responsibilities}\n  Achievements: ${e.achievements}\n  Tools: ${e.tools_used}`).join("\n") + "\n";
  if (d.education.length) s += "\nEDUCATION\n" + d.education.map((e) => `- ${e.degree}, ${e.institution} (${e.start_date} to ${e.end_date})${e.grade ? `, ${e.grade}` : ""}`).join("\n") + "\n";
  if (d.skills.length) s += "\nSKILLS\n" + d.skills.map((x) => `${x.name}${x.level ? ` (${x.level})` : ""}`).join(", ") + "\n";
  if (d.certifications.length) s += "\nCERTIFICATIONS\n" + d.certifications.map((c) => `- ${c.name}, ${c.issuer} (${c.issue_date})`).join("\n") + "\n";
  if (d.projects.length) s += "\nPROJECTS\n" + d.projects.map((x) => `- ${x.name} (${x.role}): ${x.description} Impact: ${x.impact}`).join("\n") + "\n";
  return s;
}
