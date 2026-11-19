export class InferenceGate {
  private owner: { label: string; allowsChat: boolean } | null = null;
  private chatOwner: string | null = null;
  private idleListeners = new Set<() => void>();
  onFree?: () => void;
  acquire(label: string, { allowsChat = false } = {}) {
    if (this.busy) throw this.busyError();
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
    if (this.busy) return;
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
  get busy() {
    return this.owner !== null || this.chatOwner !== null;
  }
  get chatAvailable() {
    return !this.chatOwner && (!this.owner || this.owner.allowsChat);
  }
  get activity() {
    return this.chatOwner ?? this.owner?.label ?? null;
  }
}
export const inference = new InferenceGate();
