# ТЗ — TD-2: убрать inline `onclick`, удалить `window`-реестр

> Роль: Architect (`docs/ai/architect.md`). Дата: 02.12.2026.
> Статус: проект. Блокер Vue-миграции (TD-11) снят после TD-4, это следующий шаг.
> Исполнитель: Coder (`docs/ai/coder.md`).

---

## 🏗 Архитектурный разбор & Blast Radius

**Проблема.** В `index.html` — 13 inline-обработчиков `onclick="…"`, которые работают
только потому, что `src/main.ts` публикует 12 функций в `window` (`declare global` +
присваивания). Это осознанный компромисс миграции на Vite+TS (AGENTS.md §11), но он
мешает Vue-миграции: глобальный реестр — скрытая связь разметки и модулей, которую
не видно ни в типах, ни в импортах.

**Blast radius:**
- `index.html` — 13 `onclick` удалить; 8 кнопкам расчёта/очистки **добавить id**
  (сейчас без id: bank/retail/currency/metals × «Рассчитать»/«Очистить»).
- `src/ui/actions.ts` — **новый файл**, одна точка привязки (`initActions`).
- `src/main.ts` — удалить `declare global`, 12 присваиваний `window.*` и 12 импортов
  функций, нужных только реестру; добавить `initActions()` в обе ветки инициализации.
- Модули калькуляторов (`bank`, `retail`, `currency`, `metals`, `fx-compare`, `cbr`) —
  **не меняются**: функции уже экспортированы.
- `AGENTS.md` §8/§11 — после зелёной проверки (SSOT, по слову владельца).

**Решение.** Не разносить привязку по калькуляторам (6 новых `init*`), а собрать в
`src/ui/actions.ts` по образцу существующих `ui/tabs.ts` и `ui/theme.ts`: одна карта
`id → handler`, один `addEventListener` на кнопку, защита от повторной привязки.
Диф минимальный, точка входа одна, и при удалении Vue-слоя этот файл просто исчезнет.

---

## 📋 Детальное ТЗ

### 1. `index.html`

1. Удалить все 13 атрибутов `onclick="…"` (функции в атрибутах не оставлять).
2. Добавить id восьми кнопкам, у которых их нет:
   - `bank-calculate`, `bank-clear`;
   - `retail-calculate`, `retail-clear`;
   - `currency-calculate`, `currency-clear`;
   - `metal-calculate`, `metal-clear`.
   Имена — kebab-case, префикс модуля; другие id не трогать.
3. Существующие id кнопок сохранить: `fetch-cbr-rate`, `fetch-cbr-rates-btn`,
   `fx-fetch-rate`, `metal-fetch-btn`, `adv-fetch-rate`.

### 2. `src/ui/actions.ts`

```ts
// Карта id → обработчик. Один addEventListener на кнопку, без window-реестра.
const ACTIONS: ReadonlyArray<readonly [string, () => void]> = [
  ["fetch-cbr-rate", fetchCbrRate],
  ["adv-fetch-rate", fetchCbrRate],
  ["bank-calculate", calculateBankProfit],
  ["bank-clear", clearBankForm],
  // … retail, currency (+ fetch-cbr-rates-btn), fx-fetch-rate, metals
];

let bound = false;

export function initActions(): void {
  if (bound) return;   // повторная инициализация не должна вешать дубли
  bound = true;
  for (const [id, handler] of ACTIONS) {
    document.getElementById(id)?.addEventListener("click", handler);
  }
}
```

Требования:
- `getElementById` с `?.` — модуль не должен падать, если кнопки нет (в отличие от
  `byId` в калькуляторах, здесь не контракт расчёта).
- Никаких inline-замыканий на DOM-значения: обработчики читают DOM в момент клика
  (как сейчас).
- Файл < 120 строк; новых зависимостей нет.

### 3. `src/main.ts`

1. Удалить `declare global` и 12 присваиваний `window.*`.
2. Удалить импорты функций, оставшиеся неиспользуемыми; импорт `initActions` добавить.
3. `initActions()` вызывать в **обеих** ветках (`DOMContentLoaded` и `readyState !== "loading"`),
   порядок: после `init()` — чтобы дефолты полей уже стояли.
4. Импорты `./calculators/*` для побочных эффектов: проверить, есть ли они; если модули
   экспортируют только функции — оставить или убрать, но не ломать инициализацию.

### 4. Проверка отсутствия связей

- `grep -n "onclick=" index.html` → 0.
- `grep -rn "window\.\(calculate\|clear\|fetch\)" src/ index.html` → 0.
- `grep -rn "declare global" src/` → 0.

---

## ✅ Ручные кейсы (в браузере, dev и прод-сборка)

Проверяется **поведение кнопок**, а не только отсутствие ошибок:

1. **Банк:** «Рассчитать» → те же числа, что до правки; «Очистить» → нули и снятый чекбокс;
   «↻» → ключевая ставка подставляется.
2. **Розница:** «Рассчитать» / «Очистить» — результат меняется и сбрасывается.
3. **Валюта:** «↻ ЦБ» → курс и дата; «Рассчитать» (режим сделки) → −6 061 ₽ на 82.5/77.5;
   «↻ MOEX» в режиме сравнения → цена биржи; «Очистить» → сброс, включая fx-поля.
4. **Металлы:** «↻» → цена ЦБ и дата; «Рассчитать» Au 100 000 / 12 500 / 11 800 → −5 600 ₽;
   «Очистить» → сброс.
5. **Советник:** «↻» у ключевой ставки → 14 %; расчёт советника не затронут.
6. **Повторное нажатие** «Рассчитать» дважды подряд не даёт двойного эффекта
   (одна привязка).
7. **Консоль** — 0 ошибок на всех вкладках; табы и тема работают.

---

## Definition of Done

- [ ] `grep -n "onclick=" index.html` → 0
- [ ] `grep -rn "declare global\|window\.calculate\|window\.clear\|window\.fetch" src/` → 0
- [ ] `npm run typecheck` и `npm run typecheck:node` — exit 0
- [ ] `npm test` — 37 тестов зелёные (тесты shared не должны сломаться)
- [ ] `npm run build`; `npm start`; кейсы 1–7 пройдены, числа в ответе
- [ ] `docker build .` — успешно (HTML менялся, проверяем, что прод-раздача цела)
- [ ] id-контракт: все 13 кнопок имеют id и привязаны в `ACTIONS` (список в ответе)
- [ ] `src/ui/actions.ts` < 120 строк, новых зависимостей нет

## После внедрения (SSOT, по слову владельца)

- `AGENTS.md` §8: пункт «`onclick="..."` → `addEventListener`» перевести в закрытые.
- `AGENTS.md` §11: убрать/переписать заметку «onclick-контракт сохранён через window-реестр».
- `docs/tech-debt.md`: TD-2 → «Закрыто» с номером коммита; в TD-11 убрать второй блокер.

## Что не входит

- Переделка разметки на шаблоны, Vue, компоненты.
- Замена `oninput`/`onchange` в HTML, если такие найдутся (этот диф — только `click`).
- Тесты DOM (TD-4 сознательно покрывает только `src/shared/*`).
