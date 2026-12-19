// 新版桌面前端在会话订阅和组件挂载时使用这些接口，部分 WebKit 仅实现了其中一部分
for (const key of ['dispose', 'asyncDispose']) {
  if (Symbol[key] === undefined) {
    Object.defineProperty(Symbol, key, { value: Symbol.for('Symbol.' + key) });
  }
}

if (typeof globalThis.DisposableStack !== 'function') {
  class DisposableStack {
    #callbacks = [];

    get disposed() {
      return this.#callbacks === null;
    }

    #checkActive() {
      // 内部状态只看私有字段，子类可能覆盖公开的 disposed 访问器
      if (this.#callbacks === null) throw new ReferenceError('DisposableStack is already disposed');
    }

    defer(callback) {
      this.#checkActive();
      if (typeof callback !== 'function') throw new TypeError('Expected a disposal callback');
      this.#callbacks.push(callback);
    }

    adopt(value, callback) {
      this.#checkActive();
      if (typeof callback !== 'function') throw new TypeError('Expected a disposal callback');
      this.#callbacks.push(() => callback(value));
      return value;
    }

    use(value) {
      this.#checkActive();
      if (value == null) return value;
      // 注册时捕获释放方法，调用时保留原对象作为接收者
      const dispose = value[Symbol.dispose];
      if (typeof dispose !== 'function') throw new TypeError('Object is not disposable');
      this.#callbacks.push(() => Reflect.apply(dispose, value, []));
      return value;
    }

    move() {
      this.#checkActive();
      const next = new DisposableStack();
      next.#callbacks = this.#callbacks;
      this.#callbacks = null;
      return next;
    }

    dispose() {
      if (this.#callbacks === null) return;
      const callbacks = this.#callbacks;
      // 先标记为已释放，避免清理回调重入时重复执行
      this.#callbacks = null;
      let failed = false;
      let error;
      while (callbacks.length) {
        const callback = callbacks.pop();
        try {
          callback();
        } catch (cause) {
          error = failed ? suppress(cause, error) : cause;
          failed = true;
        }
      }
      if (failed) throw error;
    }
  }

  function suppress(error, suppressed) {
    if (typeof SuppressedError === 'function') return new SuppressedError(error, suppressed);
    return Object.assign(new Error('An error was suppressed during disposal'), {
      name: 'SuppressedError', error, suppressed
    });
  }

  Object.defineProperty(DisposableStack.prototype, Symbol.dispose, {
    value: DisposableStack.prototype.dispose, configurable: true, writable: true
  });
  Object.defineProperty(DisposableStack.prototype, Symbol.toStringTag, {
    value: 'DisposableStack', configurable: true
  });
  Object.defineProperty(globalThis, 'DisposableStack', {
    value: DisposableStack, configurable: true, writable: true
  });
}
