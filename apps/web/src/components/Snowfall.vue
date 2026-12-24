<template>
  <canvas
    ref="canvasRef"
    data-testid="login-snowfall"
    class="snowfall-canvas"
    aria-hidden="true"
  />
</template>

<script setup>
import { onBeforeUnmount, onMounted, ref } from "vue";

const canvasRef = ref(null);
let frameId = 0;
let flakes = [];
let width = 0;
let height = 0;
let lastTime = 0;

const MAX_FLAKES = 90;

function resize() {
  const canvas = canvasRef.value;
  if (!canvas) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  width = canvas.clientWidth || window.innerWidth;
  height = canvas.clientHeight || window.innerHeight;
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  const ctx = canvas.getContext("2d");
  if (ctx) ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

function spawnFlakes(count) {
  flakes = Array.from({ length: count }, () => ({
    x: Math.random() * width,
    y: Math.random() * height,
    radius: 1.2 + Math.random() * 2.6,
    speed: 18 + Math.random() * 42, // px por segundo
    drift: (Math.random() - 0.5) * 16, // deriva horizontal
    sway: Math.random() * Math.PI * 2,
    swaySpeed: 0.6 + Math.random() * 1.4,
    opacity: 0.35 + Math.random() * 0.6,
  }));
}

function draw(timestamp) {
  const canvas = canvasRef.value;
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const dt = Math.min((timestamp - lastTime) / 1000, 0.1);
  lastTime = timestamp;
  ctx.clearRect(0, 0, width, height);

  for (const flake of flakes) {
    flake.sway += flake.swaySpeed * dt;
    flake.y += flake.speed * dt;
    flake.x += flake.drift * dt + Math.sin(flake.sway) * 0.45;
    if (flake.y > height + flake.radius) {
      flake.y = -flake.radius;
      flake.x = Math.random() * width;
    }
    if (flake.x > width + flake.radius) flake.x = -flake.radius;
    if (flake.x < -flake.radius) flake.x = width + flake.radius;

    ctx.beginPath();
    ctx.fillStyle = `rgba(255, 255, 255, ${flake.opacity.toFixed(2)})`;
    ctx.arc(flake.x, flake.y, flake.radius, 0, Math.PI * 2);
    ctx.fill();
  }

  frameId = requestAnimationFrame(draw);
}

onMounted(() => {
  resize();
  const count = Math.round(
    Math.min(MAX_FLAKES, Math.max(30, width / 14)),
  );
  spawnFlakes(count);
  lastTime = performance.now();
  frameId = requestAnimationFrame(draw);
  window.addEventListener("resize", resize);
});

onBeforeUnmount(() => {
  cancelAnimationFrame(frameId);
  window.removeEventListener("resize", resize);
});
</script>

<style scoped>
.snowfall-canvas {
  @apply pointer-events-none fixed inset-0 h-full w-full;
  z-index: 1;
}
</style>
