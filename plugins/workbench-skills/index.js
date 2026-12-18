// Host entry of @dsh-local/workbench-skills: registers a skill provider on ctx.skills that serves the skill packages
// under ./skills/<name>/ (SKILL.md plus references/, assets/, scripts/). The skill tool receives each skill's
// directory as its resource base, so relative paths inside a skill resolve against the plugin's copy.
import { fileURLToPath } from 'node:url';
import { createSkillProvider, PROVIDER_NAME } from './lib/provider.js';

export const name = 'workbench-skills';
export const inject = ['skills'];

export const SKILLS_ROOT = fileURLToPath(new URL('./skills/', import.meta.url));

export function apply(ctx) {
  ctx.skills.registerProvider(() => createSkillProvider({ root: SKILLS_ROOT, name: PROVIDER_NAME, logger: ctx.logger }));
}
