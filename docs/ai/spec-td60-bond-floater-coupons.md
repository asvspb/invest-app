# ТЗ: TD-60 — «Облигации»: флоатеры (ОФЗ-ПК) без будущих купонов в ISS

> Артефакт архлидера (AI Studio, Gemini) от 16.12.2026, закоммичен как есть.
> Реализовано кодером на HEAD `47b671f` + аппрув-фиксы смока: (а) `pendingSameSecid`
> фиксируется ДО `selectBond` (selectBond мутирует loadedBond до возврата);
> (б) осиротевший дубль-фрагмент в useBondCalculator (второй return + onOpenBondEvent
> внутри validate — слушатели bond:open регистрировались на каждый вызов) удалён;
> (в) валидация вынесена в `src/shared/bond-form-validate.ts`.

Полный текст ТЗ — в оригинале у архлидера (переносить дословно не требуется):
вариант 1 + защита от тихой перезаписи + сохранение NEXTCOUPON; ключевые контракты:
- `canGenerateCoupons(loadedBond, buyDate, sellDate)` — по неизменяемому loadedBond, допуск 7 дн.;
- `generateEstimatedCoupons` — шаг `couponPeriodDays` (91 дн. у ОФЗ-ПК), NEXTCOUPON-факт не затирается;
- `buildBondWarnings` + `BOND_COUPON_UI_TEXT` — в `src/shared/bond-schedule.ts`;
- inline-подтверждение перезаписи в `BondAutoloadBar.vue` (3 кнопки «та же», 2 — «другая»);
- К1–К6 из оригинала; DoD — AGENTS.md §9.
