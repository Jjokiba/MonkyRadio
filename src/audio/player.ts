import { setTimeout as sleep } from 'node:timers/promises';
import {
  AudioPlayerStatus, NoSubscriberBehavior, StreamType, VoiceConnectionStatus,
  createAudioPlayer, createAudioResource, entersState, joinVoiceChannel,
} from '@discordjs/voice';
import type { VoiceConnection } from '@discordjs/voice';
import type { Guild, VoiceBasedChannel } from 'discord.js';
import type { Target } from '../index/search.js';
import { FailedStations } from '../radiogarden/cache.js';
import { RadioGardenError } from '../radiogarden/client.js';
import type { Station } from '../radiogarden/types.js';
import { StationError, openStation } from './resolveStream.js';
import type { LiveStream } from './resolveStream.js';

const MAX_STATIONS_PER_TRY = 5;
const RETRY_DELAYS_MS = [1000, 3000, 8000];
/** After this long on air, a drop counts as a new problem and gets all retries again. */
const STABLE_MS = 60_000;

const failed = new FailedStations();
const sessions = new Map<string, RadioSession>();

/** Someone else controls the radio. */
export class NotOwnerError extends Error {}
export class AllStationsFailedError extends Error {}
/** A newer command replaced this one, or the bot left the channel. */
export class SupersededError extends Error {}

export interface TuneOptions {
  /** Try the first station even if it failed recently. */
  force?: boolean;
  /** Direction to move in when a station fails. */
  step?: 1 | -1;
}

/** Shows the session to the users. */
export interface Display {
  /** The station changed by itself, after a failure. */
  changed(): void;
  /** The owner left the call or gave up control, so anyone there can take it. */
  released(): void;
  /** Another display took over. */
  retired(): void;
  /** The bot left the voice channel. */
  closed(reason?: string): void;
}

export interface Tuning {
  target: Target;
  stations: Station[];
  position: number;
}

/** One voice connection and one audio player per guild. */
export class RadioSession {
  current?: Tuning;
  display?: Display;
  paused = false;

  private readonly player = createAudioPlayer({
    behaviors: {
      noSubscriber: NoSubscriberBehavior.Play,
      maxMissedFrames: 500, // Tolerate 10 s of network stall instead of 100 ms.
    },
  });
  private stream?: LiveStream;
  private pending?: AbortController;
  private retries = 0;
  private startedAt = 0;

  private constructor(
    private readonly guild: Guild,
    private readonly connection: VoiceConnection,
    /** The only user who can control the radio. Null when control is free, until someone claims it. */
    private ownerId: string | null,
  ) {
    connection.subscribe(this.player);
    connection.on('error', (error) => console.error(`[voice ${guild.id}]`, error));
    connection.on(VoiceConnectionStatus.Disconnected, async () => {
      try {
        // Moving to another channel looks like a disconnect that recovers by itself.
        await Promise.any([
          entersState(connection, VoiceConnectionStatus.Signalling, 5000),
          entersState(connection, VoiceConnectionStatus.Connecting, 5000),
        ]);
      } catch {
        this.leave();
      }
    });
    connection.on(VoiceConnectionStatus.Destroyed, () => this.leave());
    this.player.on('error', (error) => console.error(`[player ${guild.id}]`, error.message));
    this.player.on(AudioPlayerStatus.Idle, () => void this.recover());
  }

  static get(guildId: string): RadioSession | undefined {
    return sessions.get(guildId);
  }

  /** Joins the channel, or moves there when already connected in this guild. */
  static async join(channel: VoiceBasedChannel, userId: string): Promise<RadioSession> {
    let session = sessions.get(channel.guild.id);
    if (session && !session.claim(userId)) throw new NotOwnerError();
    const connection = joinVoiceChannel({
      guildId: channel.guild.id,
      channelId: channel.id,
      adapterCreator: channel.guild.voiceAdapterCreator,
      selfDeaf: true,
    });
    if (!session) {
      session = new RadioSession(channel.guild, connection, userId);
      sessions.set(channel.guild.id, session);
    }
    try {
      await entersState(connection, VoiceConnectionStatus.Ready, 20_000);
    } catch (error) {
      if (sessions.get(channel.guild.id) !== session) throw new SupersededError();
      session.leave();
      throw error;
    }
    return session;
  }

  /**
   * Plays the station at `position`, moving on to the next ones when it fails.
   * The old station keeps playing until the new one has audio.
   */
  async tune(target: Target, stations: Station[], position: number, options: TuneOptions = {}): Promise<Tuning> {
    // Everyone may have left while the bot was joining.
    if (sessions.get(this.guild.id) !== this) throw new SupersededError();
    const operation = this.begin();
    try {
      return await this.tryStations(operation.signal, target, stations, position, options);
    } finally {
      this.end(operation);
      // The old station may have dropped while this switch was failing.
      if (this.player.state.status === AudioPlayerStatus.Idle) void this.recover();
    }
  }

  /** Goes silent but stays in the channel. Tuning again resumes live. */
  pause(): void {
    this.pending?.abort(new SupersededError());
    this.pending = undefined;
    this.paused = true;
    this.player.stop(true);
    this.stream?.stop();
  }

  isOwner(userId: string): boolean {
    return this.ownerId === userId;
  }

  get isFree(): boolean {
    return this.ownerId === null;
  }

  canControl(userId: string): boolean {
    return this.ownerId === null || this.ownerId === userId;
  }

  /** Takes control if it is free. Returns whether the user has it. */
  claim(userId: string): boolean {
    if (!this.canControl(userId)) return false;
    this.ownerId = userId;
    return true;
  }

  /** Leaves as soon as nobody is listening, and frees the controls when the owner is gone. */
  checkListeners(): void {
    if (this.listenerCount() === 0) return this.leave();
    if (this.ownerId && !this.isListening(this.ownerId)) {
      this.release();
    }
  }

  /** Lets the next person in the call take control. */
  release(): void {
    this.ownerId = null;
    this.display?.released();
  }

  isListening(userId: string): boolean {
    return this.guild.voiceStates.cache.get(userId)?.channelId === this.channelId;
  }

  get channelId(): string | null {
    return this.connection.joinConfig.channelId;
  }

  /** People in the bot's channel. Other bots do not count. */
  listenerCount(): number {
    return this.guild.voiceStates.cache.filter(
      (state) => state.channelId === this.channelId && state.id !== this.guild.client.user.id && !state.member?.user.bot,
    ).size;
  }

  leave(reason?: string): void {
    if (sessions.get(this.guild.id) !== this) return;
    sessions.delete(this.guild.id);
    this.pending?.abort(new SupersededError());
    this.current = undefined;
    this.player.stop(true);
    this.stream?.stop();
    if (this.connection.state.status !== VoiceConnectionStatus.Destroyed) this.connection.destroy();
    this.display?.closed(reason);
  }

  private start(stream: LiveStream): void {
    const old = this.stream;
    this.stream = stream;
    this.startedAt = Date.now();
    this.player.play(createAudioResource(stream.audio, { inputType: StreamType.OggOpus }));
    old?.stop();
  }

  /** Only one operation may change the stream; a newer one cancels the older. */
  private begin(): AbortController {
    this.pending?.abort(new SupersededError());
    return (this.pending = new AbortController());
  }

  private end(operation: AbortController): void {
    if (this.pending === operation) this.pending = undefined;
  }

  private async tryStations(
    signal: AbortSignal, target: Target, stations: Station[], position: number, { force = false, step = 1 }: TuneOptions = {},
  ): Promise<Tuning> {
    const order = stations.map((_, i) => (position + step * i + stations.length) % stations.length);
    const healthy = order.filter((i) => (force && i === position) || !failed.has(stations[i]!.id));
    for (const i of (healthy.length ? healthy : order).slice(0, MAX_STATIONS_PER_TRY)) {
      const station = stations[i]!;
      try {
        const stream = await this.open(station, signal);
        failed.delete(station.id);
        this.retries = 0;
        this.paused = false;
        this.current = { target, stations, position: i };
        this.start(stream);
        return this.current;
      } catch (error) {
        if (signal.aborted || !(error instanceof StationError)) throw error;
        console.warn(`[station ${station.id}] ${station.title}: ${error.message}`);
        failed.add(station.id);
      }
    }
    throw new AllStationsFailedError();
  }

  private async open(station: Station, signal: AbortSignal): Promise<LiveStream> {
    const stream = await openStation(station.id, signal);
    if (signal.aborted) {
      stream.stop();
      throw signal.reason;
    }
    return stream;
  }

  /** The stream dropped: retry it, resolving its URL again, then try other stations. */
  private async recover(): Promise<void> {
    const tuning = this.current;
    if (!tuning || this.pending || this.paused) return;
    const operation = this.begin();
    const { signal } = operation;
    const station = tuning.stations[tuning.position]!;
    this.stream?.stop();
    if (Date.now() - this.startedAt > STABLE_MS) this.retries = 0;
    try {
      while (this.retries < RETRY_DELAYS_MS.length) {
        await sleep(RETRY_DELAYS_MS[this.retries++], undefined, { signal });
        try {
          this.start(await this.open(station, signal));
          return;
        } catch (error) {
          if (signal.aborted) throw error;
          console.warn(`[station ${station.id}] Retry ${this.retries} failed:`, error instanceof Error ? error.message : error);
        }
      }
      failed.add(station.id);
      await this.tryStations(signal, tuning.target, tuning.stations, (tuning.position + 1) % tuning.stations.length);
      this.display?.changed();
    } catch (error) {
      if (signal.aborted) return;
      console.error(`[voice ${this.guild.id}] Could not recover:`, error);
      this.leave(
        error instanceof RadioGardenError
          ? 'Serviço do Radio Garden indisponível.'
          : 'A rádio caiu e nenhuma outra estação da cidade respondeu.',
      );
    } finally {
      this.end(operation);
    }
  }
}
