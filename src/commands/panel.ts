import { PermissionFlagsBits, escapeMarkdown } from 'discord.js';
import type { Message, MessageReaction, PartialMessageReaction, PartialUser, User } from 'discord.js';
import { RadioSession, SupersededError } from '../audio/player.js';
import type { Display, Tuning } from '../audio/player.js';
import { favorites } from '../favorites.js';
import type { Search } from '../index/search.js';
import { describe } from './errors.js';

/** Pressed by the owner, lets someone else take control. */
const HAND_OVER = '🟩';
/** Saves or removes a favorite of whoever presses it. */
const RECORD = '⏺️';
const CONTROLS = ['⏹️', '⏮️', RECORD, '⏯️', '⏭️', '🔀', HAND_OVER];
const FREE_NOTE = `${HAND_OVER} Controle livre: quem reagir primeiro assume a rádio.`;

/** Discord may send an emoji with or without its variation selector. */
const bare = (emoji: string | null) => (emoji ?? '').replaceAll('\uFE0F', '');

export function stationText(search: Search, { target, stations, position }: Tuning, paused = false): string {
  const name = escapeMarkdown(stations[position]!.title);
  const where = `${target.place.namePt}, ${search.countryName(target.place)}`;
  return `${paused ? 'Pausada: rádio' : 'Tocando rádio'} [${position + 1}.] "${name}" de ${where}`;
}

/** Any station but the current one. */
function randomPosition({ stations, position }: Pick<Tuning, 'stations' | 'position'>): number {
  if (stations.length < 2) return position;
  return (position + 1 + Math.floor(Math.random() * (stations.length - 1))) % stations.length;
}

/** The "Tocando rádio" message, controlled by the session's owner through reactions. */
export class Panel implements Display {
  /** Where the presses lead, so that three quick "next" presses skip three stations. */
  private cursor: number;
  /** Removes the clicks whose action is still running. */
  private clicks: (() => void)[] = [];
  /** Reaction changes run one at a time, so a cleanup never mixes with an addition. */
  private reactionWork = Promise.resolve();

  private constructor(
    private readonly session: RadioSession,
    private readonly search: Search,
    private readonly message: Message,
    tuning: Tuning,
  ) {
    this.cursor = tuning.position;
  }

  /** Turns the message into the server's only panel. */
  static attach(session: RadioSession, search: Search, message: Message, tuning: Tuning): void {
    if (session.current !== tuning) return; // Something else already plays, or the bot left.
    session.display?.retired();
    const panel = new Panel(session, search, message, tuning);
    session.display = panel;
    panel.queue(() => panel.addControls());
  }

  static async handleReaction(
    reaction: MessageReaction | PartialMessageReaction, user: User | PartialUser, added: boolean,
  ): Promise<void> {
    const { guildId, id } = reaction.message;
    const panel = guildId && RadioSession.get(guildId)?.display;
    if (!(panel instanceof Panel) || panel.message.id !== id || user.id === reaction.client.user.id) return;

    const canRemove = panel.canManageMessages();
    if (canRemove && !added) return; // Our own cleanup also fires a removal.
    // Without that permission the reaction stays, so clicking it off is a press too.
    const removeClick = () => {
      if (canRemove) reaction.users.remove(user.id).catch(() => {});
    };
    const emoji = bare(reaction.emoji.name);
    const { session } = panel;
    if (emoji === bare(RECORD)) {
      // Favorites are personal, so this works for anyone and does not take control.
      if (!user.bot) await panel.toggleFavorite(user.id);
      return removeClick();
    }
    if (!CONTROLS.some((control) => bare(control) === emoji) || !session.canControl(user.id)) return removeClick();
    if (emoji === HAND_OVER) {
      if (!session.isOwner(user.id)) return removeClick();
      return session.release(); // Resets all reactions.
    }
    // While control is free, the first person in the call to react takes it.
    if (!session.isListening(user.id) || !session.claim(user.id)) return removeClick();
    // The click stays until the radio has changed, to show that it is working.
    panel.clicks.push(removeClick);
    if (await panel.press(emoji)) panel.resetClicks();
  }

  get channelId(): string {
    return this.message.channelId;
  }

  /** Shows the result of a typed command. Returns false when the message is gone. */
  async show(tuning: Tuning, text: string): Promise<boolean> {
    if (this.session.current !== tuning) return true; // Something newer is already shown.
    this.cursor = tuning.position;
    const shown = await this.message.edit(text).then(() => true, () => false);
    this.resetClicks();
    return shown;
  }

  resetClicks(): void {
    for (const remove of this.clicks.splice(0)) remove();
  }

  changed(): void {
    void this.refresh();
  }

  released(): void {
    this.queue(() => this.refresh());
    this.queue(() => this.clearControls());
    this.queue(() => this.addControls());
  }

  retired(): void {
    this.queue(() => this.clearControls());
  }

  /** Deletes the message, unless it has to explain a failure. */
  closed(reason?: string): void {
    if (!reason) return this.queue(async () => void (await this.message.delete()));
    void this.edit(reason);
    this.queue(() => this.clearControls());
  }

  /** Returns false when a newer action replaced this one before it finished. */
  private async press(emoji: string): Promise<boolean> {
    const { session } = this;
    const { current } = session;
    if (!current) return true;
    const { target, stations } = current;
    let step: 1 | -1 = 1;
    let force = false;

    switch (emoji) {
      case bare('⏹️'):
        session.leave();
        return true;
      case bare('⏯️'):
        if (!session.paused) {
          session.pause();
          await this.refresh();
          return true;
        }
        force = true;
        break;
      case bare('⏭️'):
        this.cursor = (this.cursor + 1) % stations.length;
        break;
      case bare('⏮️'):
        this.cursor = (this.cursor - 1 + stations.length) % stations.length;
        step = -1;
        break;
      case bare('🔀'):
        this.cursor = randomPosition({ stations, position: this.cursor });
        break;
      default:
        return true;
    }

    try {
      await session.tune(target, stations, this.cursor, { step, force });
      await this.refresh();
    } catch (error) {
      if (error instanceof SupersededError) return false;
      await this.refresh(describe(error));
    }
    return true;
  }

  private async toggleFavorite(userId: string): Promise<void> {
    const { current } = this.session;
    if (!current) return;
    const { place } = current.target;
    const station = current.stations[current.position]!;
    let note = `⏺️ <@${userId}> tirou esta rádio das favoritas.`;
    try {
      const number = favorites.toggle(userId, {
        stationId: station.id,
        placeId: place.placeId,
        title: station.title,
        city: place.namePt,
        country: this.search.countryName(place),
      });
      if (number) note = `⏺️ <@${userId}> salvou esta rádio como favorita ${number}.`;
    } catch (error) {
      note = describe(error);
    }
    await this.render(note);
  }

  private async refresh(note?: string): Promise<void> {
    if (this.session.current) this.cursor = this.session.current.position;
    await this.render(note);
  }

  private async render(note?: string): Promise<void> {
    const { current, paused, display } = this.session;
    if (!current || display !== this) return;
    const lines = [stationText(this.search, current, paused), note, this.session.isFree ? FREE_NOTE : undefined];
    await this.edit(lines.filter(Boolean).join('\n'));
  }

  private async edit(content: string): Promise<void> {
    await this.message.edit(content).catch((error) => console.warn('[panel] Edit failed:', error.message));
  }

  private canManageMessages(): boolean {
    const me = this.message.guild?.members.me;
    const channel = this.message.channel;
    return !!me && 'permissionsFor' in channel && !!channel.permissionsFor(me)?.has(PermissionFlagsBits.ManageMessages);
  }

  private queue(work: () => Promise<void>): void {
    this.reactionWork = this.reactionWork
      .then(work)
      .catch((error) => console.warn('[panel] Could not update reactions:', error.message));
  }

  private async addControls(): Promise<void> {
    for (const emoji of CONTROLS) {
      // Stop when the bot left or another panel took over.
      if (this.session.display !== this || !this.session.current) return;
      await this.message.react(emoji);
    }
  }

  private async clearControls(): Promise<void> {
    if (this.canManageMessages()) {
      await this.message.reactions.removeAll();
    } else {
      for (const reaction of this.message.reactions.cache.filter((r) => r.me).values()) await reaction.users.remove();
    }
  }
}
