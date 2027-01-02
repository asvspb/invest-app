/**
 * @fileoverview Legislation drawer — UI-текст и форматирование (P1-6/P2-6 ревью).
 * Вся разметка строк и URL-гард в .ts: слепое пятно TS 7 на <script setup>/<template>.
 */

import type { LegalStage } from "@shared/legislation-types";

export const UI_TEXT = {
  staleBadge: "Законы: ревью > 10 дн.",
  trafficButton: "Законы / + Запись",
  sessionHint: "Откройте сессию записи в сайдбаре",
  noEffectiveDate: "дата не известна",
  title: "Законодательный watch",
  filterLabel: "Стадия",
  filterAll: "все стадии",
  titleLabel: "Название законопроекта",
  urlLabel: "Источник (http(s))",
  sectorLabel: "Секторы",
  rulesLabel: "Правила",
  probLabel: "Вероятность (0–1)",
  effLabel: "Дата вступления",
  dateLabel: "Дата стадии",
  impLabel: "Важность",
  unconfLabel: "Дата не подтверждена",
  stageProbLabel: "Вероятность перехода",
  createBtn: "Добавить",
  stageBtn: "Перевести",
  deleteBtn: "Удалить запись",
  reloadBtn: "Обновить",
  closeBtn: "Закрыть",
  loading: "Загрузка…",
  emptyList: "Записей пока нет",
  sourceLink: "источник",
  createdInfo: "Запись добавлена",
  stagedInfo: "Стадия переведена",
  removedInfo: "Запись удалена",
  requestFailed: "не удалось выполнить запрос",
} as const;

export const STAGE_LABELS_RU: Record<LegalStage, string> = {
  introduced: "внесён",
  first_reading: "I чтение",
  second_reading: "II чтение",
  passed: "принят",
  signed: "подписан",
  in_force: "действует",
  rejected: "отклонён",
};

const TITLE_MAX = 40;

/** Обрезка длинных названий для чипов горизонта. */
export const truncateTitle = (title: string): string =>
  title.length > TITLE_MAX ? `${title.slice(0, TITLE_MAX)}…` : title;

/** http(s)-гард для :href (P2-6): непроверенный URL никогда не рендерится ссылкой. */
export const isHttpUrl = (url: string | null | undefined): url is string => {
  if (typeof url !== "string" || url === "") return false;
  try {
    const protocol = new URL(url).protocol;
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
};

/** Вероятность для подписи чипа/списка: null → «—». */
export const probabilityText = (probability: number | null): string =>
  probability === null ? "—" : String(probability);
