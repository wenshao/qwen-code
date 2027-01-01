import { describe, expect, it } from 'vitest';
import type { DaemonWorkspaceSkillStatus } from '@qwen-code/web-shell/daemon-react-sdk';
import {
  filterSkills,
  retainSkillSelection,
  skillExtensionLabel,
  skillKeyOf,
} from './skills-manager-logic';

const skills: DaemonWorkspaceSkillStatus[] = [
  {
    kind: 'skill',
    status: 'ok',
    name: 'frontend-design',
    description: 'Design interfaces',
    level: 'extension',
    modelInvocable: true,
    extensionName: 'design-pack',
    extensionDisplayName: 'Design Pack',
  },
  {
    kind: 'skill',
    status: 'ok',
    name: 'review',
    description: 'Review code',
    level: 'user',
    modelInvocable: false,
    argumentHint: '<path>',
  },
];

describe('skills manager logic', () => {
  it('filters skills by title and scope', () => {
    expect(filterSkills(skills, 'FRONTEND')).toEqual([skills[0]]);
    expect(filterSkills(skills, 'design-pack')).toEqual([]);
    expect(filterSkills(skills, '<path>')).toEqual([]);
    expect(filterSkills(skills, '', 'extension')).toEqual([skills[0]]);
    expect(filterSkills(skills, 'design', 'user')).toEqual([]);
  });

  it('filters skills by enabled status', () => {
    const disabledSkills = [
      skills[0],
      { ...skills[1], status: 'disabled' as const },
    ];
    expect(filterSkills(disabledSkills, '', 'all', 'enabled')).toEqual([
      disabledSkills[0],
    ]);
    expect(filterSkills(disabledSkills, '', 'all', 'disabled')).toEqual([
      disabledSkills[1],
    ]);
    expect(filterSkills(disabledSkills, '', 'user', 'disabled')).toEqual([
      disabledSkills[1],
    ]);
    expect(filterSkills(disabledSkills, '', 'extension', 'disabled')).toEqual(
      [],
    );
  });

  it('keys selections by level and preserves only existing ones', () => {
    const keyed = [...skills, { ...skills[1], level: 'project' as const }];
    expect(skillKeyOf(skills[1])).toBe('user:review');
    expect(retainSkillSelection('project:review', keyed)).toBe(
      'project:review',
    );
    expect(retainSkillSelection('user:review', keyed)).toBe('user:review');
    expect(retainSkillSelection('removed', keyed)).toBeNull();
  });

  it('uses the extension display name only for presentation', () => {
    expect(skillExtensionLabel(skills[0])).toBe('Design Pack');
    expect(
      skillExtensionLabel({
        ...skills[0],
        extensionDisplayName: undefined,
      }),
    ).toBe('design-pack');
    expect(skillExtensionLabel(skills[1])).toBe('-');
  });
});
