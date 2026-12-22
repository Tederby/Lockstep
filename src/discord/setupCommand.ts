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
import type { GameController } from './gameController.js';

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
    .setDescription('Kontrol sesi Lobby Lockstep (khusus Host Lobby / Admin).')
    .addSubcommand((sub) =>
      sub.setName('lobby').setDescription('Buka atau reset Lobby di Dashboard Lockstep.')
    )
    .addSubcommand((sub) =>
      sub.setName('stop').setDescription('Hentikan sesi aktif dan unmute semua pemain di VC.')
    )
    .addSubcommand((sub) =>
      sub.setName('sync-vc').setDescription('Sinkron ulang anggota Voice Channel ke Lobby.')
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

  const binding = store.get(interaction.guild.id);
  if (!binding) {
    await interaction.reply({
      content: 'Server ini belum disetup. Jalankan `/lockstep-setup` dulu.',
      flags: MessageFlags.Ephemeral
    });
    return;
  }

  const sub = interaction.options.getSubcommand();
  const hasSession = controller.getSession(interaction.guild.id) !== undefined;
  const canManage = controller.canManageSession(
    interaction.guild.id,
    interaction.user.id,
    interaction.memberPermissions
  );

  // If no session exists yet, anyone can open `/lockstep lobby` and become Host.
  if (!canManage && !(sub === 'lobby' && !hasSession)) {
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
  }
}
