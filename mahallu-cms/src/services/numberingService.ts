import api from './api';

/** When a number series starts again from 1. */
export type NumberReset = 'never' | 'yearly' | 'financial_year';
export type NumberingGroup = 'receipts' | 'vouchers' | 'certificates' | 'records';

/** One auto-numbered series (receipts, vouchers, certificates, ids) and the format the Mahallu uses for it. */
export interface NumberSeries {
  id: string;
  label: string;
  group: NumberingGroup;
  hint: string;
  defaultPattern: string;
  defaultReset: NumberReset;
  /** Certificates: the pattern must contain {CODE}. */
  requiresCode: boolean;
  /** Whether "/" may appear in the number (not in certificates: they go in a link). */
  allowSlash: boolean;
  pattern: string;
  reset: NumberReset;
  /** False while the series uses its default format. */
  custom: boolean;
  /** The running number the next one will most likely use. */
  next: number;
  nextFormatted: string;
}

export interface NumberingOverview {
  /** The Mahallu code as {CODE} writes it. */
  code: string;
  series: NumberSeries[];
}

export interface NumberFormatInput {
  pattern: string;
  reset: NumberReset;
  /** Continue from this running number; leave out to continue where the series is. */
  next?: number;
}

export interface NumberFormatCheck {
  problem: string | null;
  next: number;
  minNext: number;
  nextFormatted: string;
}

export const numberingService = {
  list: async () => {
    const response = await api.get<{ success: boolean; data: NumberingOverview }>('/numbering');
    return response.data.data;
  },

  /** Check a format without saving it. */
  preview: async (seriesId: string, input: NumberFormatInput) => {
    const response = await api.post<{ success: boolean; data: NumberFormatCheck }>(`/numbering/${seriesId}/preview`, input);
    return response.data.data;
  },

  save: async (seriesId: string, input: NumberFormatInput) => {
    const response = await api.put<{ success: boolean; data: NumberSeries }>(`/numbering/${seriesId}`, input);
    return response.data.data;
  },

  /** Back to the default format. */
  reset: async (seriesId: string) => {
    const response = await api.delete<{ success: boolean; data: NumberSeries }>(`/numbering/${seriesId}`);
    return response.data.data;
  },
};
