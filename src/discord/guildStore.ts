import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

export interface GuildBinding {
  guildId: string;
  categoryId: string;
  voiceChannelId: string;
  dashboardChannelId: string;
  memberRoleId?: string;
  dashboardMessageId?: string;
  webPublicUrl?: string;
  webFrontendUrl?: string;
}

type GuildStoreData = Record<string, GuildBinding>;

export class GuildStore {
  private readonly filePath: string;
  private data: GuildStoreData = {};

  constructor(filePath = resolve(process.cwd(), 'data', 'guilds.json')) {
    this.filePath = filePath;
    this.load();
  }

  private load(): void {
    if (!existsSync(this.filePath)) {
      this.data = {};
      return;
    }
    try {
      const raw = readFileSync(this.filePath, 'utf-8');
      this.data = JSON.parse(raw) as GuildStoreData;
    } catch {
      this.data = {};
    }
  }

  private save(): void {
    mkdirSync(dirname(this.filePath), { recursive: true });
    writeFileSync(this.filePath, JSON.stringify(this.data, null, 2), 'utf-8');
  }

  public get(guildId: string): GuildBinding | undefined {
    return this.data[guildId];
  }

  public set(binding: GuildBinding): void {
    this.data[binding.guildId] = binding;
    this.save();
  }

  public patch(guildId: string, partial: Partial<GuildBinding>): GuildBinding | undefined {
    const existing = this.data[guildId];
    if (!existing) return undefined;
    const updated: GuildBinding = { ...existing, ...partial };
    this.data[guildId] = updated;
    this.save();
    return updated;
  }

  public listAll(): GuildBinding[] {
    return Object.values(this.data);
  }
}
