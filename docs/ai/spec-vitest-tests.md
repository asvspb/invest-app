# ТЗ — тест-раннер vitest для расчётного ядра (TD-4)

> Роль: Architect (`docs/ai/architect.md`). Дата: 02.12.2026.
> Статус: проект, согласован с владельцем (TD-4 — блокер миграции на Vue).
> Исполнитель: Coder (`docs/ai/coder.md`).

---

## 🏗 Архитектурный разбор & Blast Radius

**Проблема.** В репозитории нет тест-раннера: `npm test` — заглушка с exit 1.
Расчётное ядро (`tax`, `asset`, `fx-channels`, `retail-tax`, `advisor-*`) правилось
несколько раз, в том числе по ошибкам, найденным на ревью (формула break-even в ТЗ
была неверной; база налога между годами; таблица ставок). Каждая правка проверялась
только глазами и ручными кейсами в браузере.

**Blast radius:**
- `package.json` — vitest в devDependencies, замена скрипта `test`, новый `test:watch`.
- `pnpm-lock.yaml` — изменится (установка); `Dockerfile` не меняется, но прод-сборку
  нужно перепроверить: runtime `--prod` не должен тянуть vitest.
- `vitest.config.ts` — новый файл (alias `@shared`, environment node).
- `src/shared/__tests__/*.test.ts` — новые файлы, 4–5 штук.
- `src/shared/*.ts` — **код не меняется**. Если тест выявил дефект — это отдельная
  задача, а не «поправить код, чтобы тест прошёл».
- `AGENTS.md` §5/§9 — обновление после зелёного прогона (SSOT, по слову владельца).

**Решение.** vitest, environment `node`, только чистые функции `src/shared/*`.
DOM-модули (`calculators/*`) не тестируются — это следующий этап после Vue,
здесь они вне области. Никакого coverage, CI и e2e.

---

## 📋 Детальное ТЗ

### 1. Установка и конфигурация

1. `pnpm add -D vitest` — версия, совместимая с Vite 8 (ставится последняя
   поддерживаемая; Vite и TypeScript не обновлять).
2. `vitest.config.ts` в корне:
   ```ts
   import { fileURLToPath } from "node:url";
   import { defineConfig } from "vitest/config";

   export default defineConfig({
     resolve: {
       alias: { "@shared": fileURLToPath(new URL("./src/shared", import.meta.url)) },
     },
     test: { environment: "node", include: ["src/**/*.test.ts"] },
   });
   ```
3. `package.json`: `"test": "vitest run"`, `"test:watch": "vitest"`.
   Заглушка `echo "Error: no test specified" && exit 1` удаляется.
4. Тесты импортируют `describe/it/expect` **явно** из `"vitest"` — глобалы не включаем,
   `tsconfig.json` не меняем (strict остаётся главным статическим шлюзом).

### 2. Область и файлы

| Файл тестов | Что покрывает | Обязательные кейсы |
|---|---|---|
| `tax.test.ts` | `applyProgressiveTax`, `calculateTax` | границы 2.4 млн; нулевая/отрицательная база; несколько лет; ставка 0 |
| `asset.test.ts` | `calculatePropertyTax`, `calculateAssetRoundTrip` | 3 года ровно/на день меньше; документы/вычет 250 000; убыток; спреды при `refPrice=0` |
| `fx-channels.test.ts` | `compareFxChannels` | К1–К3 из `spec-fx-bank-vs-exchange.md`; `equal`; `savingsRub` |
| `retail-tax.test.ts` | `calculateRetailTax` | НПД 4/6 %, УСН 6 %, УСН-ДР 15 % и минимальный 1 %, ОСНО, убыток |
| `advisor.test.ts` | `evaluateStopBinding`, `analyzeYieldCeiling` | синтетические сценарии; порог `|стоп| − 2`; плечо ×1.4 |

Правила: один `describe` на функцию; каждый тест — один инвариант; никаких
внешних файлов, сети и `Date.now()`; каждый файл < 300 строк.

### 3. Эталонные значения (проверены вручную, не подгонять под код)

**tax.ts** (ставки 2026: 13 % до 2.4 млн, 15 % выше):
- `applyProgressiveTax(1_000_000)` = 130 000; `(2_400_000)` = 312 000;
  `(3_400_000)` = 462 000; `(0)` = 0; `(-5)` = 0.
- `calculateTax([1_400_000], 0, 16)`: необлагаемый = 160 000 → налог 161 200.
- `calculateTax([100_000], 0, 16)` = 0.
- `calculateTax([500_000, 500_000], 0, 16)` = 44 200 × 2 = 88 400.
- `calculateTax([1_000_000], 0, 0)` = 130 000 (порог нулевой).

**asset.ts**:
- `calculatePropertyTax(1_500_000, 1_000_000, true, 1095)` → exempt, налог 0; `1094` → не exempt.
- `(1_500_000, 1_000_000, true, 100)` → база 500 000, налог 65 000.
- `(300_000, 0, false, 100)` → база 50 000, налог 6 500; `(200_000, 0, false, 100)` → 0.
- `(800_000, 1_000_000, true, 100)` → 0 (убыток).
- `calculateAssetRoundTrip`: 100 000 ₽, buy 82.5, sell 77.5, ref 0 → units 1 212.1212,
  proceeds 93 939.39, profit −6 060.61, все спреды 0.
- с ref 83.39 и ценами банка 84.2239 / 82.5561 → спреды 0.8339 / 0.8339,
  маржа 1.0 % / 1.0 %, суммарно 2.0 %.

**fx-channels.ts** (фиксированные цены):
- К1: P 83.39, s 2, c 0.05 → банк buy 84.2239, sell 82.5561, cost 1.9802 %,
  BE 85.0746 (+2.0202 %).
- К2: биржа buy 83.4317, sell 83.3483, cost 0.1000 %, BE 83.4734 (+0.1001 %);
  `better = "exchange"`, `savingsRub ≈ 1 880.25`.
- К3: CNY 12.4205, s 3 → банк cost ≈ 2.9557 %, BE 12.7988 (+3.0457 %).
- `s = 0.1, c = 0.05` → `better = "equal"`, `savingsRub = 0`.

**retail-tax.ts**:
- НПД: 100 000 физлицо → 4 000; юрлицо → 6 000.
- УСН 6 %: 1 000 000 → 60 000.
- УСН-ДР: прибыль 100 000 → 15 000; убыток при выручке 1 млн → 10 000 (минимальный 1 %).
- ОСНО: база 1 млн → 130 000; 3 млн → 402 000.

**advisor-***: синтетические `StressScenarioResult` (две просадки −8 % и −14 %,
`stopPercent = −12.5`) → порог −10.5, `excess = 3.5`, `cutPoints = ceil(3.5 / sensitivity)`;
случай −9 % → `excess = 0`, обрезки нет. `analyzeYieldCeiling(…, worst −14)` →
`leverageWorstStressPercent = −19.6`.

### 4. Ограничения

- Код `src/shared/*` не менять. Расхождение теста с кодом = находка, оформить
  отдельной задачей с ручным кейсом (AGENTS.md §6.7, §9).
- Никаких снапшотов, фейковых таймеров и моков — функции чистые.
- Не тестировать константы «сами по себе» (кроме одной проверки версии налоговых
  правил: тест на `applyProgressiveTax` явно помечен «шкала 2026» — при переходе
  на 2027 он должен упасть осознанно, а не «просто обновиться»).
- `shortcut:` не добавлять; при необходимости — §6.8.

---

## Definition of Done

- [ ] `npm test` (vitest run) — все тесты зелёные, вывод с числом тестов
- [ ] `npm run typecheck` и `npm run typecheck:node` — exit 0 (тесты типизированы)
- [ ] `npm run build` — успешно
- [ ] `docker build .` — успешно; runtime-образ не содержит vitest
      (проверить `docker run … node -e "require.resolve('vitest')"` → ошибка)
- [ ] `grep -rn "as any\|@ts-ignore" src/` → 0
- [ ] каждый файл тестов < 300 строк; внешних зависимостей нет
- [ ] `package-lock.json` не создан, Vite/TypeScript не обновлены
- [ ] зафиксировано, какие дефекты (если есть) тесты нашли — списком в ответе

## После внедрения (SSOT, по слову владельца)

- `AGENTS.md` §5: строку «`npm test` = fail-stub, не запускай» заменить на реальную
  команду; §9: добавить `npm test` в Definition of Done.
- TD-4 в `docs/tech-debt.md` → раздел «Закрыто» с номером коммита; в TD-11 снять
  статус «блокер».

## Что не входит

- Coverage, CI (`.github/`), e2e, тесты DOM-калькуляторов.
- Тесты сервера (`/api/*`) — отдельная задача после стабилизации прокси.
- Vue-миграция — после TD-4, отдельным планом.
