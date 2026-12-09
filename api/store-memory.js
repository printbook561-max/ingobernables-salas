// Almacén clave-valor en memoria, con volcado opcional a un archivo JSON (solo desarrollo local).
// La API solo usa get/put/del/list(prefijo), así que en producción se cambia por
// DynamoDB (tabla única, pk = clave) o D1 sin tocar la lógica.

import { readFileSync, writeFileSync, existsSync } from "node:fs";

export class MemoryStore {
  constructor(file) {
    this.file = file;
    this.data = new Map();
    if (file && existsSync(file)) {
      for (const [k, v] of Object.entries(JSON.parse(readFileSync(file, "utf8")))) this.data.set(k, v);
    }
  }

  #now() { return Math.floor(Date.now() / 1000); }

  #alive(entry) { return entry && (!entry.exp || entry.exp > this.#now()); }

  #save() {
    if (!this.file) return;
    writeFileSync(this.file, JSON.stringify(Object.fromEntries(this.data), null, 1));
  }

  async get(key) {
    const e = this.data.get(key);
    if (!this.#alive(e)) return null;
    return structuredClone(e.v);
  }

  /** ttlSeconds: el registro desaparece solo (en DynamoDB, atributo TTL). */
  async put(key, value, { ttlSeconds } = {}) {
    this.data.set(key, { v: structuredClone(value), exp: ttlSeconds ? this.#now() + ttlSeconds : undefined });
    this.#save();
  }

  /** Escribe solo si la clave no existe. Devuelve false si ya existía (para usos únicos). */
  async putIfAbsent(key, value, opts) {
    if (await this.get(key)) return false;
    await this.put(key, value, opts);
    return true;
  }

  async del(key) {
    this.data.delete(key);
    this.#save();
  }

  async list(prefix) {
    const out = [];
    for (const [k, e] of this.data) if (k.startsWith(prefix) && this.#alive(e)) out.push({ key: k, value: structuredClone(e.v) });
    return out.sort((a, b) => a.key.localeCompare(b.key));
  }
}
