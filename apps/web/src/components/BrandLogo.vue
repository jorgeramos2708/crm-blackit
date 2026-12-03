<template>
  <span
    class="brand-lockup"
    :class="[
      { 'brand-logo-animated': animated },
      { 'brand-lockup-transparent': transparent },
    ]"
    role="img"
    :aria-label="alt"
  >
    <svg viewBox="0 0 720 213" aria-hidden="true">
      <defs>
        <clipPath :id="clipId">
          <rect x="525" y="0" width="195" height="213" />
        </clipPath>
      </defs>
      <image
        v-if="transparent && defaultMark"
        class="brand-mark-light"
        :href="transparentMarkSrc"
        x="0"
        y="0"
        width="501"
        height="213"
        preserveAspectRatio="xMidYMid meet"
      />
      <image
        v-if="!transparent || !defaultMark"
        :href="markSrc"
        x="0"
        y="0"
        width="501"
        height="213"
        preserveAspectRatio="xMidYMid meet"
      />
      <rect
        x="514"
        y="46"
        width="5"
        height="121"
        :fill="detailColor"
      />
      <g :clip-path="`url(#${clipId})`">
        <text
          :class="{ 'brand-crm-letters': animated }"
          x="622.5"
          y="106.5"
          :fill="detailColor"
          font-family="Arial, Helvetica, sans-serif"
          font-size="72"
          font-weight="900"
          text-anchor="middle"
          dominant-baseline="central"
        >CRM</text>
      </g>
    </svg>
  </span>
</template>

<script setup>
import { computed } from "vue";

const props = defineProps({
  src: { type: String, default: "/blackit-logo.png" },
  alt: { type: String, default: "BLACKit! | CRM" },
  animated: { type: Boolean, default: true },
  transparent: { type: Boolean, default: false },
  darkBackground: { type: Boolean, default: false },
});

let sequence = 0;
const instance = ++sequence;
const clipId = `brand-crm-window-${instance}-${Math.random().toString(36).slice(2, 8)}`;
const defaultMark = computed(() => props.src === "/blackit-logo.png");
const markSrc = computed(() =>
  defaultMark.value ? "/blackit-mark.svg?v=9" : props.src,
);
const transparentMarkSrc = computed(() => {
  if (!defaultMark.value) return props.src;
  return props.darkBackground
    ? "/blackit-mark-transparent.svg?v=9"
    : "/blackit-mark-transparent-ink.svg?v=9";
});
const detailColor = computed(() =>
  props.transparent && !props.darkBackground
    ? "#0f172a"
    : "#ffffff",
);

</script>
