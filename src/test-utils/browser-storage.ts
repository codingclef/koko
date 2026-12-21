// jsdom lacks browser APIs that the photo cache relies on. Load before fake-indexeddb.
import { deserialize, serialize } from 'node:v8'

if (typeof globalThis.structuredClone === 'undefined') {
  globalThis.structuredClone = (<T,>(value: T): T => deserialize(serialize(value))) as typeof structuredClone
}

if (typeof Blob.prototype.arrayBuffer !== 'function') {
  Blob.prototype.arrayBuffer = function arrayBuffer(this: Blob) {
    return new Promise<ArrayBuffer>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(reader.result as ArrayBuffer)
      reader.onerror = () => reject(reader.error)
      reader.readAsArrayBuffer(this)
    })
  }
}
