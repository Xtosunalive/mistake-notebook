import { App, TFile } from "obsidian";
import { SNAPSHOT_FILE_NAME } from "../settings";
import type { DashboardData, DecodedSnapshotEntry, JDashboardSettings } from "../types";
import { VaultScanner } from "./scanner";
import { buildScanResult, decodeSnapshot, encodeSnapshot, settingsFingerprint } from "./snapshot";

/**
 * 仪表盘数据源（DashboardDataSource）。
 * 对应反编译包中的 Cu / Eu / Du / fs。
 *
 * 职责：
 *  - 监听 vault / metadataCache 的文件变化，去抖后通知订阅者刷新；
 *  - 管理全库扫描（VaultScanner）；
 *  - 启动时读取上次落盘的 scan-snapshot.json 先出数据（prime），后台再全量核对（scan）；
 *  - 扫描完成后延迟写回快照。
 */

const REFRESH_DEBOUNCE_MS = 800;
const SNAPSHOT_WRITE_DEBOUNCE_MS = 8000;

export interface DataSourceOptions {
  /** 插件目录（manifest.dir，兜底为 <configDir>/plugins/<id>） */
  pluginDir: string;
  /** 插件版本，写入快照并校验 */
  version: string;
  getSettings: () => JDashboardSettings;
}

export interface PrimeResult {
  data: DashboardData;
  /** 是否来自上次落盘的快照（需要后台核对） */
  stale: boolean;
}

export class DashboardDataSource {
  private app: App;
  private opts: DataSourceOptions;
  private scanner = new VaultScanner();
  private listeners = new Set<() => void>();
  private refs: Array<{ emitter: { offref(ref: unknown): void }; ref: unknown }> = [];
  private debounceTimer: number | null = null;
  private inflight: Promise<DashboardData | null> | null = null;
  private disposed = false;
  private snapshotLoad: Promise<void> | null = null;
  private primeServed = false;
  private scannedSinceLoad = false;
  private snapshotDirty = false;
  private writeTimer: number | null = null;
  private writeChain: Promise<void> = Promise.resolve();
  private lastWrittenVersion = -1;
  private primedEntries: DecodedSnapshotEntry[] | null = null;
  private snapshotPath: string;

  constructor(app: App, opts: DataSourceOptions) {
    this.app = app;
    this.opts = opts;
    this.snapshotPath = `${opts.pluginDir.replace(/\/+$/, "")}/${SNAPSHOT_FILE_NAME}`;
  }

  /** 开始监听文件变化并准备读取快照（重复调用无副作用） */
  start(): void {
    if (this.refs.length > 0) return;
    const onChange = (path: string) => {
      this.scanner.invalidate(path);
      this.scheduleRefresh();
    };
    this.refs.push(
      {
        emitter: this.app.vault,
        ref: this.app.vault.on("modify", (file) => {
          if (file instanceof TFile) onChange(file.path);
        }),
      },
      {
        emitter: this.app.vault,
        ref: this.app.vault.on("create", (file) => {
          if (file instanceof TFile) onChange(file.path);
        }),
      },
      {
        emitter: this.app.vault,
        ref: this.app.vault.on("delete", (file) => {
          if (file instanceof TFile) onChange(file.path);
        }),
      },
      {
        emitter: this.app.vault,
        ref: this.app.vault.on("rename", (file, oldPath) => {
          this.scanner.invalidate(oldPath);
          if (file instanceof TFile) onChange(file.path);
        }),
      },
      {
        emitter: this.app.metadataCache,
        ref: this.app.metadataCache.on("changed", (file) => {
          if (file instanceof TFile) onChange(file.path);
        }),
      },
    );
    void this.ensureSnapshot();
  }

  /** 订阅「需要刷新」的通知，返回取消订阅函数 */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /**
   * 启动首屏：返回上次落盘快照里仍存在于 vault 的条目（stale=true）。
   * 每个数据源实例只会成功服务一次；没有可用快照时返回 null。
   */
  async prime(): Promise<PrimeResult | null> {
    if (this.disposed || this.primeServed) return null;
    this.primeServed = true;
    await this.ensureSnapshot();
    if (this.disposed) return null;
    const entries = this.primedEntries;
    if (!entries || entries.length === 0) return null;
    const alive = new Set(this.app.vault.getFiles().map((file) => file.path));
    const filtered = entries.filter((entry) => alive.has(entry.path));
    const data = buildScanResult(filtered);
    if (data.files.length === 0) return null;
    return { data, stale: true };
  }

  /** 触发一次全量扫描；并发调用共享同一个 Promise */
  scan(): Promise<DashboardData | null> {
    if (this.inflight) return this.inflight;
    const promise = (async () => {
      await this.ensureSnapshot();
      if (this.disposed) return null;
      const result = await this.scanner.scan(this.app);
      if (result) {
        this.scannedSinceLoad = true;
        this.scheduleSnapshotWrite();
      }
      return result;
    })().finally(() => {
      if (this.inflight === promise) this.inflight = null;
    });
    this.inflight = promise;
    return promise;
  }

  destroy(): void {
    if (this.debounceTimer !== null) {
      window.clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    void this.flushSnapshot();
    this.disposed = true;
    for (const { emitter, ref } of this.refs) emitter.offref(ref);
    this.refs = [];
    this.listeners.clear();
    this.inflight = null;
  }

  private scheduleRefresh(): void {
    if (this.disposed || this.debounceTimer !== null) return;
    this.debounceTimer = window.setTimeout(() => {
      this.debounceTimer = null;
      if (this.disposed) return;
      for (const listener of [...this.listeners]) listener();
    }, REFRESH_DEBOUNCE_MS);
  }

  private ensureSnapshot(): Promise<void> {
    if (!this.snapshotLoad) this.snapshotLoad = this.loadSnapshot();
    return this.snapshotLoad;
  }

  private async loadSnapshot(): Promise<void> {
    try {
      const raw = await this.app.vault.adapter.read(this.snapshotPath);
      const entries = decodeSnapshot(raw, {
        version: this.opts.version,
        fingerprint: settingsFingerprint(this.opts.getSettings()),
      });
      if (!entries || entries.length === 0) return;
      this.primedEntries = entries;
      this.scanner.hydrate(entries);
    } catch (err) {
      // 快照不存在或损坏：忽略，等待全量扫描
    }
  }

  private scheduleSnapshotWrite(): void {
    if (this.disposed) return;
    this.snapshotDirty = true;
    if (this.writeTimer !== null) return;
    this.writeTimer = window.setTimeout(() => {
      this.writeTimer = null;
      void this.writeSnapshot();
    }, SNAPSHOT_WRITE_DEBOUNCE_MS);
  }

  private async writeSnapshot(): Promise<void> {
    if (!this.snapshotDirty || !this.scannedSinceLoad) return;
    this.snapshotDirty = false;
    const version = this.scanner.version;
    if (version === this.lastWrittenVersion) return;
    this.lastWrittenVersion = version;
    const entries = this.scanner.exportEntries();
    const json = encodeSnapshot(entries, {
      version: this.opts.version,
      fingerprint: settingsFingerprint(this.opts.getSettings()),
    });
    if (json === null) return;
    this.writeChain = this.writeChain.then(async () => {
      try {
        await this.app.vault.adapter.write(this.snapshotPath, json);
      } catch (err) {
        // 写入失败保持静默：下次扫描会重试
      }
    });
    await this.writeChain;
  }

  /** 立即取消等待中的写入计时器并尝试写一次快照 */
  flushSnapshot(): Promise<void> {
    if (this.writeTimer !== null) {
      window.clearTimeout(this.writeTimer);
      this.writeTimer = null;
    }
    return this.writeSnapshot();
  }

  get snapshotFilePath(): string {
    return this.snapshotPath;
  }
}