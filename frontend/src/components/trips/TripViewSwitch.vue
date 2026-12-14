<template>
  <nav class="trip-view-switch" aria-label="旅行视图">
    <RouterLink :to="{ name: 'Trips', params: { slug: mapSlug || '' }, query: { day: mapDay || undefined } }" :aria-current="calendar ? undefined : 'page'">
      <MapLocation aria-hidden="true" /> 地图
    </RouterLink>
    <RouterLink :to="{ name: 'Trips', params: { slug: '' }, query: { view: 'calendar', date: date || undefined } }" :aria-current="calendar ? 'page' : undefined">
      <Calendar aria-hidden="true" /> 日历
    </RouterLink>
  </nav>
</template>

<script setup>
import { Calendar, MapLocation } from '@element-plus/icons-vue'

defineProps({ calendar: Boolean, date: String, mapSlug: String, mapDay: String })
</script>

<style scoped>
.trip-view-switch {
  display: inline-flex;
  align-items: center;
  min-height: var(--trip-control-size);
  gap: .125rem;
  padding: .1875rem;
  border-radius: 999px;
  color: var(--trip-muted);
  background: var(--trip-paper);
  box-shadow: var(--trip-control-shadow);
  white-space: nowrap;
}

.trip-view-switch a {
  position: relative;
  display: flex;
  min-height: calc(var(--trip-control-size) - .375rem);
  align-items: center;
  justify-content: center;
  gap: .25rem;
  padding: .125rem .5rem;
  border-radius: 999px;
  color: inherit;
  font-size: .75rem;
  font-weight: 550;
}

.trip-view-switch a:is(:hover, :focus-visible, [aria-current='page']) {
  color: var(--trip-blue);
  background: var(--trip-soft);
}

.trip-view-switch a[aria-current='page'] { font-weight: 675; }
.trip-view-switch svg { width: .875rem; height: .875rem; }

@media (max-width: 390px) {
  .trip-view-switch a { padding-inline: .4375rem; }
}

@media (pointer: coarse) {
  .trip-view-switch a::before { position: absolute; inset: -.5rem 0; content: ''; }
}
</style>
