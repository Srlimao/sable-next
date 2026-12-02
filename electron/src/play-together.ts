import { app, net } from 'electron';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { unlink } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import {
  PLAY_TOGETHER_MAX_SLOTS,
  type PlayTogetherDriverStatus,
  type PlayTogetherInstallProgress,
  type PlayTogetherRumbleEvent,
} from '../../src/lib/platform/play-together-types';

const execFileAsync = promisify(execFile);

const VIGEM_RELEASE_URL =
  'https://github.com/nefarius/ViGEmBus/releases/download/v1.22.0/ViGEmBus_1.22.0_x64_x86_arm64.exe';
const VIGEM_SHA256 = '89220a7865076b342892f98865f3499fb7c4cfd673159e89d352c360fd014c6a';
const NATIVE_REPORT_BYTES = 14;
const MIN_REPORT_INTERVAL_MS = 4;

interface PlayTogetherNativeHost {
  plugSlot(slot: number): void;
  unplugSlot(slot: number): void;
  updateSlot(slot: number, report: Buffer): void;
  unplugAll(): void;
  close(): void;
}

interface PlayTogetherNativeModule {
  isPlayTogetherDriverAvailable?: () => boolean;
  PlayTogetherHost?: new (onRumble: (json: string) => void) => PlayTogetherNativeHost;
}

export interface PlayTogetherManagerDeps {
  platform?: string;
  loadNative?: () => PlayTogetherNativeModule;
  onRumble: (event: PlayTogetherRumbleEvent) => void;
  onInstallProgress: (progress: PlayTogetherInstallProgress) => void;
}

function validSlot(slot: unknown): slot is number {
  return typeof slot === 'number' && Number.isInteger(slot) && slot >= 0 && slot < PLAY_TOGETHER_MAX_SLOTS;
}

async function sha256File(path: string): Promise<string> {
  const hash = createHash('sha256');
  const stream = createReadStream(path);
  for await (const chunk of stream) {
    hash.update(chunk as Buffer);
  }
  return hash.digest('hex').toLowerCase();
}

function escapePowerShellLiteral(value: string): string {
  return value.replaceAll("'", "''");
}

export class PlayTogetherManager {
  readonly #platform: string;
  readonly #loadNative: () => PlayTogetherNativeModule;
  readonly #onRumble: (event: PlayTogetherRumbleEvent) => void;
  readonly #onInstallProgress: (progress: PlayTogetherInstallProgress) => void;

  #native: PlayTogetherNativeModule | null | undefined;
  #host: PlayTogetherNativeHost | null = null;
  #activeSlots = new Set<number>();
  #lastReportAt = new Map<number, number>();
  #installing: Promise<PlayTogetherDriverStatus> | null = null;

  constructor(deps: PlayTogetherManagerDeps) {
    this.#platform = deps.platform ?? process.platform;
    this.#loadNative =
      deps.loadNative ??
      (() =>
        createRequire(join(__dirname, 'main.cjs'))(
          join(__dirname, 'sable_node.node')
        ) as PlayTogetherNativeModule);
    this.#onRumble = deps.onRumble;
    this.#onInstallProgress = deps.onInstallProgress;
  }

  get available(): boolean {
    return this.#platform === 'win32';
  }

  getDriverStatus(): PlayTogetherDriverStatus {
    if (!this.available) return 'unsupported';
    const check = this.#nativeModule()?.isPlayTogetherDriverAvailable;
    if (!check) return 'missing';
    try {
      return check() ? 'available' : 'missing';
    } catch {
      return 'missing';
    }
  }

  installDriver(): Promise<PlayTogetherDriverStatus> {
    if (!this.available) return Promise.resolve('unsupported');
    if (this.#installing) return this.#installing;
    this.#installing = this.#runInstall().finally(() => {
      this.#installing = null;
    });
    return this.#installing;
  }

  plugSlot(slot: unknown): void {
    if (!this.available || !validSlot(slot)) throw new Error('Invalid controller slot');
    const host = this.#ensureHost();
    host.plugSlot(slot);
    this.#activeSlots.add(slot);
  }

  unplugSlot(slot: unknown): void {
    if (!validSlot(slot)) return;
    this.#activeSlots.delete(slot);
    this.#lastReportAt.delete(slot);
    this.#host?.unplugSlot(slot);
  }

  unplugAll(): void {
    this.#activeSlots.clear();
    this.#lastReportAt.clear();
    this.#host?.unplugAll();
  }

  injectReport(slot: unknown, report: unknown): void {
    if (!this.available || !validSlot(slot) || !this.#activeSlots.has(slot)) return;
    if (!(report instanceof Uint8Array) || report.byteLength !== NATIVE_REPORT_BYTES) return;
    const now = performance.now();
    const prev = this.#lastReportAt.get(slot) ?? 0;
    if (now - prev < MIN_REPORT_INTERVAL_MS) return;
    this.#lastReportAt.set(slot, now);
    try {
      this.#host?.updateSlot(slot, Buffer.from(report));
    } catch (error) {
      console.warn('[sable play-together] failed to update virtual controller', error);
    }
  }

  stop(): void {
    this.#activeSlots.clear();
    this.#lastReportAt.clear();
    if (this.#host) {
      try {
        this.#host.unplugAll();
        this.#host.close();
      } catch (error) {
        console.warn('[sable play-together] error closing host', error);
      }
      this.#host = null;
    }
  }

  async #runInstall(): Promise<PlayTogetherDriverStatus> {
    const installerPath = join(app.getPath('temp'), `sable-vigembus-1.22.0-${process.pid}.exe`);
    try {
      this.#onInstallProgress({ state: 'downloading', percent: 0 });
      const response = await net.fetch(VIGEM_RELEASE_URL);
      if (!response.ok || !response.body) {
        throw new Error(`Download failed (${response.status})`);
      }
      const total = Number(response.headers.get('content-length') ?? 0);
      let received = 0;
      const bodyStream = Readable.fromWeb(response.body as import('node:stream/web').ReadableStream);
      bodyStream.on('data', (chunk: Buffer) => {
        received += chunk.byteLength;
        if (total > 0) {
          this.#onInstallProgress({
            state: 'downloading',
            percent: Math.min(100, Math.round((received / total) * 100)),
          });
        }
      });
      await pipeline(bodyStream, createWriteStream(installerPath));

      this.#onInstallProgress({ state: 'verifying' });
      const digest = await sha256File(installerPath);
      if (digest !== VIGEM_SHA256) {
        throw new Error('Installer checksum verification failed');
      }

      this.#onInstallProgress({ state: 'installing' });
      const escaped = escapePowerShellLiteral(installerPath);
      await execFileAsync(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          `$p = Start-Process -FilePath '${escaped}' -Verb RunAs -Wait -PassThru; exit $p.ExitCode`,
        ],
        { windowsHide: true }
      );

      const status = this.getDriverStatus();
      if (status !== 'available') {
        throw new Error('ViGEmBus driver is not active after installation');
      }
      this.#onInstallProgress({ state: 'installed' });
      return status;
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Driver installation failed';
      this.#onInstallProgress({ state: 'error', error: message });
      throw error;
    } finally {
      await unlink(installerPath).catch(() => {});
    }
  }

  #ensureHost(): PlayTogetherNativeHost {
    if (this.#host) return this.#host;
    const HostCtor = this.#nativeModule()?.PlayTogetherHost;
    if (!HostCtor) throw new Error('Play Together native module unavailable');
    this.#host = new HostCtor((json) => {
      try {
        const parsed = JSON.parse(json) as Partial<PlayTogetherRumbleEvent>;
        if (
          validSlot(parsed.slot) &&
          typeof parsed.largeMotor === 'number' &&
          typeof parsed.smallMotor === 'number' &&
          typeof parsed.ledNumber === 'number'
        ) {
          this.#onRumble({
            slot: parsed.slot,
            largeMotor: parsed.largeMotor,
            smallMotor: parsed.smallMotor,
            ledNumber: parsed.ledNumber,
          });
        }
      } catch {
        // Ignore malformed rumble callback payloads.
      }
    });
    return this.#host;
  }

  #nativeModule(): PlayTogetherNativeModule | null {
    if (this.#native !== undefined) return this.#native;
    try {
      this.#native = this.#loadNative();
    } catch {
      this.#native = null;
    }
    return this.#native;
  }
}
