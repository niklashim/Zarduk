export class InferenceGate {
  private owner: { label: string; allowsChat: boolean } | null = null;
  private chatOwner: string | null = null;
  /**
   * A hosted (cloud) run uses no local model, so it holds its own slot: local
   * routing, planning and manager reviews may run alongside it.
   */
  private cloudOwner: { label: string } | null = null;
  private idleListeners = new Set<() => void>();
  onFree?: () => void;
  acquire(label: string, { allowsChat = false, cloud = false } = {}) {
    if (cloud) {
      if (this.busy) throw this.busyError();
      const owner = { label };
      this.cloudOwner = owner;
      return () => {
        if (this.cloudOwner !== owner) return;
        this.cloudOwner = null;
        this.notifyIdle();
      };
    }
    if (this.localBusy) throw this.busyError();
    const owner = { label, allowsChat };
    this.owner = owner;
    return () => {
      if (this.owner !== owner) return;
      this.owner = null;
      this.notifyIdle();
    };
  }
  acquireChat(label: string) {
    if (!this.chatAvailable) throw this.busyError();
    this.chatOwner = label;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.chatOwner = null;
      this.notifyIdle();
    };
  }
  onIdle(listener: () => void) {
    this.idleListeners.add(listener);
    return () => this.idleListeners.delete(listener);
  }
  private notifyIdle() {
    // Chat and local work only need the local model; the task queue needs
    // everything free.
    if (this.localBusy) return;
    for (const listen of this.idleListeners) listen();
    if (!this.busy) this.onFree?.();
  }
  private busyError() {
    return Object.assign(
      new Error(
        `Studio inference busy (${this.activity}). Try again after it finishes.`,
      ),
      { status: 409, code: "INFERENCE_BUSY" },
    );
  }
  /** Anything running, local or cloud (the task queue runs one at a time). */
  get busy() {
    return this.localBusy || this.cloudOwner !== null;
  }
  /** The local model is in use. */
  get localBusy() {
    return this.owner !== null || this.chatOwner !== null;
  }
  get chatAvailable() {
    return !this.chatOwner && (!this.owner || this.owner.allowsChat);
  }
  get activity() {
    return (
      this.chatOwner ?? this.owner?.label ?? this.cloudOwner?.label ?? null
    );
  }
}
export const inference = new InferenceGate();
