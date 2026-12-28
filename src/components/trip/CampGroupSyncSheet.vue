<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { X, ArrowRight } from 'lucide-vue-next'
import { useCampGroupSync } from '../../composables/useCampGroupSync'
import { useNotification } from '../../composables/useNotification'
import { useTrips } from '../../composables/useTrips'
import {
  buildSyncActions, localCampsiteName, sourceDays,
  type DuplicateChoice, type SyncLocalTrip, type SyncPlan,
} from '../../utils/campGroupSync'
import { tripRange, weekdayMon0 } from '../../utils/dateRange'
import type { CampGroupTrip } from '../../types/campGroup'

const emit = defineEmits<{ (e: 'close'): void }>()

const { loadPlan, applyActions, owner } = useCampGroupSync()
const { fetchTrips } = useTrips()
const { success } = useNotification()

const plan = ref<SyncPlan | null>(null)
const loading = ref(false)
const saving = ref(false)
const errorText = ref('')
const selected = ref(new Set<string>())
const duplicates = ref<Record<string, DuplicateChoice>>({})

const declined = new Set<string>()

const reload = async () => {
  loading.value = true
  plan.value = null
  try {
    const p = await loadPlan()
    // 新增、有變預設勾選；疑似重複一律不預選，由 Tony 自己決定
    // 重新比對時保留 Tony 取消過的勾選和還沒寫入的選擇
    selected.value = new Set([
      ...p.added.map((x) => x.source.id),
      ...p.changed.filter((x) => x.sure).map((x) => x.key),
    ].filter((k) => !declined.has(k)))
    duplicates.value = Object.fromEntries(p.duplicates.flatMap((d) => {
      const c = duplicates.value[d.source.id]
      const valid = c === 'new' || c === 'skip' || d.candidates.some((x) => x.local.id === c)
      return c !== undefined && valid ? [[d.source.id, c]] : []
    }))
    plan.value = p
  } catch (e) {
    console.error('[CampGroupSyncSheet] load error:', e)
    errorText.value = e instanceof Error && /[\u4e00-\u9fff]/.test(e.message) ? e.message : '讀取失敗，請稍後再試'
  } finally {
    loading.value = false
  }
}
const retry = () => {
  errorText.value = ''
  return reload()
}
onMounted(retry)

const toggle = (id: string) => {
  const next = new Set(selected.value)
  if (next.delete(id)) declined.add(id)
  else {
    next.add(id)
    declined.delete(id)
  }
  selected.value = next
}

// 已被別的團選走的本地行程不能再選
const takenBy = (tripId: number, sourceId: string) =>
  Object.entries(duplicates.value).some(([sid, c]) => sid !== sourceId && c === tripId)

const count = computed(() => {
  if (!plan.value) return 0
  return selected.value.size
    + Object.values(duplicates.value).filter((c) => c !== 'skip').length
})

const apply = async () => {
  if (!plan.value || !count.value || saving.value) return
  saving.value = true
  errorText.value = ''
  try {
    const o = owner()
    const actions = buildSyncActions(plan.value, { selected: selected.value, duplicates: duplicates.value }, o)
    const linked = actions.some((a) => a.kind === 'link')
    const failed = await applyActions(actions)
    const done = actions.length - failed.length
    if (done) {
      success(`已同步 ${done} 筆`)
      if (unmounted) await fetchTrips(o.userId, o.familyId)
      else synced = o
    }
    if (unmounted) return
    if (failed.length) errorText.value = `這幾筆沒有寫入：${failed.join('、')}`
    // 剛連好的行程可能日期或營區不同，重新比對一次讓 Tony 接著決定
    if (!failed.length && !linked) return emit('close')
    await reload()
  } catch (e) {
    console.error('[CampGroupSyncSheet] apply error:', e)
    errorText.value = '寫入時發生問題，請重新讀取後再試'
  } finally {
    saving.value = false
  }
}
// 重新載入行程會讓 App.vue 暫時卸載整頁（連同這個面板），所以等面板關掉才做
let synced: ReturnType<typeof owner> | null = null
// 寫入途中按上一頁離開時，由 apply 寫完後自己重新載入
let unmounted = false
onUnmounted(() => {
  unmounted = true
  if (synced) fetchTrips(synced.userId, synced.familyId)
})
const close = () => {
  if (!saving.value) emit('close')
}

const WEEK = ['一', '二', '三', '四', '五', '六', '日']
const md = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8))}（${WEEK[weekdayMon0(d)]}）`
const span = (start: string, end: string) => `${start.slice(0, 4)}/${md(start)}${end === start ? '' : `–${md(end)}`}`
const sourceSpan = (s: CampGroupTrip) => `${span(s.start_date, s.end_date)}・${sourceDays(s)} 天`
const localSpan = (t: SyncLocalTrip) => {
  const r = tripRange(t.trip_date, t.duration_days)
  return `${span(r.start, r.end)}・${t.duration_days ?? 1} 天`
}
const place = (s: CampGroupTrip) => `${s.campsite.city ?? ''}${s.campsite.district ?? ''}`
const libraryNote = (c: { name: string } | null) => (c ? `連到圖鑑：${c.name}` : '圖鑑沒有對到營區，只記名稱')
</script>

<template>
  <Teleport to="body">
    <div class="fixed inset-0 z-[60] flex items-end justify-center bg-black/40" @click.self="close">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="camp-group-sync-title"
        class="w-full max-w-md max-h-[88vh] bg-white rounded-t-[28px] shadow-xl flex flex-col"
        @keydown.esc="close"
      >
        <div class="w-10 h-1 bg-slate-200 rounded-full mx-auto mt-3 shrink-0"></div>
        <div class="flex items-center justify-between pl-5 pr-3 py-2 shrink-0">
          <h2 id="camp-group-sync-title" class="text-lg font-black text-primary-900">從團露同步行程</h2>
          <button type="button" aria-label="關閉" class="w-11 h-11 flex items-center justify-center text-slate-500" @click="close">
            <X class="w-5 h-5" />
          </button>
        </div>

        <div class="overflow-y-auto flex-1 px-5 pb-4">
          <div v-if="errorText" role="alert" class="mb-3 rounded-2xl bg-red-50 px-4 py-3 text-sm font-semibold text-red-700">
            {{ errorText }}
            <button v-if="!plan && !loading" type="button" class="block min-h-11 font-extrabold underline" @click="retry">重新讀取</button>
          </div>
          <p v-if="loading" role="status" class="py-12 text-center text-sm font-semibold text-slate-500">讀取團露行程中…</p>

          <div v-else-if="plan" class="flex flex-col gap-5">
            <section v-if="plan.duplicates.length">
              <h3 class="text-sm font-extrabold text-primary-900">疑似重複（{{ plan.duplicates.length }}）</h3>
              <p class="mb-1 text-xs font-semibold text-slate-500">這段日期已經有行程，選了才會處理</p>
              <fieldset v-for="d in plan.duplicates" :key="d.source.id" class="border-b border-slate-100 py-3">
                <legend class="sr-only">{{ d.source.title }}</legend>
                <p class="text-[15px] font-extrabold text-primary-900">{{ d.source.campsite.name }}</p>
                <p class="text-xs font-semibold text-slate-500">{{ d.source.title }}・{{ sourceSpan(d.source) }}</p>
                <label v-for="c in d.candidates" :key="c.local.id" class="mt-1 flex min-h-11 items-center gap-3 py-1" :class="{ 'opacity-50': takenBy(c.local.id, d.source.id) }">
                  <input v-model="duplicates[d.source.id]" type="radio" :name="`dup-${d.source.id}`" :value="c.local.id" :disabled="saving || takenBy(c.local.id, d.source.id)" class="h-5 w-5 shrink-0 accent-primary-600" />
                  <span class="text-sm font-bold text-primary-900">
                    連到這筆：{{ localCampsiteName(c.local) }}{{ c.local.status === 'cancelled' ? '（已取消）' : '' }}
                    <span class="block text-xs font-semibold text-slate-500">{{ localSpan(c.local) }}{{ c.sameName ? '' : '・營區名稱不同' }}</span>
                  </span>
                </label>
                <label class="flex min-h-11 items-center gap-3">
                  <input v-model="duplicates[d.source.id]" type="radio" :name="`dup-${d.source.id}`" value="new" :disabled="saving" class="h-5 w-5 shrink-0 accent-primary-600" />
                  <span class="text-sm font-bold text-primary-900">另外新增一筆</span>
                </label>
                <label class="flex min-h-11 items-center gap-3">
                  <input v-model="duplicates[d.source.id]" type="radio" :name="`dup-${d.source.id}`" value="skip" :disabled="saving" class="h-5 w-5 shrink-0 accent-primary-600" />
                  <span class="text-sm font-bold text-primary-900">這次先不處理</span>
                </label>
              </fieldset>
            </section>

            <section v-if="plan.added.length">
              <h3 class="text-sm font-extrabold text-primary-900">新增（{{ plan.added.length }}）</h3>
              <label v-for="a in plan.added" :key="a.source.id" class="flex min-h-11 items-start gap-3 border-b border-slate-100 py-3">
                <input type="checkbox" :checked="selected.has(a.source.id)" :disabled="saving" class="mt-0.5 h-5 w-5 shrink-0 accent-primary-600" @change="toggle(a.source.id)" />
                <span class="min-w-0">
                  <span class="block text-[15px] font-extrabold text-primary-900">{{ a.source.campsite.name }}</span>
                  <span class="block text-xs font-semibold text-slate-500">{{ sourceSpan(a.source) }}{{ place(a.source) ? `・${place(a.source)}` : '' }}</span>
                  <span class="block text-xs font-semibold text-slate-500">{{ libraryNote(a.campsite) }}</span>
                </span>
              </label>
            </section>

            <section v-if="plan.changed.length">
              <h3 class="text-sm font-extrabold text-primary-900">日期或營區有變（{{ plan.changed.length }}）</h3>
              <p class="mb-1 text-xs font-semibold text-slate-500">只更新列出的項目，心得、花費、照片都不會動</p>
              <label v-for="c in plan.changed" :key="c.key" class="flex min-h-11 items-start gap-3 border-b border-slate-100 py-3">
                <input type="checkbox" :checked="selected.has(c.key)" :disabled="saving" class="mt-0.5 h-5 w-5 shrink-0 accent-primary-600" @change="toggle(c.key)" />
                <span class="min-w-0 text-xs font-semibold text-slate-500">
                  <span class="block text-[15px] font-extrabold text-primary-900">{{ localCampsiteName(c.local) }}</span>
                  <span v-if="c.kind === 'date'" class="block">
                    {{ localSpan(c.local) }}
                    <span class="flex items-center gap-1 font-extrabold text-primary-700"><ArrowRight class="h-3.5 w-3.5 shrink-0" aria-label="改成" />{{ sourceSpan(c.source) }}</span>
                  </span>
                  <span v-else class="block">
                    營區：{{ localCampsiteName(c.local) }}
                    <span class="flex items-center gap-1 font-extrabold text-primary-700"><ArrowRight class="h-3.5 w-3.5 shrink-0" aria-label="改成" />{{ c.source.campsite.name }}</span>
                    {{ libraryNote(c.campsite) }}{{ c.sure ? '' : '。可能只是名稱寫法不同，要換再勾' }}
                  </span>
                </span>
              </label>
            </section>

            <section v-if="plan.missing.length">
              <h3 class="text-sm font-extrabold text-primary-900">團露那邊已經沒有（{{ plan.missing.length }}）</h3>
              <p class="mb-1 text-xs font-semibold text-slate-500">可能是取消或沒有參加了。這裡不會刪，要刪請自己到行程裡刪</p>
              <p v-for="t in plan.missing" :key="t.id" class="border-b border-slate-100 py-2 text-sm font-bold text-primary-900">
                {{ localCampsiteName(t) }}<span class="block text-xs font-semibold text-slate-500">{{ localSpan(t) }}</span>
              </p>
            </section>

            <section v-if="plan.unchanged.length">
              <h3 class="text-sm font-extrabold text-primary-900">沒有變化（{{ plan.unchanged.length }}）</h3>
              <p v-for="u in plan.unchanged" :key="u.source.id" class="border-b border-slate-100 py-2 text-sm font-bold text-slate-600">
                {{ localCampsiteName(u.local) }}<span class="block text-xs font-semibold text-slate-500">{{ localSpan(u.local) }}</span>
              </p>
            </section>

            <p
              v-if="!plan.added.length && !plan.changed.length && !plan.duplicates.length && !plan.missing.length && !plan.unchanged.length"
              class="py-12 text-center text-sm font-semibold text-slate-500"
            >團露那邊目前沒有你參加的團</p>
          </div>
        </div>

        <div class="px-5 pt-3 pb-safe border-t border-slate-100 shrink-0">
          <button
            type="button"
            class="w-full min-h-12 rounded-2xl bg-primary-600 text-[15px] font-extrabold text-white active:scale-[0.98] transition-transform disabled:bg-slate-200 disabled:text-slate-500"
            :disabled="!count || saving || loading"
            @click="apply"
          >{{ saving ? '寫入中…' : count ? `確認寫入 ${count} 筆` : '沒有要寫入的' }}</button>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.pb-safe {
  padding-bottom: max(1.25rem, env(safe-area-inset-bottom, 20px));
}
</style>
