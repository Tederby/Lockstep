import { describe, expect, it } from 'vitest';
import { PermissionFlagsBits } from 'discord.js';
import {
  buildCategoryOverwrites,
  buildDashboardTextOverwrites,
  buildVoiceOverwrites
} from '../../src/discord/permissions.js';

describe('Dynamic Discord Permission Resolver', () => {
  const everyoneRoleId = 'everyone_role';
  const botUserId = 'bot_user';
  const memberRoleId = 'member_role';

  it('hides category, voice, and dashboard from @everyone when memberRoleId is set', () => {
    const cat = buildCategoryOverwrites({ everyoneRoleId, botUserId, memberRoleId });
    const vc = buildVoiceOverwrites({ everyoneRoleId, botUserId, memberRoleId });
    const dash = buildDashboardTextOverwrites({ everyoneRoleId, botUserId, memberRoleId });

    for (const list of [cat, vc, dash]) {
      const ev = list.find((o) => o.id === everyoneRoleId);
      const mem = list.find((o) => o.id === memberRoleId);
      expect(ev).toBeDefined();
      expect(mem).toBeDefined();
      expect(ev?.deny).toContain(PermissionFlagsBits.ViewChannel);
      expect(mem?.allow).toContain(PermissionFlagsBits.ViewChannel);
    }

    // Dashboard blocks direct SendMessages for memberRole while allowing SendMessagesInThreads
    const dashMember = dash.find((o) => o.id === memberRoleId);
    expect(dashMember?.deny).toContain(PermissionFlagsBits.SendMessages);
    expect(dashMember?.allow).toContain(PermissionFlagsBits.SendMessagesInThreads);
  });

  it('grants access cleanly to @everyone when memberRoleId is omitted', () => {
    const cat = buildCategoryOverwrites({ everyoneRoleId, botUserId });
    const dash = buildDashboardTextOverwrites({ everyoneRoleId, botUserId });

    expect(cat).toHaveLength(2);
    const evCat = cat.find((o) => o.id === everyoneRoleId);
    expect(evCat?.allow).toContain(PermissionFlagsBits.ViewChannel);

    const evDash = dash.find((o) => o.id === everyoneRoleId);
    expect(evDash?.allow).toContain(PermissionFlagsBits.ViewChannel);
    expect(evDash?.allow).toContain(PermissionFlagsBits.SendMessagesInThreads);
    expect(evDash?.deny).toContain(PermissionFlagsBits.SendMessages);
  });
});
