export function memoryCaches() {
  const caches = new Map();
  return {
    async open(name) {
      if (!caches.has(name)) {
        const entries = new Map();
        caches.set(name, {
          async match(key) { return entries.get(key)?.clone(); },
          async put(key, response) { entries.set(key, response.clone()); },
          async delete(key) { return entries.delete(key); },
        });
      }
      return caches.get(name);
    },
  };
}
