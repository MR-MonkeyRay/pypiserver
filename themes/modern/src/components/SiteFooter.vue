<script setup>
import { said } from "../lib/say.js";
</script>

<template>
  <footer class="wrap mt-auto flex flex-none flex-wrap justify-between gap-x-5 pt-6 pb-6 font-figure text-sm font-medium text-dim max-md:px-2">
    <slot />
  </footer>
  <p id="say" class="sr-only" role="status">{{ said }}</p>
</template>
