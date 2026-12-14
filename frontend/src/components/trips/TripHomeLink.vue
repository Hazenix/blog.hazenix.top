<template>
  <a href="/home" class="trip-home-link" aria-label="返回 Hazenix 博客" title="返回博客">
    <img src="/avatar.webp" alt="" width="24" height="24" />
    <span>Hazenix</span>
  </a>
</template>

<style scoped>
.trip-home-link {
  position: relative;
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: .375rem;
  min-height: var(--trip-control-size);
  padding: .25rem .6875rem .25rem .25rem;
  border-radius: 999px;
  color: var(--trip-ink);
  background: var(--trip-paper);
  box-shadow: var(--trip-control-shadow);
  font-size: .8125rem;
  font-weight: 650;
}

.trip-home-link img { flex: none; border-radius: 50%; object-fit: cover; }
.trip-home-link:hover { color: var(--trip-blue); }

@media (pointer: coarse) {
  .trip-home-link::before { position: absolute; inset: -.3125rem 0; content: ''; }
}
</style>
