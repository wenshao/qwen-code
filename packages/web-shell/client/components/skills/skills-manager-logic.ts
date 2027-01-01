import type { DaemonWorkspaceSkillStatus } from '@qwen-code/web-shell/daemon-react-sdk';

export type SkillLevelFilter = 'all' | DaemonWorkspaceSkillStatus['level'];
export type SkillStatusFilter = 'all' | 'enabled' | 'disabled';

export function skillExtensionLabel(skill: DaemonWorkspaceSkillStatus): string {
  return skill.extensionDisplayName ?? skill.extensionName ?? '-';
}

export function filterSkills(
  skills: readonly DaemonWorkspaceSkillStatus[],
  query: string,
  level: SkillLevelFilter = 'all',
  status: SkillStatusFilter = 'all',
): DaemonWorkspaceSkillStatus[] {
  const normalized = query.trim().toLowerCase();
  return skills.filter((skill) => {
    if (level !== 'all' && skill.level !== level) return false;
    if (status === 'disabled' && skill.status !== 'disabled') return false;
    if (status === 'enabled' && skill.status === 'disabled') return false;
    if (!normalized) return true;
    return skill.name.toLowerCase().includes(normalized);
  });
}

export function skillKeyOf(
  skill: Pick<DaemonWorkspaceSkillStatus, 'level' | 'name'>,
): string {
  return `${skill.level}:${skill.name}`;
}

export function retainSkillSelection(
  key: string | null,
  skills: readonly DaemonWorkspaceSkillStatus[],
): string | null {
  return key && skills.some((skill) => skillKeyOf(skill) === key) ? key : null;
}
