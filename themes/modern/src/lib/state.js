let currentEffect = null;

export function ref(initial) {
  const subs = new Set();
  let val = initial;
  return {
    get value() {
      if (currentEffect) subs.add(currentEffect);
      return val;
    },
    set value(next) {
      if (!Object.is(val, next)) {
        val = next;
        for (const fn of [...subs]) fn();
      }
    },
  };
}

export const shallowRef = ref;

export function markRaw(obj) {
  return obj;
}

export function reactive(target) {
  const subs = new Set();
  const notify = () => {
    for (const fn of [...subs]) fn();
  };
  if (target instanceof Map) {
    return new Proxy(target, {
      get(map, prop) {
        if (prop === "size") {
          if (currentEffect) subs.add(currentEffect);
          return map.size;
        }
        const value = Reflect.get(map, prop, map);
        if (typeof value !== "function") return value;
        if (prop === "get" || prop === "has" || prop === "keys" || prop === "values" || prop === "entries" || prop === Symbol.iterator) {
          return (...args) => {
            if (currentEffect) subs.add(currentEffect);
            return value.apply(map, args);
          };
        }
        if (prop === "set" || prop === "delete" || prop === "clear") {
          return (...args) => {
            const res = value.apply(map, args);
            notify();
            return res;
          };
        }
        return value.bind(map);
      },
    });
  }
  return new Proxy(target, {
    get(obj, prop, receiver) {
      if (currentEffect) subs.add(currentEffect);
      return Reflect.get(obj, prop, receiver);
    },
    set(obj, prop, value, receiver) {
      const prev = obj[prop];
      const ok = Reflect.set(obj, prop, value, receiver);
      if (!Object.is(prev, value)) notify();
      return ok;
    },
  });
}

export const shallowReactive = reactive;

export function watchEffect(fn) {
  const runner = () => {
    const prev = currentEffect;
    currentEffect = runner;
    try {
      fn();
    } finally {
      currentEffect = prev;
    }
  };
  runner();
  return runner;
}
