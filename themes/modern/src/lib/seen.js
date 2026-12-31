/* v-seen="(visible) => ..." runs when an element comes near the window or
   leaves it. One observer serves every element. */
const watched = new WeakMap();
const observer = new IntersectionObserver((entries) => {
  for (const { target, isIntersecting } of entries) watched.get(target)?.(isIntersecting);
}, { rootMargin: "300px 0px" });

export const vSeen = {
  mounted(element, { value }) {
    watched.set(element, value);
    observer.observe(element);
  },
  updated(element, { value }) {
    watched.set(element, value);
  },
  unmounted(element) {
    observer.unobserve(element);
    watched.get(element)?.(false);
  },
};
