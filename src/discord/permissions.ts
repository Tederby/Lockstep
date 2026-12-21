import { PermissionFlagsBits, type OverwriteResolvable } from 'discord.js';

export interface PermissionContext {
  everyoneRoleId: string;
  botUserId: string;
  memberRoleId?: string;
}

const BOT_ALLOW_PERMS = [
  PermissionFlagsBits.ViewChannel,
  PermissionFlagsBits.SendMessages,
  PermissionFlagsBits.SendMessagesInThreads,
  PermissionFlagsBits.CreatePrivateThreads,
  PermissionFlagsBits.ManageThreads,
  PermissionFlagsBits.ManageChannels,
  PermissionFlagsBits.ManageMessages,
  PermissionFlagsBits.AttachFiles,
  PermissionFlagsBits.EmbedLinks,
  PermissionFlagsBits.Connect,
  PermissionFlagsBits.Speak,
  PermissionFlagsBits.MuteMembers,
  PermissionFlagsBits.MoveMembers
];

/**
 * Dynamic permission resolver for Category, Voice Channel, and Main Dashboard Channel.
 * If `memberRoleId` is configured, hides channels from `@everyone` and grants access to `memberRoleId`.
 * If `memberRoleId` is omitted, applies access directly to `@everyone`.
 */
export function buildCategoryOverwrites(ctx: PermissionContext): OverwriteResolvable[] {
  const overwrites: OverwriteResolvable[] = [
    {
      id: ctx.botUserId,
      allow: BOT_ALLOW_PERMS
    }
  ];

  if (ctx.memberRoleId) {
    overwrites.push(
      {
        id: ctx.everyoneRoleId,
        deny: [PermissionFlagsBits.ViewChannel]
      },
      {
        id: ctx.memberRoleId,
        allow: [
          PermissionFlagsBits.ViewChannel,
          PermissionFlagsBits.ReadMessageHistory,
          PermissionFlagsBits.Connect,
          PermissionFlagsBits.Speak
        ]
      }
    );
  } else {
    overwrites.push({
      id: ctx.everyoneRoleId,
      allow: [
        PermissionFlagsBits.ViewChannel,
        PermissionFlagsBits.ReadMessageHistory,
        PermissionFlagsBits.Connect,
        PermissionFlagsBits.Speak
      ]
    });
  }

  return overwrites;
}

/**
 * Dashboard Text Channel overwrites:
 * Prevents normal public messages in the Dashboard channel so mobile players
 * always see the single clean persistent anchor embed, while allowing chatting
 * inside auto-managed Private Threads (Evil Thread & Graveyard Thread).
 */
export function buildDashboardTextOverwrites(ctx: PermissionContext): OverwriteResolvable[] {
  const overwrites: OverwriteResolvable[] = [
    {
      id: ctx.botUserId,
      allow: BOT_ALLOW_PERMS
    }
  ];

  const targetId = ctx.memberRoleId ?? ctx.everyoneRoleId;

  if (ctx.memberRoleId) {
    overwrites.push({
      id: ctx.everyoneRoleId,
      deny: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages]
    });
  }

  overwrites.push({
    id: targetId,
    allow: [
      PermissionFlagsBits.ViewChannel,
      PermissionFlagsBits.ReadMessageHistory,
      PermissionFlagsBits.SendMessagesInThreads
    ],
    deny: [
      PermissionFlagsBits.SendMessages,
      PermissionFlagsBits.CreatePublicThreads,
      PermissionFlagsBits.CreatePrivateThreads
    ]
  });

  return overwrites;
}

/**
 * Voice Channel overwrites: allows Connect & Speak for target audience.
 */
export function buildVoiceOverwrites(ctx: PermissionContext): OverwriteResolvable[] {
  const overwrites: OverwriteResolvable[] = [
    {
      id: ctx.botUserId,
      allow: BOT_ALLOW_PERMS
    }
  ];

  if (ctx.memberRoleId) {
    overwrites.push(
      {
        id: ctx.everyoneRoleId,
        deny: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect]
      },
      {
        id: ctx.memberRoleId,
        allow: [
          PermissionFlagsBits.ViewChannel,
          PermissionFlagsBits.Connect,
          PermissionFlagsBits.Speak
        ]
      }
    );
  } else {
    overwrites.push({
      id: ctx.everyoneRoleId,
      allow: [
        PermissionFlagsBits.ViewChannel,
        PermissionFlagsBits.Connect,
        PermissionFlagsBits.Speak
      ]
    });
  }

  return overwrites;
}
