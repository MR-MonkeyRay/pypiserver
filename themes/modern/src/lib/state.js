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
