import {
  ChannelType,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
  type ChatInputCommandInteraction,
  type TextChannel
} from 'discord.js';
import {
  buildCategoryOverwrites,
  buildDashboardTextOverwrites,
  buildVoiceOverwrites
} from './permissions.js';
import type { GuildStore } from './guildStore.js';
import type {
  DevTestPacingMode,
  DevTestRoleOverride,
  GameController
} from './gameController.js';

export function buildSlashCommands() {
  const setupCmd = new SlashCommandBuilder()
    .setName('lockstep-setup')
    .setDescription('Buat atau hubungkan kategori khusus Lockstep (1 VC + 1 Dashboard).')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels)
    .addRoleOption((opt) =>
      opt
        .setName('member_role')
        .setDescription('Opsional: Role Member yang boleh akses (kosongkan untuk @everyone).')
        .setRequired(false)
    )
    .addStringOption((opt) =>
      opt
        .setName('category_name')
        .setDescription('Opsional: Nama kategori Discord (default: LOCKSTEP • Prison Manor).')
        .setRequired(false)
    );

  const controlCmd = new SlashCommandBuilder()
    .setName('lockstep')
    .setDescription('Kontrol sesi Lobby Lockstep & tutorial interaktif.')
    .addSubcommand((sub) =>
      sub.setName('lobby').setDescription('Buka atau reset Lobby di Dashboard Lockstep.')
    )
    .addSubcommand((sub) =>
      sub
        .setName('tutorial')
        .setDescription('Latihan interaktif Tahanan & Devil (ephemeral, tersedia untuk semua pemain).')
    )
    .addSubcommand((sub) =>
      sub.setName('stop').setDescription('Hentikan sesi aktif dan unmute semua pemain di VC.')
    )
    .addSubcommand((sub) =>
      sub.setName('sync-vc').setDescription('Sinkron ulang anggota Voice Channel ke Lobby.')
    )
    .addSubcommand((sub) =>
      sub
        .setName('web-url')
        .setDescription('Ubah URL Tunnel backend & (opsional) URL Vercel PWA tanpa restart bot.')
        .addStringOption((opt) =>
          opt
            .setName('url')
            .setDescription('URL backend Cloudflare Tunnel, contoh: https://xxxx.trycloudflare.com')
            .setRequired(true)
        )
        .addStringOption((opt) =>
          opt
            .setName('frontend_url')
            .setDescription('Opsional: URL deployment Vercel PWA, contoh: https://lockstep.vercel.app')
            .setRequired(false)
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName('dev-test')
        .setDescription('Aktifkan mode Dev Test (Bot AI heuristik + tombol Next Phase manual).')
        .addIntegerOption((opt) =>
          opt
            .setName('players')
            .setDescription('Total pemain (termasuk Bot AI)')
            .setRequired(false)
            .addChoices(
              { name: '4 Pemain', value: 4 },
              { name: '6 Pemain', value: 6 },
              { name: '8 Pemain', value: 8 },
              { name: '10 Pemain', value: 10 }
            )
        )
        .addStringOption((opt) =>
          opt
            .setName('role')
            .setDescription('Override peran untuk pemain manusia')
            .setRequired(false)
            .addChoices(
              { name: 'Acak', value: 'random' },
              { name: 'Tahanan / Pasien', value: 'civilian' },
              { name: 'Devil', value: 'devil' }
            )
        )
        .addStringOption((opt) =>
          opt
            .setName('pacing')
            .setDescription('Alur fase Dev Test (manual atau auto seperti match asli)')
            .setRequired(false)
            .addChoices(
              { name: 'Manual (Next Phase)', value: 'manual' },
              { name: 'Auto (Timer Aktif)', value: 'auto' }
            )
        )
    );

  return [setupCmd.toJSON(), controlCmd.toJSON()];
}

export async function handleSetupCommand(
  interaction: ChatInputCommandInteraction,
  store: GuildStore,
  controller: GameController
): Promise<void> {
  if (!interaction.guild || !interaction.client.user) {
    await interaction.reply({
      content: 'Perintah ini hanya bisa dijalankan di dalam server Discord.',
      flags: MessageFlags.Ephemeral
    });
    return;
  }

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const guild = interaction.guild;
  const memberRole = interaction.options.getRole('member_role');
  const categoryName = interaction.options.getString('category_name') ?? 'LOCKSTEP • Prison Manor';

  const permCtx = {
    everyoneRoleId: guild.roles.everyone.id,
    botUserId: interaction.client.user.id,
    memberRoleId: memberRole?.id
  };

  const category = await guild.channels.create({
    name: categoryName,
    type: ChannelType.GuildCategory,
    permissionOverwrites: buildCategoryOverwrites(permCtx),
    reason: 'Lockstep dedicated category setup'
  });

  const voiceChannel = await guild.channels.create({
    name: 'Ruang Sidang VC',
    type: ChannelType.GuildVoice,
    parent: category.id,
    permissionOverwrites: buildVoiceOverwrites(permCtx),
    reason: 'Lockstep main voice arena'
  });

  const dashboardChannel = (await guild.channels.create({
    name: 'papan-kontrol',
    type: ChannelType.GuildText,
    parent: category.id,
    topic: 'LOCKSTEP Single-Message Dashboard • Semua aksi roaming, peta, dan voting ada di sini.',
    permissionOverwrites: buildDashboardTextOverwrites(permCtx),
    reason: 'Lockstep main dashboard channel'
  })) as TextChannel;

  store.set({
    guildId: guild.id,
    categoryId: category.id,
    voiceChannelId: voiceChannel.id,
    dashboardChannelId: dashboardChannel.id,
    memberRoleId: memberRole?.id
  });

  await controller.openOrResetLobby(guild);

  const roleNote = memberRole ? `<@&${memberRole.id}> (tersembunyi dari @everyone)` : '`@everyone`';
  await interaction.editReply(
    `Setup **Lockstep** selesai!\n` +
      `• Kategori: **${category.name}**\n` +
      `• Voice Channel: <#${voiceChannel.id}>\n` +
      `• Main Dashboard: <#${dashboardChannel.id}>\n` +
      `• Akses Role: ${roleNote}\n\n` +
      `Masuk ke <#${voiceChannel.id}> dan buka <#${dashboardChannel.id}> untuk mulai main.`
  );
}

export async function handleLockstepControlCommand(
  interaction: ChatInputCommandInteraction,
  store: GuildStore,
  controller: GameController
): Promise<void> {
  if (!interaction.guild) {
    await interaction.reply({
      content: 'Perintah ini hanya bisa dijalankan di dalam server.',
      flags: MessageFlags.Ephemeral
    });
    return;
  }

  const sub = interaction.options.getSubcommand();
  if (sub === 'tutorial') {
    await controller.tutorial.handleStartInteraction(interaction);
    return;
  }

  const binding = store.get(interaction.guild.id);
  if (!binding) {
    await interaction.reply({
      content: 'Server ini belum disetup. Jalankan `/lockstep-setup` dulu.',
      flags: MessageFlags.Ephemeral
    });
    return;
  }

  const hasSession = controller.getSession(interaction.guild.id) !== undefined;
  const canManage = controller.canManageSession(
    interaction.guild.id,
    interaction.user.id,
    interaction.memberPermissions
  );

  // If no session exists yet, anyone can open `/lockstep lobby` or `/lockstep dev-test` and become Host.
  if (!canManage && !((sub === 'lobby' || sub === 'dev-test') && !hasSession)) {
    await interaction.reply({
      content: '⛔ Hanya **Host Lobby** atau admin server (`Manage Channels`/`Manage Guild`) yang bisa memakai perintah ini.',
      flags: MessageFlags.Ephemeral
    });
    return;
  }

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  if (sub === 'lobby') {
    await controller.openOrResetLobby(interaction.guild);
    await interaction.editReply(`Lobby Lockstep siap di <#${binding.dashboardChannelId}>!`);
    return;
  }

  if (sub === 'stop') {
    await controller.stopSession(interaction.guild);
    await interaction.editReply('Sesi dihentikan, thread diarsipkan, dan semua anggota VC sudah di-unmute.');
    return;
  }

  if (sub === 'sync-vc') {
    await controller.syncLobbyFromVoice(interaction.guild);
    await interaction.editReply('Daftar pemain Lobby sudah disinkronkan dengan anggota VC saat ini.');
    return;
  }

  if (sub === 'web-url') {
    const rawUrl = interaction.options.getString('url', true);
    const rawFrontend = interaction.options.getString('frontend_url');
    const res = controller.setWebPublicUrl(interaction.guild.id, rawUrl);
    if (!res.ok || !res.url) {
      await interaction.editReply(`⚠️ ${res.error ?? 'Gagal mengubah URL Backend Papan Web.'}`);
      return;
    }
    let frontendLine = `• Frontend PWA aktif: **${controller.getWebFrontendUrl(interaction.guild.id)}**`;
    if (rawFrontend) {
      const fRes = controller.setWebFrontendUrl(interaction.guild.id, rawFrontend);
      if (!fRes.ok || !fRes.url) {
        await interaction.editReply(`⚠️ ${fRes.error ?? 'Gagal mengubah URL Frontend Vercel.'}`);
        return;
      }
      frontendLine = `• Frontend PWA (Vercel) diperbarui: **${fRes.url}**`;
    }
    await interaction.editReply(
      `🌐 Konfigurasi URL Papan Web diperbarui:\n` +
        `• Backend API / Tunnel: **${res.url}**\n` +
        `${frontendLine}\n` +
        `Semua tombol **🌐 Buka Papan Web** di <#${binding.dashboardChannelId}> langsung memakai tautan ini.`
    );
    return;
  }

  if (sub === 'dev-test') {
    const existing = controller.getSession(interaction.guild.id);
    if (!existing || existing.state.phase !== 'LOBBY') {
      await controller.openOrResetLobby(interaction.guild);
    }
    const rawPlayers = interaction.options.getInteger('players');
    const targetTotalPlayers =
      rawPlayers === 4 || rawPlayers === 6 || rawPlayers === 8 || rawPlayers === 10
        ? rawPlayers
        : undefined;
    const rawRole = interaction.options.getString('role');
    const humanRoleOverride =
      rawRole === 'random' || rawRole === 'civilian' || rawRole === 'devil'
        ? (rawRole as DevTestRoleOverride)
        : undefined;
    const rawPacing = interaction.options.getString('pacing');
    const pacingMode =
      rawPacing === 'manual' || rawPacing === 'auto'
        ? (rawPacing as DevTestPacingMode)
        : undefined;

    const displayName =
      interaction.member && 'displayName' in interaction.member && typeof interaction.member.displayName === 'string'
        ? interaction.member.displayName
        : interaction.user.username;

    await controller.configureDevTest(
      interaction.guild,
      {
        enabled: true,
        ...(targetTotalPlayers !== undefined ? { targetTotalPlayers } : {}),
        ...(humanRoleOverride !== undefined ? { humanRoleOverride } : {}),
        ...(pacingMode !== undefined ? { pacingMode } : {})
      },
      { id: interaction.user.id, displayName }
    );

    const updated = controller.getSession(interaction.guild.id);
    const total = updated?.devTest.targetTotalPlayers ?? 6;
    const roleText = updated?.devTest.humanRoleOverride ?? 'random';
    const pacingText = updated?.devTest.pacingMode === 'auto' ? 'Auto (Timer aktif)' : 'Manual (Next Phase)';
    await interaction.editReply(
      `🧪 **Mode Dev Test aktif** di <#${binding.dashboardChannelId}>!\n` +
        `• Target kursi: **${total} pemain** (kursi kosong diisi Bot AI)\n` +
        `• Override peran manusia: **${roleText}**\n` +
        `• Pacing: **${pacingText}** *(bisa diganti live mid-test lewat tombol Pacing di papan kontrol)*`
    );
  }
}
