import { App, MarkdownView, Plugin, PluginSettingTab, Setting } from "obsidian";

type MediaType = "audio" | "video";

interface AutoplaySettings {
  autoplayAudio: boolean;
  autoplayVideo: boolean;
  loopAudio: boolean;
  loopVideo: boolean;
  muteAutoplayedAudio: boolean;
  muteAutoplayedVideo: boolean;
  singlePlaybackAudio: boolean;
  singlePlaybackVideo: boolean;
  sequentialAudio: boolean;
  pauseOutOfViewAudio: boolean;
  pauseOutOfViewVideo: boolean;
}

type BooleanSettingKey = keyof AutoplaySettings;

const DEFAULT_SETTINGS: AutoplaySettings = {
  autoplayAudio: true,
  autoplayVideo: true,
  loopAudio: true,
  loopVideo: true,
  muteAutoplayedAudio: false,
  muteAutoplayedVideo: true,
  singlePlaybackAudio: true,
  singlePlaybackVideo: false,
  sequentialAudio: false,
  pauseOutOfViewAudio: true,
  pauseOutOfViewVideo: true,
};

export default class AutoplayPlugin extends Plugin {
  settings: AutoplaySettings;
  private observer: IntersectionObserver;
  private visibleMedia: Map<HTMLMediaElement, number> = new Map();
  private abortController: AbortController;

  async onload(): Promise<void> {
    await this.loadSettings();
    this.abortController = new AbortController();
    this.addSettingTab(new AutoplaySettingTab(this.app, this));
    this.setupObserver();

    this.registerInterval(
      window.setInterval(() => this.scanMediaElements(), 1000)
    );
  }

  onunload(): void {
    this.observer?.disconnect();
    this.abortController?.abort();
    this.visibleMedia.clear();
  }

  private getMediaType(el: HTMLMediaElement): MediaType | null {
    const tag = el.tagName.toLowerCase();
    return tag === "audio" || tag === "video" ? tag : null;
  }

  private scanMediaElements(): void {
    const elements = activeDocument.querySelectorAll<HTMLMediaElement>("video, audio");
    elements.forEach((el) => {
      const type = this.getMediaType(el);
      if (!type) return;

      el.loop =
        type === "video"
          ? this.settings.loopVideo
          : this.settings.loopAudio && !this.settings.sequentialAudio;

      if (!el.dataset.autoplayObserved) {
        this.attachMedia(el, type);
      }
    });
  }

  private attachMedia(el: HTMLMediaElement, type: MediaType): void {
    const { signal } = this.abortController;

    el.addEventListener(
      "pause",
      () => {
        if (el.dataset.syncingPlayback === "true" || el.ended) return;
        if ((this.visibleMedia.get(el) ?? 0) >= 0.5) {
          el.dataset.manualPause = "true";
        }
      },
      { signal }
    );

    el.addEventListener(
      "play",
      () => {
        el.dataset.manualPause = "false";
      },
      { signal }
    );

    if (type === "audio") {
      el.addEventListener("ended", () => this.handleAudioEnded(el), { signal });
    }

    el.dataset.autoplayObserved = "true";
    this.observer.observe(el);
  }

  private setupObserver(): void {
    this.observer = new IntersectionObserver(
      (entries) => {
        const typesToUpdate = new Set<MediaType>();

        for (const entry of entries) {
          const el = entry.target as HTMLMediaElement;
          const type = this.getMediaType(el);
          if (!type) continue;

          if (entry.isIntersecting && entry.intersectionRatio >= 0.5) {
            this.visibleMedia.set(el, entry.intersectionRatio);
            typesToUpdate.add(type);
          } else {
            this.visibleMedia.delete(el);
            const pauseOutOfView =
              type === "audio"
                ? this.settings.pauseOutOfViewAudio
                : this.settings.pauseOutOfViewVideo;
            if (pauseOutOfView) {
              this.pauseSafely(el);
            }
            el.dataset.manualPause = "false";
          }
        }

        typesToUpdate.forEach((type) => this.updateMediaPlayback(type));
      },
      { threshold: [0, 0.25, 0.5, 0.75, 1.0] }
    );
  }

  private pauseSafely(el: HTMLMediaElement): void {
    el.dataset.syncingPlayback = "true";
    el.pause();
    el.dataset.syncingPlayback = "false";
  }

  private isAutoplayDisabled(el: HTMLMediaElement, type: MediaType): boolean {
    const typedClass = type === "audio" ? ".no-autoplay-audio" : ".no-autoplay-video";
    if (el.closest(".no-autoplay") || el.closest(typedClass)) {
      return true;
    }

    let disabled = false;
    this.app.workspace.iterateAllLeaves((leaf) => {
      if (disabled || !(leaf.view instanceof MarkdownView) || !leaf.view.file) return;
      if (!leaf.view.containerEl.contains(el)) return;

      const fm = this.app.metadataCache.getFileCache(leaf.view.file)?.frontmatter;
      if (!fm) return;

      const typedKey = type === "audio" ? "autoplay-audio" : "autoplay-video";
      if (fm.autoplay === false || fm[typedKey] === false) {
        disabled = true;
      }
    });
    return disabled;
  }

  private playCandidate(el: HTMLMediaElement, type: MediaType): void {
    const shouldMute =
      type === "audio"
        ? this.settings.muteAutoplayedAudio
        : this.settings.muteAutoplayedVideo;

    if (shouldMute && !el.dataset.autoplayMuted) {
      el.muted = true;
      el.dataset.autoplayMuted = "true";
    }
    el.play().catch(() => {
      // Autoplay may be blocked by the browser/webview until user interaction
    });
  }

  private updateMediaPlayback(type: MediaType): void {
    const isAudio = type === "audio";
    const isAutoplay = isAudio ? this.settings.autoplayAudio : this.settings.autoplayVideo;
    const isSequential = isAudio && this.settings.sequentialAudio;
    const isSingle = isSequential || (isAudio ? this.settings.singlePlaybackAudio : this.settings.singlePlaybackVideo);

    const typedVisible = Array.from(this.visibleMedia.entries()).filter(
      ([el]) => el.isConnected && this.getMediaType(el) === type
    );

    let bestMedia: HTMLMediaElement | null = null;

    if (isSingle) {
      if (isSequential) {
        bestMedia =
          typedVisible.find(([el]) => !el.paused && !el.ended)?.[0] ??
          typedVisible[0]?.[0] ??
          null;
      } else {
        let maxRatio = -1;
        for (const [el, ratio] of typedVisible) {
          if (ratio > maxRatio) {
            maxRatio = ratio;
            bestMedia = el;
          }
        }
      }

      for (const [el] of typedVisible) {
        if (el !== bestMedia) {
          this.pauseSafely(el);
        }
      }
    }

    if (!isAutoplay) return;

    for (const [el] of typedVisible) {
      if (isSingle && el !== bestMedia) continue;
      if (el.dataset.manualPause === "true") continue;
      if (this.isAutoplayDisabled(el, type)) continue;
      if (!el.paused) continue;

      this.playCandidate(el, type);
    }
  }

  private handleAudioEnded(endedEl: HTMLMediaElement): void {
    if (!this.settings.sequentialAudio) return;

    const container =
      endedEl.closest(".view-content") ??
      endedEl.closest(".workspace-leaf-content") ??
      activeDocument;

    const allAudios = Array.from(container.querySelectorAll<HTMLMediaElement>("audio"));
    const playlist = this.settings.pauseOutOfViewAudio
      ? allAudios.filter((a) => this.visibleMedia.has(a) || a === endedEl)
      : allAudios;

    const currentIndex = playlist.indexOf(endedEl);
    if (currentIndex === -1 || playlist.length === 0) return;

    const nextIndex = currentIndex + 1;
    const nextEl =
      nextIndex < playlist.length
        ? playlist[nextIndex]
        : this.settings.loopAudio
          ? playlist[0]
          : null;

    if (!nextEl) return;

    for (const audio of playlist) {
      if (audio !== nextEl) {
        this.pauseSafely(audio);
      }
    }

    nextEl.currentTime = 0;
    nextEl.dataset.manualPause = "false";
    this.playCandidate(nextEl, "audio");
  }

  async loadSettings(): Promise<void> {
    this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
    this.scanMediaElements();
  }
}

class AutoplaySettingTab extends PluginSettingTab {
  plugin: AutoplayPlugin;

  constructor(app: App, plugin: AutoplayPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  private addToggle(
    containerEl: HTMLElement,
    name: string,
    desc: string,
    key: BooleanSettingKey
  ): void {
    new Setting(containerEl)
      .setName(name)
      .setDesc(desc)
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings[key]).onChange(async (value) => {
          this.plugin.settings[key] = value;
          await this.plugin.saveSettings();
        })
      );
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();

    new Setting(containerEl).setName("Audio").setHeading();

    this.addToggle(
      containerEl,
      "Autoplay audio",
      "Automatically play audio when it becomes visible.",
      "autoplayAudio"
    );
    this.addToggle(
      containerEl,
      "Single audio playback",
      "Only play one audio track at a time (closest to center).",
      "singlePlaybackAudio"
    );
    this.addToggle(
      containerEl,
      "Sequential audio playback",
      "Play audio tracks in a note one after another. When loop audio is enabled, restarts from the first track after the last one ends.",
      "sequentialAudio"
    );
    this.addToggle(
      containerEl,
      "Pause audio out of view",
      "Pause audio when you scroll away.",
      "pauseOutOfViewAudio"
    );
    this.addToggle(
      containerEl,
      "Loop audio",
      "Repeat audio indefinitely (or loop the playlist when sequential playback is enabled).",
      "loopAudio"
    );
    this.addToggle(
      containerEl,
      "Mute autoplayed audio",
      "Mute audio when it starts automatically.",
      "muteAutoplayedAudio"
    );

    new Setting(containerEl).setName("Video").setHeading();

    this.addToggle(
      containerEl,
      "Autoplay video",
      "Automatically play video when it becomes visible.",
      "autoplayVideo"
    );
    this.addToggle(
      containerEl,
      "Single video playback",
      "Only play one video at a time (closest to center).",
      "singlePlaybackVideo"
    );
    this.addToggle(
      containerEl,
      "Pause video out of view",
      "Pause video when you scroll away.",
      "pauseOutOfViewVideo"
    );
    this.addToggle(
      containerEl,
      "Loop video",
      "Repeat video indefinitely.",
      "loopVideo"
    );
    this.addToggle(
      containerEl,
      "Mute autoplayed video",
      "Mute video when it starts automatically.",
      "muteAutoplayedVideo"
    );
  }
}
