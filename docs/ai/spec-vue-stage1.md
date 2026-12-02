# ТЗ — Vue 3, этап 1: каркас без изменения поведения

> Роль: Architect. Дата: 02.12.2026.
> Этап 0 плана (`docs/plan-vue-migration.md`) закрыт: TD-4 (vitest, 37 тестов) и TD-2
> (`addEventListener`, `src/ui/actions.ts`) выполнены 02.12.2026. Это ТЗ на **этап 1**.
> Исполнитель: Coder.

---

## 🏗 Границы этапа (главное)

Этап 1 **добавляет Vue в сборку и монтирует пустой корень**, ничего не переписывая.
Калькуляторы, `src/calculators/*`, `src/ui/actions.ts`, `src/shared/*`, сервер —
**не меняются ни на строку**. Если для сборки требуется правка калькулятора — это
сигнал, что этап спроектирован неверно: остановиться и вернуть вопрос архитектору.

Правило сосуществования до этапа 2:
- `bootstrap()` в `src/main.ts` живёт как есть: `init()`, `initFxMode()`, `initActions()`,
  `initTabs()`, `initTheme()`, `initAdvisor()`.
- Vue монтируется **после** `bootstrap()` в отдельный узел `#vue-root`.
- Ни один Vue-компонент на этапе 1 не читает и не пишет DOM калькуляторов, не вешает
  обработчики на их id и не перехватывает клики. `actions.ts` остаётся единственной
  точкой привязки кнопок.
- Конфликт «кто владеет вкладкой» решается не здесь: на этапе 2 калькулятор
  переключается целиком (форма → компонент, старый DOM-модуль отключается в том же
  коммите). Смешанного владения одной формой не бывает.

---

## 📋 Детальное ТЗ

### 1. Зависимости

1. `pnpm add vue` — runtime-зависимость (попадёт в прод-слой; это ожидаемо).
2. `pnpm add -D @vitejs/plugin-vue` (и `vue-tsc`, если ставится без конфликта с TS 7 —
   см. п. 3). Версии Vite 8 / TypeScript 7 не менять.
3. `package-lock.json` не создавать; `pnpm-lock.yaml` обновится.

### 2. Vite и точка входа

1. `vite.config.ts`: `import vue from "@vitejs/plugin-vue"`, `plugins: [vue()]`.
   Alias `@shared`/`@calc` и proxy не трогать.
2. `src/app/App.vue` — минимальный корень без логики:
   ```vue
   <script setup lang="ts"></script>
   <template><div data-vue-stage="1"></div></template>
   ```
3. `src/app/mount.ts`:
   ```ts
   import { createApp } from "vue";
   import App from "./App.vue";

   export function mountVueApp(): void {
     const el = document.getElementById("vue-root");
     if (!el) throw new Error("[vue] missing #vue-root");
     createApp(App).mount(el);
   }
   ```
4. `src/main.ts`: импорт `mountVueApp` и вызов в `bootstrap()` **последним**.
   Больше ничего в `main.ts` не меняется.
5. `index.html`: в конец `<body>` добавить `<div id="vue-root" hidden></div>`.
   Других правок разметки нет.

### 3. Типы

- Существующие `npm run typecheck` (`tsc --noEmit`) и `typecheck:node` остаются
  обязательными и не должны сломаться: `.vue` они не проверяют, но `mount.ts` — проверяют.
- Если `vue-tsc` совместим с TS 7: добавить `"typecheck:vue": "vue-tsc --noEmit"` и
  включить в DoD. Если не совместим — **не блокировать этап**: зафиксировать в ответе,
  что типы SFC появятся на этапе 2 вместе с логикой, а сейчас SFC проверяется сборкой.
- `@shared`/`@calc` в `.vue` пока не используются.

### 4. Чего не делать

- Не добавлять Pinia, vue-router, state-менеджмент — этап 2+.
- Не переносить табы, тему, модалку, калькуляторы.
- Не менять `src/ui/actions.ts`, `src/calculators/*`, `src/shared/*`, `server/*`.
- Не менять `index.html` сверх одного узла `#vue-root`.
- Не делать корень видимым: на этапе 1 Vue ничего не показывает.
- Не обновлять AGENTS.md (это этап 5; здесь — только отчёт).

---

## ✅ Критерии готовности

1. **Поведение не изменилось** — 7 кейсов TD-2 повторно пройдены в браузере
   (банк 160 000 ₽; розница 350 000 ₽; валюта −6 061 ₽ и «↻» ЦБ/MOEX; металлы
   −5 600 ₽ и «↻»; советник «↻» = 14; двойной клик без удвоения; консоль 0 ошибок).
2. **Vue смонтирован**: в консоли
   `!!document.getElementById("vue-root").__vue_app__` → `true`.
3. `npm test` — 37/37 без изменений (тесты не трогались).
4. `npm run typecheck`, `npm run typecheck:node` — exit 0.
5. `npm run build` — успешно; в `dist/index.html` есть `#vue-root`; бандл собирается.
6. `docker build .` — успешно, `GET /` → 200 (Vue в прод-слое, lock изменился).
7. Размер бандла зафиксирован в ответе (JS до/после, gzip) — для контроля, без порога.
8. `git diff --stat` не содержит `src/calculators/*`, `src/shared/*`, `server/*`.

## ⚠️ Риски

- **Вес бандла**: Vue runtime добавит ~30–40 КБ gzip; на этапе 1 это осознанная плата.
- **`vue-tsc` × TS 7**: совместимость неизвестна; fallback описан в п. 3.
- **Docker**: devDependency `@vitejs/plugin-vue` не должен попасть в runtime-слой;
  проверить `node -e "require.resolve('@vitejs/plugin-vue')"` в образе → ошибка.
- **HMR**: проверить, что dev-сервер после правки `App.vue` перезагружается без
  ошибок и не дублирует монтирование.

## Что не входит

- Переписывание хотя бы одного калькулятора (этап 2).
- Pinia/роутер (этапы 2–4).
- Обновление AGENTS.md §2/§4/§11 (этап 5).
