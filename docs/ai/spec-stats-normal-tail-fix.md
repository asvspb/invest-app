# ТЗ: Фикс нормального хвоста `normalTwoSidedP` / `normalCdf` + P2-хвосты G1

- **Статус:** Готово к реализации (микро-ТЗ на 1 коммит; блокер до проектирования Этапа G2)
- **Роль-автор:** Principal Architect & TechLead *(текст выдан в чате архлидером после приёмки G1; зафиксировано в репозитории локально)*
- **Дата:** 2026-12-31
- **База:** `67678ef` (`origin/master`)
- **Связанные документы:** `AGENTS.md`, `docs/ai/spec-gli-stage1.md`, `docs/ai/ARCHLEAD-MEMORY.md`, `docs/tech-debt.md`

## 0. Проблема (подтверждена численно)

`normalTwoSidedP` (`src/shared/rmli-stats.ts:55`) и `normalCdf` (`src/shared/rmli-incremental.ts:115`) используют полином Abramowitz–Stegun **26.2.18** (не 7.1.26), который аппроксимирует двусторонний нормальный хвост `erfc(z/√2)` **напрямую по `z`**, но делят аргумент на `√2`. В результате вычисляется `Φ(z/√2)` / `2Φ(−|z|/√2)` вместо `Φ(z)` / `2Φ(−|z|)`.

Искажение p-value: z = 1.5 → 0.2893 вместо 0.1336 (2.17×); z = 1.96 → 0.1658 вместо 0.0500 (3.34×); z = 2.576 → 0.0681 вместо 0.0100 (6.59×); z = 3.0 → 0.0337 вместо 0.0027 (10.66×).

**Blast radius:** `dmPValueOneSided → byFdrQ → beatsGoldAr` в GLI (`src/shared/gli-bench.ts:166`); `pOneSided → byQ → admitted` в RMLI `--incremental` (`src/shared/rmli-incremental.ts:204`); `hacPValue` в `computeHacRegressionStat` (`src/shared/rmli-stats.ts:147`). Существующие тесты (`rmli-core.test.ts`, `rmli-incremental.test.ts`) багнутые числа не пиннят.

## 1. Требования

1. **Единый SSOT в `src/shared/rmli-stats.ts`:** `normalCdf(z)` и `normalTwoSidedP(z)` на точной A&S 7.1.26 (`erfc`-форма: `x = |z|/√2`, `t = 1/(1 + p·x)`, `p = 0.3275911`, `a1..a5 = 0.254829592, −0.284496736, 1.421413741, −1.453152027, 1.061405429`, `erfc(x) ≈ (a1 t + a2 t² + a3 t³ + a4 t⁴ + a5 t⁵)·e^{−x²}`, погрешность ≤ 1.5e-7):
   - `normalCdf(z) = z >= 0 ? 1 − 0.5·erfc(|z|/√2) : 0.5·erfc(|z|/√2)`;
   - `normalTwoSidedP(z) = min(1, max(0, erfc(|z|/√2)))`;
   - симметрия `normalCdf(−z) + normalCdf(z) = 1`, края (`0 → 0.5`, `±∞`), `0` `NaN`.
   - Экспортировать `normalCdf` из `rmli-stats.ts`.
2. **Перевод потребителей (без дублей):**
   - `src/shared/rmli-incremental.ts`: убрать локальный `normalCdf`, импортировать из `./rmli-stats` (или `./rmli-stats` → реэкспорт, как принято в проекте); `pOneSided`/`byQ` продолжают использовать его;
   - `src/shared/gli-factors.ts:212` (`computeBigMoveProbability`): перевести на хелпер `normalTwoSidedP` / `erfc` из SSOT; убрать неверный комментарий про `erfc(|z|)` (тождество `P(|Z|>z) = 2Φ(−z) = erfc(z/√2)`);
   - `normalTwoSidedP` не должен остаться в единственном экземпляре в двух файлах.
3. **Golden-кейсы `RM-T41`** (численные, от первого принципа, допуск ±1e-4):
   - `normalCdf(0) = 0.5`; `normalCdf(1.5) = 0.9332`; `normalCdf(-1.5) = 0.0668`; `normalCdf(-1.96) = 0.0250`;
   - `normalTwoSidedP(1.5) = 0.1336`; `(1.96) = 0.0500`; `(2.576) = 0.0100`; `(3.0) = 0.0027`;
   - симметрия `normalCdf(-z) + normalCdf(z) = 1` на нескольких z;
   - `computeBigMoveProbability(0.2, 0.2, 5) ≈ 0.1336` (значение не изменилось — уже было верным, меняется реализация).
4. **Влияние на существующие тесты:** проверить места, где пиннятся p/BY/hacPValue (`rmli-core.test.ts`, `rmli-incremental.test.ts`, `gli-routes.test.ts`, `gli-core.test.ts`); сдвинувшиеся эталоны обновить осознанно (старые — следствие бага), без подгонки. RMLI/GLI golden-выходы пересчитать при необходимости.
5. **P2-хвосты G1 в тот же коммит:**
   - поправить docstring над `evaluateGoldChannelHurdles` (`src/shared/gli-bench.ts:245` — сейчас висит чужой «Семейная поправка BY-FDR…»);
   - добавить тест `fridayOfIsoWeek` на сб/вс (`server/gli-fred-cftc.ts:62-70`).
6. **DoD:** `pnpm typecheck`, `pnpm typecheck:node`, `pnpm test` (все зелёные), `pnpm build`, `pnpm docs:check`; grep запретов `as any|@ts-ignore|@ts-expect-error` → 0; файлы `< 300` строк, функции `< 80` строк; anti-scope (`server/server.ts`, все `.vue`/`.css`, `rmli-view-model.ts`, `rmli-calibration.ts`, `rmli-dataset.ts`, `rmli-models.test.ts`) — `+0` строк; `TD-77` не заводить (баг закрывается тем же коммитом). Сообщение коммита: `fix(stats): точный нормальный хвост (A&S 7.1.26) в normalCdf/normalTwoSidedP + P2-хвосты G1`.
7. **Вне scope:** живой `POST /api/gli/sync-vintages {"full": true}` и перегенерация `gli-research-report.ts` / RMLI `--incremental` — делает владелец после коммита; Этап G2 проектируется после этих прогонов.
