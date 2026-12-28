// Minimal browser polyfill for Node's 'events' module (EventEmitter).
// Used by GramJS's `socks` dependency which declares
// `class SocksClient extends EventEmitter`.
type Listener = (...args: unknown[]) => void;

export class EventEmitter {
  private _events = new Map<string | symbol, Listener[]>();

  on(event: string | symbol, listener: Listener): this {
    const list = this._events.get(event) || [];
    list.push(listener);
    this._events.set(event, list);
    return this;
  }

  addListener(event: string | symbol, listener: Listener): this {
    return this.on(event, listener);
  }

  once(event: string | symbol, listener: Listener): this {
    const wrapper: Listener = (...args: unknown[]) => {
      this.off(event, wrapper);
      listener(...args);
    };
    return this.on(event, wrapper);
  }

  off(event: string | symbol, listener: Listener): this {
    const list = this._events.get(event);
    if (!list) return this;
    const idx = list.indexOf(listener);
    if (idx >= 0) list.splice(idx, 1);
    return this;
  }

  removeListener(event: string | symbol, listener: Listener): this {
    return this.off(event, listener);
  }

  removeAllListeners(event?: string | symbol): this {
    if (event === undefined) this._events.clear();
    else this._events.delete(event);
    return this;
  }

  emit(event: string | symbol, ...args: unknown[]): boolean {
    const list = this._events.get(event);
    if (!list || list.length === 0) return false;
    for (const listener of [...list]) {
      listener(...args);
    }
    return true;
  }

  listenerCount(event: string | symbol): number {
    return this._events.get(event)?.length || 0;
  }

  listeners(event: string | symbol): Listener[] {
    return [...(this._events.get(event) || [])];
  }

  eventNames(): Array<string | symbol> {
    return [...this._events.keys()];
  }

  setMaxListeners(_n: number): this {
    return this;
  }

  getMaxListeners(): number {
    return 0;
  }
}

export default { EventEmitter };
