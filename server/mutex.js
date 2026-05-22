/**
 * Simple mutex for serializing async file operations.
 * Prevents concurrent writes from corrupting JSON data files.
 */
class Mutex {
  constructor() {
    this._queue = [];
    this._locked = false;
  }

  acquire() {
    return new Promise((resolve) => {
      if (!this._locked) {
        this._locked = true;
        resolve();
        return;
      }
      this._queue.push(resolve);
    });
  }

  release() {
    if (this._queue.length > 0) {
      const next = this._queue.shift();
      next();
    } else {
      this._locked = false;
    }
  }

  /**
   * Run an async function with the mutex held.
   * @param {Function} fn
   * @returns {Promise<*>}
   */
  async runExclusive(fn) {
    await this.acquire();
    try {
      return await fn();
    } finally {
      this.release();
    }
  }
}

module.exports = { Mutex };
